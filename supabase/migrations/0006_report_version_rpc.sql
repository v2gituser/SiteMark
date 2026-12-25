-- SiteMark Migration 0006: Atomic Server-Assigned Confirmed Report Versions
-- Fixes #9: Two devices confirming the same job concurrently no longer collide on
-- unique(job_id, version) or silently drop a report on 23505.

create or replace function public.create_confirmed_report(
  p_org_id uuid,
  p_job_id text,
  p_log jsonb,
  p_confirmed_at timestamptz,
  p_confirmed_by text,
  p_pdf_path text default null,
  p_pdf_sha256 text default null
)
returns public.reports language plpgsql security definer set search_path = public as $$
declare
  v_next_version int;
  v_report public.reports;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_org_id is not null and not public.is_org_member(p_org_id) then
    raise exception 'Not a member of organization';
  end if;

  -- Lock parent job row to serialize concurrent confirmations from multiple devices
  perform 1 from public.jobs where id = p_job_id for update;
  if not found then
    raise exception 'Job not found: %', p_job_id;
  end if;
  if not public.can_access_org_job(p_job_id) then
    raise exception 'Access denied to job: %', p_job_id;
  end if;

  select coalesce(max(version), 0) + 1
    into v_next_version
    from public.reports
    where job_id = p_job_id;

  insert into public.reports (
    owner_id, org_id, job_id, version, log, confirmed_at, confirmed_by, pdf_path, pdf_sha256
  ) values (
    auth.uid(), p_org_id, p_job_id, v_next_version, p_log, p_confirmed_at,
    coalesce(p_confirmed_by, ''), p_pdf_path, p_pdf_sha256
  )
  returning * into v_report;

  return v_report;
end $$;
