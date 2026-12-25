-- SiteMark Migration 0005: Supervisor Authz Symmetry, Mutable LWW Columns, Clock Clamp & Secret Hardening
-- Addresses verified Batch 2 findings:
--   #12: Align jobs_update and sync_upsert_jobs with supervisor/admin access + include all mutable columns
--   #13: Clamp client-supplied updated_at far in the future (now() + 5 minutes) inside LWW RPCs
--   #15: Hash org_invites tokens (SHA-256) and restrict webhook_endpoints.secret from PostgREST reads

-- ───────────────────────── 1. Aligned Job Update Policy (#12) ─────────────────────────
drop policy if exists jobs_update on public.jobs;
create policy jobs_update on public.jobs for update
  using (
    owner_id = auth.uid()
    or (
      org_id is not null
      and (
        public.org_role_of(org_id) in ('supervisor', 'admin')
        or (
          public.is_org_member(org_id)
          and (assigned_to is null or assigned_to = auth.uid())
        )
      )
    )
  )
  with check (
    org_id is null or public.is_org_member(org_id)
  );

-- ───────────────────────── 2. LWW RPCs with Full Mutable Columns & Clock Clamp (#12, #13) ─────────────────────────
create or replace function public.sync_upsert_jobs(p_rows jsonb)
returns void language plpgsql as $$
begin
  insert into public.jobs (
    id, owner_id, org_id, assigned_to, external_id, date, customer, site, job_number,
    equipment, created, updated_at, deleted_at, device_id
  )
  select
    r.id, auth.uid(), r.org_id, r.assigned_to, r.external_id, r.date, r.customer, r.site, r.job_number,
    coalesce(r.equipment, '{}'::jsonb), r.created,
    least(r.updated_at, now() + interval '5 minutes'),
    r.deleted_at, r.device_id
  from jsonb_to_recordset(p_rows) as r(
    id text, org_id uuid, assigned_to uuid, external_id text, date date, customer text, site text,
    job_number text, equipment jsonb, created timestamptz, updated_at timestamptz,
    deleted_at timestamptz, device_id text
  )
  on conflict (id) do update set
    org_id      = excluded.org_id,
    assigned_to = coalesce(excluded.assigned_to, public.jobs.assigned_to),
    external_id = coalesce(excluded.external_id, public.jobs.external_id),
    date        = excluded.date,
    customer    = excluded.customer,
    site        = excluded.site,
    job_number  = excluded.job_number,
    equipment   = excluded.equipment,
    updated_at  = least(excluded.updated_at, now() + interval '5 minutes'),
    deleted_at  = excluded.deleted_at,
    device_id   = excluded.device_id
  where (
      public.jobs.owner_id = auth.uid()
      or (
        public.jobs.org_id is not null
        and (
          public.org_role_of(public.jobs.org_id) in ('supervisor', 'admin')
          or (
            public.is_org_member(public.jobs.org_id)
            and (public.jobs.assigned_to is null or public.jobs.assigned_to = auth.uid())
          )
        )
      )
    )
    and (
      least(excluded.updated_at, now() + interval '5 minutes') > public.jobs.updated_at
      or (
        least(excluded.updated_at, now() + interval '5 minutes') = public.jobs.updated_at
        and coalesce(excluded.device_id, '') > coalesce(public.jobs.device_id, '')
      )
    );
end $$;

create or replace function public.sync_upsert_records(p_rows jsonb)
returns void language plpgsql as $$
begin
  insert into public.records (
    id, owner_id, org_id, job_id, source_id, external_id, time, text, tags, gps,
    equipment_id, ai_status, ai_refined_text, media, updated_at, deleted_at, device_id
  )
  select
    r.id, auth.uid(), r.org_id, r.job_id, r.source_id, r.external_id, r.time, r.text,
    coalesce(r.tags, '{}'::text[]), r.gps, r.equipment_id, r.ai_status,
    r.ai_refined_text, coalesce(r.media, '[]'::jsonb),
    least(r.updated_at, now() + interval '5 minutes'),
    r.deleted_at, r.device_id
  from jsonb_to_recordset(p_rows) as r(
    id text, org_id uuid, job_id text, source_id text, external_id text, time timestamptz, text text,
    tags text[], gps jsonb, equipment_id text, ai_status text, ai_refined_text text,
    media jsonb, updated_at timestamptz, deleted_at timestamptz, device_id text
  )
  on conflict (id) do update set
    org_id          = excluded.org_id,
    job_id          = excluded.job_id,
    external_id     = coalesce(excluded.external_id, public.records.external_id),
    time            = excluded.time,
    text            = excluded.text,
    tags            = excluded.tags,
    gps             = excluded.gps,
    equipment_id    = excluded.equipment_id,
    ai_status       = excluded.ai_status,
    ai_refined_text = excluded.ai_refined_text,
    media           = excluded.media,
    updated_at      = least(excluded.updated_at, now() + interval '5 minutes'),
    deleted_at      = excluded.deleted_at,
    device_id       = excluded.device_id
  where (
      public.records.owner_id = auth.uid()
      or public.can_access_org_job(public.records.job_id)
    )
    and (
      least(excluded.updated_at, now() + interval '5 minutes') > public.records.updated_at
      or (
        least(excluded.updated_at, now() + interval '5 minutes') = public.records.updated_at
        and coalesce(excluded.device_id, '') > coalesce(public.records.device_id, '')
      )
    );
end $$;

-- ───────────────────────── 3. Hash Invite Tokens & Protect Webhook Secrets (#15) ─────────────────────────
alter table public.org_invites
  add column if not exists token_hash text unique;

update public.org_invites
  set token_hash = encode(digest(token, 'sha256'), 'hex')
  where token_hash is null and token is not null;

alter table public.org_invites
  alter column token drop default,
  alter column token drop not null;

update public.org_invites
  set token = null
  where token_hash is not null;

create or replace function public.accept_org_invite(p_token text)
returns public.memberships language plpgsql security definer set search_path = public as $$
declare
  v_inv          public.org_invites;
  v_mem          public.memberships;
  v_caller_email text;
  v_token_hash   text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  v_caller_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_token_hash := encode(digest(trim(coalesce(p_token, '')), 'sha256'), 'hex');

  select * into v_inv
  from public.org_invites
  where token_hash = v_token_hash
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

-- Prevent PostgREST reads of webhook signing secrets by authenticated users (service_role keeps full access)
revoke select on public.webhook_endpoints from authenticated;
grant select (id, org_id, url, format, events, active, created_at)
  on public.webhook_endpoints to authenticated;
