// Supabase Edge Function: dispatch-webhook (Phase 2)
// Triggered by a Database Webhook on `reports` INSERT. Sends the confirmed
// report to every active company endpoint, signed with HMAC-SHA256.
//
// Receiver verification (document for customers):
//   signature = hex(HMAC_SHA256(secret, `${timestamp}.${rawBody}`))
//   compare with header `X-SiteMark-Signature: t=<timestamp>,v1=<signature>`
//   reject if |now - timestamp| > 5 minutes (replay protection)

import { createClient } from 'npm:@supabase/supabase-js@2';

const SIGNED_URL_TTL = 60 * 60 * 24 * 7; // 7 days

Deno.serve(async (req) => {
  // TODO(phase-2): verify the call really comes from the DB webhook
  // (shared secret header set in the dashboard webhook config).
  const payload = await req.json().catch(() => null);
  const report = payload?.record;
  if (!report?.org_id) return new Response('ignored (personal report)', { status: 200 });

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')! // server-only; never ship to client
  );

  const { data: endpoints } = await admin
    .from('webhook_endpoints')
    .select('id, url, secret')
    .eq('org_id', report.org_id)
    .eq('active', true)
    .contains('events', ['report.confirmed']);

  let pdfUrl: string | null = null;
  if (report.pdf_path) {
    const { data } = await admin.storage.from('reports').createSignedUrl(report.pdf_path, SIGNED_URL_TTL);
    pdfUrl = data?.signedUrl ?? null;
  }

  const body = JSON.stringify({
    event: 'report.confirmed',
    report: {
      id: report.id,
      job_id: report.job_id,
      version: report.version,
      confirmed_at: report.confirmed_at,
      confirmed_by: report.confirmed_by,
      log: report.log,
      pdf_url: pdfUrl,
      pdf_sha256: report.pdf_sha256,
    },
  });

  for (const ep of endpoints ?? []) {
    const ts = Math.floor(Date.now() / 1000).toString();
    const sig = await hmacHex(ep.secret, `${ts}.${body}`);
    let status = 'delivered';
    let lastError: string | null = null;
    try {
      const res = await fetch(ep.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-SiteMark-Event': 'report.confirmed',
          'X-SiteMark-Signature': `t=${ts},v1=${sig}`,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      status = 'failed';
      lastError = String(err);
    }
    // TODO(phase-2): exponential backoff retries via next_retry_at + scheduled function
    await admin.from('webhook_deliveries').insert({
      endpoint_id: ep.id,
      report_id: report.id,
      status,
      attempts: 1,
      last_error: lastError,
    });
  }

  return new Response('ok');
});

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
