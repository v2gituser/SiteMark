// Supabase Edge Function: dispatch-webhook (Phase 2 & Phase 3)
// Triggered by:
//   1. Database Webhook on `reports` INSERT (sends confirmed report to org endpoints)
//   2. Scheduled cron POST { "action": "retry_failed" } (exponential backoff retries)
//
// Supports native SiteMark payload plus SAP PM, IBM Maximo, and ServiceNow adapters.
//
// Receiver verification:
//   signature = hex(HMAC_SHA256(secret, `${timestamp}.${rawBody}`))
//   header: `X-SiteMark-Signature: t=<timestamp>,v1=<signature>`
//   reject if |now - timestamp| > 5 minutes

import { createClient } from 'npm:@supabase/supabase-js@2';
import { formatWebhookPayload } from '../../../src/lib/integrations/enterpriseAdapters.js';

const SIGNED_URL_TTL = 60 * 60 * 24 * 7; // 7 days
const MAX_ATTEMPTS = 5;

function nextRetryIso(attempts: number) {
  if (attempts >= MAX_ATTEMPTS) return null;
  const delaySec = Math.min(60 * 2 ** (attempts - 1), 3600);
  return new Date(Date.now() + delaySec * 1000).toISOString();
}

async function deliverOne(
  ep: { id: string; url: string; secret: string; format?: string },
  reportPayload: Record<string, unknown>
) {
  const body = JSON.stringify(formatWebhookPayload(ep.format || 'sitemark', reportPayload));
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = await hmacHex(ep.secret, `${ts}.${body}`);
  try {
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-SiteMark-Event': 'report.confirmed',
        'X-SiteMark-Format': ep.format || 'sitemark',
        'X-SiteMark-Signature': `t=${ts},v1=${sig}`,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: 'delivered', lastError: null };
  } catch (err) {
    return { status: 'failed', lastError: String(err) };
  }
}

Deno.serve(async (req) => {
  const expectedSecret = Deno.env.get('WEBHOOK_DISPATCH_SECRET');
  if (expectedSecret) {
    const provided = req.headers.get('X-Webhook-Secret');
    if (provided !== expectedSecret) {
      return new Response('Unauthorized', { status: 401 });
    }
  }

  const payload = await req.json().catch(() => null);
  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  // Mode 2: Scheduled retry of failed deliveries
  if (payload?.action === 'retry_failed') {
    const nowIso = new Date().toISOString();
    const { data: pending } = await admin
      .from('webhook_deliveries')
      .select('id, endpoint_id, report_id, attempts')
      .eq('status', 'failed')
      .lt('attempts', MAX_ATTEMPTS)
      .lte('next_retry_at', nowIso)
      .limit(25);

    let retried = 0;
    for (const del of pending ?? []) {
      const [{ data: ep }, { data: report }] = await Promise.all([
        admin.from('webhook_endpoints').select('id, url, secret, format, active').eq('id', del.endpoint_id).single(),
        admin.from('reports').select('*').eq('id', del.report_id).single(),
      ]);
      if (!ep?.active || !report) continue;

      let pdfUrl: string | null = null;
      if (report.pdf_path) {
        const { data } = await admin.storage.from('reports').createSignedUrl(report.pdf_path, SIGNED_URL_TTL);
        pdfUrl = data?.signedUrl ?? null;
      }
      const nextAttempts = (del.attempts || 1) + 1;
      const outcome = await deliverOne(ep, {
        id: report.id,
        job_id: report.job_id,
        version: report.version,
        confirmed_at: report.confirmed_at,
        confirmed_by: report.confirmed_by,
        log: report.log,
        pdf_url: pdfUrl,
        pdf_sha256: report.pdf_sha256,
      });
      await admin
        .from('webhook_deliveries')
        .update({
          status: outcome.status,
          attempts: nextAttempts,
          last_error: outcome.lastError,
          next_retry_at: outcome.status === 'failed' ? nextRetryIso(nextAttempts) : null,
        })
        .eq('id', del.id);
      retried++;
    }
    return new Response(JSON.stringify({ retried }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Mode 1: Database Webhook on `reports` INSERT
  const report = payload?.record;
  if (!report?.org_id) return new Response('ignored (personal report)', { status: 200 });

  const { data: endpoints } = await admin
    .from('webhook_endpoints')
    .select('id, url, secret, format')
    .eq('org_id', report.org_id)
    .eq('active', true)
    .contains('events', ['report.confirmed']);

  let pdfUrl: string | null = null;
  if (report.pdf_path) {
    const { data } = await admin.storage.from('reports').createSignedUrl(report.pdf_path, SIGNED_URL_TTL);
    pdfUrl = data?.signedUrl ?? null;
  }

  const reportPayload = {
    id: report.id,
    job_id: report.job_id,
    version: report.version,
    confirmed_at: report.confirmed_at,
    confirmed_by: report.confirmed_by,
    log: report.log,
    pdf_url: pdfUrl,
    pdf_sha256: report.pdf_sha256,
  };

  for (const ep of endpoints ?? []) {
    const outcome = await deliverOne(ep, reportPayload);
    await admin.from('webhook_deliveries').insert({
      endpoint_id: ep.id,
      report_id: report.id,
      status: outcome.status,
      attempts: 1,
      last_error: outcome.lastError,
      next_retry_at: outcome.status === 'failed' ? nextRetryIso(1) : null,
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
