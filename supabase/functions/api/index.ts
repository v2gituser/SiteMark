// Supabase Edge Function: api (Tier 2.4 — Scoped Two-Way REST API)
//
// Authenticated by org API key: Authorization: Bearer smk_<key>
// Scopes:
//   reports:read  -> GET /api/reports, GET /api/reports/:id, GET /api/reports/:id/pdf
//   jobs:read     -> GET /api/jobs (also allowed by reports:read)
//   jobs:write    -> POST /api/jobs (idempotent via external_id; syncs to org technicians)
//   entries:write -> POST /api/entries (idempotent via external_id; preserves source_id)

import { createClient } from 'npm:@supabase/supabase-js@2';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

type ApiKeyAuth = {
  org_id: string;
  created_by: string | null;
  scopes: string[];
};

function hasScope(auth: ApiKeyAuth, required: string) {
  const scopes = Array.isArray(auth.scopes) ? auth.scopes : ['reports:read'];
  if (scopes.includes('*') || scopes.includes(required)) return true;
  if (required === 'jobs:read' && scopes.includes('reports:read')) return true;
  return false;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors() });

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  const auth = await authenticate(admin, req.headers.get('Authorization'));
  if (!auth) return json({ error: 'Invalid or revoked API key' }, 401);

  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean); // ['api', resource, id?, sub?]
  const [, resource, id, sub] = parts;

  // ───────────────────────── REPORTS ─────────────────────────
  if (resource === 'reports' && req.method === 'GET') {
    if (!hasScope(auth, 'reports:read')) return json({ error: 'Missing scope: reports:read' }, 403);

    if (!id) {
      const rawLimit = Number(url.searchParams.get('limit') || DEFAULT_LIMIT);
      const limit = Math.min(
        Math.max(1, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : DEFAULT_LIMIT),
        MAX_LIMIT
      );
      const cursor = url.searchParams.get('cursor') || url.searchParams.get('since');

      let q = admin
        .from('reports')
        .select('id, job_id, version, confirmed_at, confirmed_by, review_status, pdf_sha256, created_at')
        .eq('org_id', auth.org_id)
        .order('created_at', { ascending: true })
        .limit(limit + 1);
      if (cursor) q = q.gt('created_at', cursor);

      const { data, error } = await q;
      if (error) return json({ error: error.message }, 500);

      const rows = data ?? [];
      const has_more = rows.length > limit;
      const reports = has_more ? rows.slice(0, limit) : rows;
      const next_cursor = reports.length ? reports[reports.length - 1].created_at : null;
      return json({ reports, next_cursor, has_more });
    }

    const { data: report } = await admin
      .from('reports')
      .select('*')
      .eq('id', id)
      .eq('org_id', auth.org_id)
      .single();
    if (!report) return json({ error: 'Not found' }, 404);

    if (sub === 'pdf') {
      if (!report.pdf_path) return json({ error: 'No PDF for this report' }, 404);
      const { data, error: signErr } = await admin.storage
        .from('reports')
        .createSignedUrl(report.pdf_path, 300);
      if (signErr || !data?.signedUrl) {
        return json({ error: 'PDF file unavailable' }, 404);
      }
      return Response.redirect(data.signedUrl, 302);
    }
    return json({ report });
  }

  // ───────────────────────── JOBS ─────────────────────────
  if (resource === 'jobs' && req.method === 'GET') {
    if (!hasScope(auth, 'jobs:read')) return json({ error: 'Missing scope: jobs:read' }, 403);
    const rawLimit = Number(url.searchParams.get('limit') || DEFAULT_LIMIT);
    const limit = Math.min(Math.max(1, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : DEFAULT_LIMIT), MAX_LIMIT);
    const cursor = url.searchParams.get('cursor');

    let q = admin
      .from('jobs')
      .select('id, date, customer, site, job_number, equipment, external_id, assigned_to, updated_at')
      .eq('org_id', auth.org_id)
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      .limit(limit + 1);
    if (cursor) q = q.lt('updated_at', cursor);

    const { data, error } = await q;
    if (error) return json({ error: error.message }, 500);
    const rows = data ?? [];
    const has_more = rows.length > limit;
    const jobs = has_more ? rows.slice(0, limit) : rows;
    return json({ jobs, next_cursor: jobs.length ? jobs[jobs.length - 1].updated_at : null, has_more });
  }

  if (resource === 'jobs' && req.method === 'POST') {
    if (!hasScope(auth, 'jobs:write')) return json({ error: 'Missing scope: jobs:write' }, 403);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ error: 'Invalid JSON body' }, 400);

    const ownerId = await resolveOwnerId(admin, auth, body.assigned_to);
    if (!ownerId) return json({ error: 'Could not resolve org owner_id for job' }, 400);

    const externalId = body.external_id ? String(body.external_id).trim() : null;
    if (externalId) {
      const { data: existing } = await admin
        .from('jobs')
        .select('*')
        .eq('org_id', auth.org_id)
        .eq('external_id', externalId)
        .maybeSingle();
      if (existing) {
        return json({ job: existing, idempotent: true });
      }
    }

    const now = new Date().toISOString();
    const newJob = {
      id: body.id ? String(body.id) : `job-${crypto.randomUUID().slice(0, 12)}`,
      owner_id: ownerId,
      org_id: auth.org_id,
      assigned_to: body.assigned_to || null,
      external_id: externalId,
      date: body.date ? String(body.date).slice(0, 10) : now.slice(0, 10),
      customer: String(body.customer || '').trim(),
      site: String(body.site || '').trim(),
      job_number: String(body.job_number || '').trim(),
      equipment: {
        id: String(body.equipment_id || body.equipment?.id || '').trim(),
        brand: String(body.brand || body.equipment?.brand || '').trim(),
        model: String(body.model || body.equipment?.model || '').trim(),
        serial: String(body.serial || body.equipment?.serial || '').trim(),
      },
      created: now,
      updated_at: now,
      deleted_at: null,
      device_id: 'api',
    };

    const { data: job, error } = await admin.from('jobs').insert(newJob).select('*').single();
    if (error) return json({ error: error.message }, 500);
    return json({ job, idempotent: false }, 201);
  }

  // ───────────────────────── ENTRIES ─────────────────────────
  if (resource === 'entries' && req.method === 'POST') {
    if (!hasScope(auth, 'entries:write')) return json({ error: 'Missing scope: entries:write' }, 403);
    const body = await req.json().catch(() => null);
    if (!body || !body.job_id || !String(body.text || '').trim()) {
      return json({ error: 'job_id and non-empty text are required' }, 400);
    }

    const { data: parentJob } = await admin
      .from('jobs')
      .select('id, owner_id, org_id, equipment')
      .eq('id', String(body.job_id))
      .eq('org_id', auth.org_id)
      .maybeSingle();
    if (!parentJob) return json({ error: 'Job not found in this organization' }, 404);

    const externalId = body.external_id ? String(body.external_id).trim() : null;
    if (externalId) {
      const { data: existing } = await admin
        .from('records')
        .select('*')
        .eq('org_id', auth.org_id)
        .eq('external_id', externalId)
        .maybeSingle();
      if (existing) {
        return json({ entry: existing, idempotent: true });
      }
    }

    const now = new Date().toISOString();
    const recId = body.id ? String(body.id) : `rec-${crypto.randomUUID().slice(0, 12)}`;
    const newEntry = {
      id: recId,
      owner_id: parentJob.owner_id,
      org_id: auth.org_id,
      job_id: parentJob.id,
      source_id: `src-api-${recId}`,
      external_id: externalId,
      time: body.time || now,
      text: String(body.text),
      tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
      gps: body.gps || null,
      equipment_id: String(body.equipment_id || parentJob.equipment?.id || '').trim(),
      ai_status: 'local',
      ai_refined_text: null,
      media: [],
      updated_at: now,
      deleted_at: null,
      device_id: 'api',
    };

    const { data: entry, error } = await admin.from('records').insert(newEntry).select('*').single();
    if (error) return json({ error: error.message }, 500);
    return json({ entry, idempotent: false }, 201);
  }

  return json({ error: 'Not found' }, 404);
});

async function resolveOwnerId(
  admin: ReturnType<typeof createClient>,
  auth: ApiKeyAuth,
  assignedTo?: string
) {
  if (assignedTo) {
    const { data } = await admin
      .from('memberships')
      .select('user_id')
      .eq('org_id', auth.org_id)
      .eq('user_id', assignedTo)
      .maybeSingle();
    if (data?.user_id) return data.user_id;
  }
  if (auth.created_by) return auth.created_by;
  const { data: fallback } = await admin
    .from('memberships')
    .select('user_id')
    .eq('org_id', auth.org_id)
    .eq('role', 'admin')
    .limit(1)
    .maybeSingle();
  return fallback?.user_id ?? null;
}

async function authenticate(
  admin: ReturnType<typeof createClient>,
  header: string | null
): Promise<ApiKeyAuth | null> {
  const key = header?.replace(/^Bearer\s+/i, '').trim();
  if (!key?.startsWith('smk_')) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const { data } = await admin
    .from('api_keys')
    .select('org_id, created_by, scopes')
    .eq('key_hash', hash)
    .is('revoked_at', null)
    .maybeSingle();
  return data ? (data as ApiKeyAuth) : null;
}

function cors() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors() },
  });
}
