// Supabase Edge Function: api (Phase 2)
// Read-only REST API for company systems, authenticated by org API keys.
//   Authorization: Bearer smk_<key>
//   GET /api/reports?since=ISO&cursor=ISO&limit=50 -> paginated confirmed reports
//   GET /api/reports/:id                           -> one report (log JSON)
//   GET /api/reports/:id/pdf                       -> 302 to short-lived signed PDF URL

import { createClient } from 'npm:@supabase/supabase-js@2';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors() });

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  const orgId = await authenticate(admin, req.headers.get('Authorization'));
  if (!orgId) return json({ error: 'Invalid or revoked API key' }, 401);

  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean); // ['api','reports',id?,'pdf'?]
  const [, resource, id, sub] = parts;

  if (req.method !== 'GET' || resource !== 'reports') return json({ error: 'Not found' }, 404);

  if (!id) {
    const rawLimit = Number(url.searchParams.get('limit') || DEFAULT_LIMIT);
    const limit = Math.min(Math.max(1, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : DEFAULT_LIMIT), MAX_LIMIT);
    const cursor = url.searchParams.get('cursor') || url.searchParams.get('since');

    let q = admin
      .from('reports')
      .select('id, job_id, version, confirmed_at, confirmed_by, review_status, pdf_sha256, created_at')
      .eq('org_id', orgId)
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
    .eq('org_id', orgId)
    .single();
  if (!report) return json({ error: 'Not found' }, 404);

  if (sub === 'pdf') {
    if (!report.pdf_path) return json({ error: 'No PDF for this report' }, 404);
    const { data } = await admin.storage.from('reports').createSignedUrl(report.pdf_path, 300);
    return Response.redirect(data!.signedUrl, 302);
  }
  return json({ report });
});

async function authenticate(admin: ReturnType<typeof createClient>, header: string | null) {
  const key = header?.replace(/^Bearer\s+/i, '').trim();
  if (!key?.startsWith('smk_')) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const { data } = await admin
    .from('api_keys')
    .select('org_id')
    .eq('key_hash', hash)
    .is('revoked_at', null)
    .maybeSingle();
  return data?.org_id ?? null;
}

function cors() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
  };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors() },
  });
}
