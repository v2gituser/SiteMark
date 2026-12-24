-- SiteMark Phase 2 & Phase 3 migration
-- Adds:
--   1. Organization creation & member invite flow (org_invites + RPCs)
--   2. Supervisor review workflow on confirmed reports
--   3. Webhook format adapters (sitemark | sap_pm | maximo | servicenow)
--   4. Per-user AI refinement rate-limit usage log
--   5. Org supervisor/admin read access to member media & report PDFs in Storage

-- ───────────────────────── Organization RPCs & Invites ─────────────────────────
create table if not exists public.org_invites (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations on delete cascade,
  email       text not null,
  role        public.org_role not null default 'technician',
  token       text not null unique default encode(gen_random_bytes(24), 'hex'),
  invited_by  uuid references auth.users,
  accepted_at timestamptz,
  expires_at  timestamptz not null default (now() + interval '7 days'),
  created_at  timestamptz not null default now()
);

alter table public.org_invites enable row level security;

create policy org_invites_admin on public.org_invites for all
  using (public.org_role_of(org_id) = 'admin')
  with check (public.org_role_of(org_id) = 'admin');

-- Atomically create an organization and make the calling user an admin.
create or replace function public.create_organization(p_name text, p_sso_domain text default null)
returns public.organizations language plpgsql security definer set search_path = public as $$
declare
  v_org public.organizations;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  insert into public.organizations (name, sso_domain)
  values (trim(p_name), nullif(lower(trim(coalesce(p_sso_domain, ''))), ''))
  returning * into v_org;

  insert into public.memberships (org_id, user_id, role)
  values (v_org.id, auth.uid(), 'admin');

  return v_org;
end $$;

-- Accept an organization invite by token.
create or replace function public.accept_org_invite(p_token text)
returns public.memberships language plpgsql security definer set search_path = public as $$
declare
  v_inv public.org_invites;
  v_mem public.memberships;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  select * into v_inv
  from public.org_invites
  where token = p_token
    and accepted_at is null
    and expires_at > now()
  for update;

  if not found then
    raise exception 'Invite not found or expired';
  end if;

  insert into public.memberships (org_id, user_id, role)
  values (v_inv.org_id, auth.uid(), v_inv.role)
  on conflict (org_id, user_id) do update set role = excluded.role
  returning * into v_mem;

  update public.org_invites set accepted_at = now() where id = v_inv.id;
  return v_mem;
end $$;

-- ───────────────────────── Supervisor Review Queue ─────────────────────────
alter table public.reports
  add column if not exists review_status text not null default 'pending'
    check (review_status in ('pending', 'approved', 'changes_requested')),
  add column if not exists reviewed_by uuid references auth.users,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_note text;

create index if not exists reports_org_review_idx
  on public.reports (org_id, review_status, created_at desc);

-- Supervisors and admins may update ONLY review fields via this SECURITY DEFINER RPC,
-- keeping the confirmed report log & PDF bytes immutable.
create or replace function public.review_report(
  p_report_id uuid,
  p_status text,
  p_note text default null
)
returns public.reports language plpgsql security definer set search_path = public as $$
declare
  v_rep public.reports;
begin
  if p_status not in ('approved', 'changes_requested') then
    raise exception 'Invalid review status: %', p_status;
  end if;

  select * into v_rep from public.reports where id = p_report_id;
  if not found then
    raise exception 'Report not found';
  end if;
  if v_rep.org_id is null or public.org_role_of(v_rep.org_id) not in ('supervisor', 'admin') then
    raise exception 'Supervisor or admin role required';
  end if;

  update public.reports
  set review_status = p_status,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      review_note = nullif(trim(coalesce(p_note, '')), '')
  where id = p_report_id
  returning * into v_rep;

  return v_rep;
end $$;

-- ───────────────────────── Webhook Format Adapters ─────────────────────────
alter table public.webhook_endpoints
  add column if not exists format text not null default 'sitemark'
    check (format in ('sitemark', 'sap_pm', 'maximo', 'servicenow'));

-- ───────────────────────── AI Refine Rate-Limit Log ─────────────────────────
create table if not exists public.ai_refine_usage (
  id          bigserial primary key,
  user_id     uuid not null references auth.users on delete cascade,
  entry_count int  not null default 1,
  created_at  timestamptz not null default now()
);

create index if not exists ai_refine_usage_user_time_idx
  on public.ai_refine_usage (user_id, created_at desc);

alter table public.ai_refine_usage enable row level security;

create policy ai_usage_owner_read on public.ai_refine_usage for select
  using (user_id = auth.uid());

-- ───────────────────────── Org Storage Read Policies ─────────────────────────
-- Allow org supervisors/admins to read confirmed report PDFs belonging to their org.
create policy reports_org_supervisor_read on storage.objects for select
  using (
    bucket_id = 'reports'
    and exists (
      select 1 from public.reports r
      where r.pdf_path = name
        and r.org_id is not null
        and public.org_role_of(r.org_id) in ('supervisor', 'admin')
    )
  );
