-- SiteMark Migration 0004: Security & Org-Assigned Job Sync Symmetry
-- Fixes critical issues verified in docs/CODE-REVIEW-AUDIT.md:
--   1. Assigned org technicians can read & sync LWW updates on org-assigned jobs and their records
--      (fixes invisible API-seeded entries and silent LWW RPC no-ops on non-owner rows).
--   2. accept_org_invite verifies caller email against org_invites.email and never downgrades
--      an existing admin/supervisor role on conflict.

-- ───────────────────────── 1. Org-Assigned Job Access Helper ─────────────────────────
create or replace function public.can_access_org_job(p_job_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.jobs j
    where j.id = p_job_id
      and (
        public.can_read_row(j.owner_id, j.org_id)
        or (
          j.org_id is not null
          and public.is_org_member(j.org_id)
          and (j.assigned_to is null or j.assigned_to = auth.uid())
        )
      )
  )
$$;

-- Widen records_read so assigned technicians see entries seeded on their org jobs
drop policy if exists records_read on public.records;
create policy records_read on public.records for select using (
  public.can_read_row(owner_id, org_id)
  or public.can_access_org_job(job_id)
);

-- Allow assigned technicians to update org-assigned jobs/records via RLS without stealing owner_id
drop policy if exists jobs_update on public.jobs;
create policy jobs_update on public.jobs for update
  using (
    owner_id = auth.uid()
    or (
      org_id is not null
      and public.is_org_member(org_id)
      and (assigned_to is null or assigned_to = auth.uid())
    )
  )
  with check (
    org_id is null or public.is_org_member(org_id)
  );

drop policy if exists records_update on public.records;
create policy records_update on public.records for update
  using (
    owner_id = auth.uid()
    or public.can_access_org_job(job_id)
  )
  with check (
    org_id is null or public.is_org_member(org_id)
  );

-- Widen LWW sync RPCs to authorize via org assignment while preserving original owner_id
create or replace function public.sync_upsert_jobs(p_rows jsonb)
returns void language plpgsql as $$
begin
  insert into public.jobs (
    id, owner_id, org_id, date, customer, site, job_number,
    equipment, created, updated_at, deleted_at, device_id
  )
  select
    r.id, auth.uid(), r.org_id, r.date, r.customer, r.site, r.job_number,
    coalesce(r.equipment, '{}'::jsonb), r.created, r.updated_at, r.deleted_at, r.device_id
  from jsonb_to_recordset(p_rows) as r(
    id text, org_id uuid, date date, customer text, site text, job_number text,
    equipment jsonb, created timestamptz, updated_at timestamptz, deleted_at timestamptz, device_id text
  )
  on conflict (id) do update set
    org_id     = excluded.org_id,
    date       = excluded.date,
    customer   = excluded.customer,
    site       = excluded.site,
    job_number = excluded.job_number,
    equipment  = excluded.equipment,
    updated_at = excluded.updated_at,
    deleted_at = excluded.deleted_at,
    device_id  = excluded.device_id
  where (
      public.jobs.owner_id = auth.uid()
      or (
        public.jobs.org_id is not null
        and public.is_org_member(public.jobs.org_id)
        and (public.jobs.assigned_to is null or public.jobs.assigned_to = auth.uid())
      )
    )
    and (
      excluded.updated_at > public.jobs.updated_at
      or (excluded.updated_at = public.jobs.updated_at and coalesce(excluded.device_id, '') > coalesce(public.jobs.device_id, ''))
    );
end $$;

create or replace function public.sync_upsert_records(p_rows jsonb)
returns void language plpgsql as $$
begin
  insert into public.records (
    id, owner_id, org_id, job_id, source_id, time, text, tags, gps,
    equipment_id, ai_status, ai_refined_text, media, updated_at, deleted_at, device_id
  )
  select
    r.id, auth.uid(), r.org_id, r.job_id, r.source_id, r.time, r.text,
    coalesce(r.tags, '{}'::text[]), r.gps, r.equipment_id, r.ai_status,
    r.ai_refined_text, coalesce(r.media, '[]'::jsonb), r.updated_at, r.deleted_at, r.device_id
  from jsonb_to_recordset(p_rows) as r(
    id text, org_id uuid, job_id text, source_id text, time timestamptz, text text,
    tags text[], gps jsonb, equipment_id text, ai_status text, ai_refined_text text,
    media jsonb, updated_at timestamptz, deleted_at timestamptz, device_id text
  )
  on conflict (id) do update set
    org_id          = excluded.org_id,
    text            = excluded.text,
    tags            = excluded.tags,
    gps             = excluded.gps,
    equipment_id    = excluded.equipment_id,
    ai_status       = excluded.ai_status,
    ai_refined_text = excluded.ai_refined_text,
    media           = excluded.media,
    updated_at      = excluded.updated_at,
    deleted_at      = excluded.deleted_at,
    device_id       = excluded.device_id
  where (
      public.records.owner_id = auth.uid()
      or public.can_access_org_job(public.records.job_id)
    )
    and (
      excluded.updated_at > public.records.updated_at
      or (excluded.updated_at = public.records.updated_at and coalesce(excluded.device_id, '') > coalesce(public.records.device_id, ''))
    );
end $$;

-- ───────────────────────── 2. Hardened Org Invite Acceptance ─────────────────────────
create or replace function public.accept_org_invite(p_token text)
returns public.memberships language plpgsql security definer set search_path = public as $$
declare
  v_inv         public.org_invites;
  v_mem         public.memberships;
  v_caller_email text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  v_caller_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));

  select * into v_inv
  from public.org_invites
  where token = p_token
    and accepted_at is null
    and expires_at > now()
  for update;

  if not found then
    raise exception 'Invite not found or expired';
  end if;

  if v_caller_email = '' or v_caller_email <> lower(trim(v_inv.email)) then
    raise exception 'Invite email does not match signed-in account';
  end if;

  -- Never downgrade an existing admin/supervisor role if they click a lower-privilege invite
  insert into public.memberships (org_id, user_id, role)
  values (v_inv.org_id, auth.uid(), v_inv.role)
  on conflict (org_id, user_id) do update set
    role = case
      when public.memberships.role = 'admin' or excluded.role = 'admin' then 'admin'::public.org_role
      when public.memberships.role = 'supervisor' or excluded.role = 'supervisor' then 'supervisor'::public.org_role
      else 'technician'::public.org_role
    end
  returning * into v_mem;

  update public.org_invites set accepted_at = now() where id = v_inv.id;
  return v_mem;
end $$;
