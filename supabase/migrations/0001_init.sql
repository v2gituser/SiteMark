-- SiteMark cloud schema (Phase 1-2)
-- Personal sync works with org_id = null. Company tenancy uses organizations
-- + memberships, enforced entirely by Row Level Security.
-- Client-generated text IDs are kept so offline-created rows sync without remapping.

create extension if not exists pgcrypto;

-- ───────────────────────── Tenancy ─────────────────────────
create type public.org_role as enum ('technician', 'supervisor', 'admin');

create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  sso_domain  text unique,                -- e.g. 'acme.com' for SAML SSO (Phase 3)
  created_at  timestamptz not null default now()
);

create table public.memberships (
  org_id      uuid not null references public.organizations on delete cascade,
  user_id     uuid not null references auth.users on delete cascade,
  role        public.org_role not null default 'technician',
  created_at  timestamptz not null default now(),
  primary key (org_id, user_id)
);

-- SECURITY DEFINER helpers avoid recursive RLS on memberships.
create or replace function public.org_role_of(p_org uuid)
returns public.org_role language sql stable security definer set search_path = public as $$
  select role from public.memberships where org_id = p_org and user_id = auth.uid()
$$;

create or replace function public.is_org_member(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memberships where org_id = p_org and user_id = auth.uid())
$$;

-- Owner sees own rows; supervisors/admins see all rows in their org.
create or replace function public.can_read_row(p_owner uuid, p_org uuid)
returns boolean language sql stable as $$
  select p_owner = auth.uid()
      or (p_org is not null and public.org_role_of(p_org) in ('supervisor', 'admin'))
$$;

-- ───────────────────────── Sync tables ─────────────────────────
-- updated_at       = client clock (used for last-writer-wins)
-- server_updated_at = server clock (used as pull cursor; never trust client clock for this)

create table public.jobs (
  id                text primary key,
  owner_id          uuid not null default auth.uid() references auth.users,
  org_id            uuid references public.organizations,
  date              date,
  customer          text,
  site              text,
  job_number        text,
  equipment         jsonb not null default '{}'::jsonb,
  created           timestamptz,
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  device_id         text,
  server_updated_at timestamptz not null default now()
);

create table public.records (
  id                text primary key,
  owner_id          uuid not null default auth.uid() references auth.users,
  org_id            uuid references public.organizations,
  job_id            text not null references public.jobs on delete cascade,
  source_id         text not null,            -- provenance; never changes
  time              timestamptz,
  text              text,                     -- raw technician text; AI never overwrites
  tags              text[] not null default '{}',
  gps               jsonb,
  equipment_id      text,
  ai_status         text,
  ai_refined_text   text,
  media             jsonb not null default '[]'::jsonb,   -- [{id, kind, path}]
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  device_id         text,
  server_updated_at timestamptz not null default now()
);

create index on public.jobs (owner_id, server_updated_at);
create index on public.jobs (org_id, server_updated_at);
create index on public.records (owner_id, server_updated_at);
create index on public.records (org_id, server_updated_at);
create index on public.records (job_id);

create or replace function public.touch_server_updated_at()
returns trigger language plpgsql as $$
begin
  new.server_updated_at := now();
  return new;
end $$;

create trigger jobs_touch before insert or update on public.jobs
  for each row execute function public.touch_server_updated_at();
create trigger records_touch before insert or update on public.records
  for each row execute function public.touch_server_updated_at();

-- Server-side last-writer-wins (LWW) upsert RPCs so two devices never clobber
-- newer edits. Ties on updated_at break deterministically on device_id.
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
  where public.jobs.owner_id = auth.uid()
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
  where public.records.owner_id = auth.uid()
    and (
      excluded.updated_at > public.records.updated_at
      or (excluded.updated_at = public.records.updated_at and coalesce(excluded.device_id, '') > coalesce(public.records.device_id, ''))
    );
end $$;

-- ───────────────────────── Confirmed reports (immutable) ─────────────────────────
create table public.reports (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users,
  org_id        uuid references public.organizations,
  job_id        text not null references public.jobs,
  version       int  not null,
  log           jsonb not null,               -- generated log incl. audit trail + source_ids
  confirmed_at  timestamptz not null,
  confirmed_by  text not null,
  pdf_path      text,                         -- storage: reports/{owner_id}/{job_id}/v{version}.pdf
  pdf_sha256    text,
  created_at    timestamptz not null default now(),
  unique (job_id, version)
);

