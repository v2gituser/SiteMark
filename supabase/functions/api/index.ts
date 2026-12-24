// Supabase Edge Function: api (Phase 2)
// Read-only REST API for company systems, authenticated by org API keys.
//   Authorization: Bearer smk_<key>
//   GET /api/reports?since=ISO          -> confirmed reports for the key's org
//   GET /api/reports/:id                -> one report (log JSON)
//   GET /api/reports/:id/pdf            -> 302 to a short-lived signed PDF URL
//
// TODO(phase-3): expose the shared agent engine tools (src/lib/agentEngine.js)
// as a remote MCP endpoint (Streamable HTTP) using the same API keys.

import { createClient } from 'npm:@supabase/supabase-js@2';

Deno.serve(async (req) => {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const orgId = await authenticate(admin, req.headers.get('Authorization'));
  if (!orgId) return json({ error: 'Invalid or revoked API key' }, 401);

  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean); // ['api','reports',id?,'pdf'?]
  const [, resource, id, sub] = parts;

  if (req.method !== 'GET' || resource !== 'reports') return json({ error: 'Not found' }, 404);

  if (!id) {
    // TODO(phase-2): pagination (limit + cursor)
    let q = admin
      .from('reports')
      .select('id, job_id, version, confirmed_at, confirmed_by, pdf_sha256, created_at')
      .eq('org_id', orgId)
      .order('created_at', { ascending: true })
      .limit(100);
    const since = url.searchParams.get('since');
    if (since) q = q.gt('created_at', since);
    const { data, error } = await q;
    return error ? json({ error: error.message }, 500) : json({ reports: data });
  }

  const { data: report } = await admin.from('reports').select('*').eq('id', id).eq('org_id', orgId).single();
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

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
