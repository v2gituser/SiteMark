-- SiteMark Migration 0003: Connectivity, Chat Bots & Two-Way Automation
-- Fixes & upgrades identified during PLAN-CONNECTIVITY.md architecture audit:
--   1. Generalized webhook_deliveries (nullable report_id + event_id/event_type/payload/http_status)
--   2. Expanded webhook_endpoints.format constraint (chat bots + construction PM)
--   3. Least-privilege scopes on api_keys + external_id idempotency on jobs/records
--   4. Org-assigned jobs (assigned_to) visible to field technicians via RLS
--   5. Optional Vault-backed cloud archive configuration table (org_archives)

-- ───────────────────────── 1. Generalized Webhook Deliveries ─────────────────────────
alter table public.webhook_deliveries
  alter column report_id drop not null,
  add column if not exists event_id text not null default gen_random_uuid()::text,
  add column if not exists event_type text not null default 'report.confirmed',
  add column if not exists payload jsonb,
  add column if not exists http_status int;

create index if not exists webhook_deliveries_retry_idx
  on public.webhook_deliveries (status, next_retry_at)
  where status = 'failed';

-- ───────────────────────── 2. Expanded Webhook Formats ─────────────────────────
alter table public.webhook_endpoints
  drop constraint if exists webhook_endpoints_format_check;

alter table public.webhook_endpoints
  add constraint webhook_endpoints_format_check
    check (format in (
      'sitemark', 'teams', 'slack', 'feishu', 'dingtalk', 'wecom',
      'sap_pm', 'maximo', 'servicenow', 'procore', 'smartsheet'
    ));

-- ───────────────────────── 3. Scoped API Keys & Idempotency ─────────────────────────
alter table public.api_keys
  add column if not exists scopes text[] not null default '{reports:read}';

alter table public.jobs
  add column if not exists external_id text,
  add column if not exists assigned_to uuid references auth.users;

alter table public.records
  add column if not exists external_id text;

create unique index if not exists jobs_org_external_id_uidx
  on public.jobs (org_id, external_id)
  where org_id is not null and external_id is not null;

create unique index if not exists records_org_external_id_uidx
  on public.records (org_id, external_id)
  where org_id is not null and external_id is not null;

-- ───────────────────────── 4. Org-Assigned Job Visibility for Technicians ─────────────────────────
-- Allow org members to read org jobs assigned to them (or unassigned org jobs)
-- so jobs created via POST /api/jobs sync down to field devices automatically.
drop policy if exists jobs_read on public.jobs;
create policy jobs_read on public.jobs for select using (
  public.can_read_row(owner_id, org_id)
  or (
    org_id is not null
    and public.is_org_member(org_id)
    and (assigned_to is null or assigned_to = auth.uid())
  )
);

-- ───────────────────────── 5. Vault-Backed Cloud Drive Archive Config (Tier 3.2) ─────────────────────────
-- Stores ONLY a reference to a Supabase Vault secret ID (never plaintext OAuth tokens).
create table if not exists public.org_archives (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organizations on delete cascade,
  provider          text not null check (provider in ('google_drive', 'sharepoint')),
  root_folder_id    text not null,
  vault_secret_id   uuid not null,         -- references vault.secrets(id)
  active            boolean not null default true,
  created_at        timestamptz not null default now(),
  unique (org_id, provider)
);

alter table public.org_archives enable row level security;

create policy org_archives_admin on public.org_archives for all
  using (public.org_role_of(org_id) = 'admin')
  with check (public.org_role_of(org_id) = 'admin');