-- ───────────────────────── Company integration (Phase 2) ─────────────────────────
create table public.webhook_endpoints (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations on delete cascade,
  url         text not null check (url like 'https://%'),
  secret      text not null,                  -- HMAC-SHA256 signing secret
  events      text[] not null default '{report.confirmed}',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.webhook_deliveries (
  id            uuid primary key default gen_random_uuid(),
  endpoint_id   uuid not null references public.webhook_endpoints on delete cascade,
  report_id     uuid not null references public.reports on delete cascade,
  status        text not null default 'pending',   -- pending | delivered | failed
  attempts      int  not null default 0,
  last_error    text,
  next_retry_at timestamptz,
  created_at    timestamptz not null default now()
);

create table public.api_keys (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations on delete cascade,
  name        text not null,
  key_prefix  text not null,                  -- shown in UI, e.g. 'smk_ab12'
  key_hash    text not null unique,           -- sha256(full key); full key shown once
  created_by  uuid references auth.users,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);

-- ───────────────────────── Row Level Security ─────────────────────────
alter table public.organizations      enable row level security;
alter table public.memberships        enable row level security;
alter table public.jobs               enable row level security;
alter table public.records            enable row level security;
alter table public.reports            enable row level security;
alter table public.webhook_endpoints  enable row level security;
alter table public.webhook_deliveries enable row level security;
alter table public.api_keys           enable row level security;

create policy org_read on public.organizations for select using (public.is_org_member(id));
create policy org_admin_update on public.organizations for update using (public.org_role_of(id) = 'admin');

create policy members_read on public.memberships for select using (public.is_org_member(org_id));
create policy members_admin_write on public.memberships for all
  using (public.org_role_of(org_id) = 'admin') with check (public.org_role_of(org_id) = 'admin');

-- jobs / records: owner writes; no hard deletes (tombstones via deleted_at)
create policy jobs_read   on public.jobs for select using (public.can_read_row(owner_id, org_id));
create policy jobs_insert on public.jobs for insert
  with check (owner_id = auth.uid() and (org_id is null or public.is_org_member(org_id)));
create policy jobs_update on public.jobs for update
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and (org_id is null or public.is_org_member(org_id)));

create policy records_read   on public.records for select using (public.can_read_row(owner_id, org_id));
create policy records_insert on public.records for insert
  with check (owner_id = auth.uid() and (org_id is null or public.is_org_member(org_id)));
create policy records_update on public.records for update
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and (org_id is null or public.is_org_member(org_id)));

-- reports: insert-only (no update/delete policies = immutable)
create policy reports_read   on public.reports for select using (public.can_read_row(owner_id, org_id));
create policy reports_insert on public.reports for insert
  with check (owner_id = auth.uid() and (org_id is null or public.is_org_member(org_id)));

create policy webhooks_admin on public.webhook_endpoints for all
  using (public.org_role_of(org_id) = 'admin') with check (public.org_role_of(org_id) = 'admin');
create policy deliveries_admin_read on public.webhook_deliveries for select
  using (exists (select 1 from public.webhook_endpoints e
                 where e.id = endpoint_id and public.org_role_of(e.org_id) = 'admin'));
create policy api_keys_admin on public.api_keys for all
  using (public.org_role_of(org_id) = 'admin') with check (public.org_role_of(org_id) = 'admin');

-- ───────────────────────── Storage ─────────────────────────
insert into storage.buckets (id, name, public) values
  ('media', 'media', false),
  ('reports', 'reports', false)
on conflict (id) do nothing;

-- Path convention: {owner_uid}/... ; owners read/write their own folder.
create policy media_owner_rw on storage.objects for all
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

create policy reports_owner_insert on storage.objects for insert
  with check (bucket_id = 'reports' and (storage.foldername(name))[1] = auth.uid()::text);
create policy reports_owner_read on storage.objects for select
  using (bucket_id = 'reports' and (storage.foldername(name))[1] = auth.uid()::text);
-- TODO(phase-2): let org supervisors/admins read members' media/report objects
-- (join storage path -> records/reports row -> can_read_row()).

-- TODO(phase-2): Database Webhook (dashboard) on reports INSERT -> functions/dispatch-webhook
