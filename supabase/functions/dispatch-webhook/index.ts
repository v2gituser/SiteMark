// Supabase Edge Function: dispatch-webhook (Tier 2 & Tier 3)
//
// Modes:
//   1. POST { action: "send_test", endpoint_id }  (Admin Supabase JWT -> live test ping)
//   2. POST { action: "retry_failed" }            (Cron retry with exponential backoff)
//   3. Database Webhook on `reports` INSERT       (`report.confirmed` + `issue.flagged`)
//   4. Database Webhook on `reports` UPDATE       (`report.reviewed`)
//   5. Database Webhook on `jobs` INSERT          (`job.created`)
//
// Security:
//   - Strict SSRF URL validation (blocks localhost, private IPs, cloud metadata).
//   - HMAC-SHA256 `X-SiteMark-Signature: t=<ts>,v1=<hex>` on every delivery.
//   - Native bot signing for Feishu (body timestamp+sign) and DingTalk (query timestamp+sign).

import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  formatWebhookPayload,
  validateWebhookUrl,
} from '../../../src/lib/integrations/enterpriseAdapters.js';

const SIGNED_URL_TTL = 60 * 60 * 24 * 7; // 7 days
const MAX_ATTEMPTS = 5;

function nextRetryIso(attempts: number) {
  if (attempts >= MAX_ATTEMPTS) return null;
  const delaySec = Math.min(60 * 2 ** (attempts - 1), 3600);
  return new Date(Date.now() + delaySec * 1000).toISOString();
}

function buildSampleReport(orgId: string) {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  return {
    id: `test-${Date.now().toString(36)}`,
    org_id: orgId,
    job_id: 'sample-job',
    version: 1,
    confirmed_at: now,
    confirmed_by: 'SiteMark Test',
    review_status: 'pending',
    pdf_url: 'https://example.com/sitemark-sample-report.pdf',
    pdf_sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    log: {
      job: {
        id: 'sample-job',
        date: today,
        customer: 'East Manufacturing',
        site: 'Plant 2 · Line 3',
        job_number: 'WO-TEST-001',
        equipment: { id: 'PUMP-01', brand: 'Grundfos', model: 'CR32-4' },
      },
      equipment: [
        {
          equipment_id: 'PUMP-01',
          entries: [{ time: now, text: 'Voltage 380 V, replaced bearing 6205 x1', source_ids: ['src-test-1'] }],
          readings: [{ name: 'Voltage', value: 380, unit: 'V', source_ids: ['src-test-1'] }],
          parts_used: [{ name: 'bearing', model: '6205', qty: 1, source_ids: ['src-test-1'] }],
        },
      ],
      open_issues: [],
      follow_ups: [{ text: 'Inspect seal next Monday', due: 'Next Monday', severity: 'med', source_ids: ['src-test-1'] }],
      safety: [{ text: 'Loose gearbox guard', severity: 'high', source_ids: ['src-test-1'] }],
    },
  };
}

async function verifyPublicDns(rawUrl: string): Promise<{ ok: boolean; reason?: string }> {
  let host: string;
  try {
    host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch (_) {
    return { ok: false, reason: 'Invalid URL' };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return { ok: true };
  }
  const resolved: string[] = [];
  for (const recordType of ['A', 'AAAA'] as const) {
    try {
      const ips = await Deno.resolveDns(host, recordType);
      resolved.push(...ips);
    } catch (_) {
      // ignore missing record type
    }
  }
  if (!resolved.length) {
    return { ok: false, reason: 'DNS resolution failed for webhook hostname' };
  }
  for (const ip of resolved) {
    const hostLiteral = ip.includes(':') ? `[${ip}]` : ip;
    const ipCheck = validateWebhookUrl(`https://${hostLiteral}/`);
    if (!ipCheck.ok) {
      return { ok: false, reason: `Webhook hostname resolved to blocked IP (${ip})` };
    }
  }
  return { ok: true };
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

async function deliverPayload(
  ep: { id: string; url: string; secret: string; format?: string },
  payloadObj: Record<string, unknown>,
  { event, eventId }: { event: string; eventId: string }
) {
  const check = validateWebhookUrl(ep.url);
  if (!check.ok) {
    return { status: 'failed', httpStatus: null, lastError: `SSRF blocked: ${check.reason}` };
  }
  const dnsCheck = await verifyPublicDns(ep.url);
  if (!dnsCheck.ok) {
    return { status: 'failed', httpStatus: null, lastError: `SSRF DNS blocked: ${dnsCheck.reason}` };
  }

  let targetUrl = check.url;
  const format = ep.format || 'sitemark';
  const isCustomBotSecret = Boolean(ep.secret && !ep.secret.startsWith('whsec_'));
  let finalPayload = payloadObj;

  // Native Feishu bot signing (body timestamp + sign)
  if (format === 'feishu' && isCustomBotSecret) {
    const ts = Math.floor(Date.now() / 1000).toString();
    const sign = await hmacBase64(`${ts}\n${ep.secret}`, '');
    finalPayload = { timestamp: ts, sign, ...payloadObj };
  }

  // Native DingTalk "加签" signing (query timestamp + sign)
  if (format === 'dingtalk' && isCustomBotSecret) {
    const ms = Date.now().toString();
    const sign = await hmacBase64(ep.secret, `${ms}\n${ep.secret}`);
    const sep = targetUrl.includes('?') ? '&' : '?';
    targetUrl = `${targetUrl}${sep}timestamp=${ms}&sign=${encodeURIComponent(sign)}`;
  }

  const body = JSON.stringify(finalPayload);
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = await hmacHex(ep.secret, `${ts}.${body}`);

  try {
    const res = await fetch(targetUrl, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'X-SiteMark-Event': event,
        'X-SiteMark-Event-Id': eventId,
        'X-SiteMark-Format': format,
        'X-SiteMark-Signature': `t=${ts},v1=${sig}`,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { status: 'failed', httpStatus: res.status, lastError: `HTTP ${res.status}` };
    }
    return { status: 'delivered', httpStatus: res.status, lastError: null };
  } catch (err) {
    return { status: 'failed', httpStatus: null, lastError: String(err) };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors() });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(supabaseUrl, serviceKey);

  const payload = await req.json().catch(() => null);

  // Mode 1: Admin "Send Test Event" from SettingsView (authenticated by Supabase User JWT)
  if (payload?.action === 'send_test') {
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: auth } = await userClient.auth.getUser();
    if (!auth?.user) return json({ error: 'Unauthorized' }, 401);

    const { data: ep } = await admin
      .from('webhook_endpoints')
      .select('id, org_id, url, secret, format')
      .eq('id', String(payload.endpoint_id || ''))
      .single();
    if (!ep) return json({ error: 'Webhook endpoint not found' }, 404);

    const { data: mem } = await admin
      .from('memberships')
      .select('role')
      .eq('org_id', ep.org_id)
      .eq('user_id', auth.user.id)
      .maybeSingle();
    if (mem?.role !== 'admin') return json({ error: 'Org admin role required' }, 403);

    const eventId = `evt_test_${crypto.randomUUID()}`;
    const sample = buildSampleReport(ep.org_id);
    const formatted = formatWebhookPayload(ep.format || 'sitemark', sample, {
      event: 'webhook.test',
      eventId,
      orgId: ep.org_id,
    });
    const outcome = await deliverPayload(ep, formatted, { event: 'webhook.test', eventId });

    await admin.from('webhook_deliveries').insert({
      endpoint_id: ep.id,
      report_id: null,
      event_id: eventId,
      event_type: 'webhook.test',
      payload: formatted,
      status: outcome.status,
      http_status: outcome.httpStatus,
      attempts: 1,
      last_error: outcome.lastError,
      next_retry_at: null,
    });

    return json({
      ok: outcome.status === 'delivered',
      status: outcome.status,
      http_status: outcome.httpStatus,
      error: outcome.lastError,
      event_id: eventId,
    });
  }

  // All non-JWT modes MUST verify WEBHOOK_DISPATCH_SECRET (fail closed)
  const expectedSecret = Deno.env.get('WEBHOOK_DISPATCH_SECRET');
  if (!expectedSecret) {
    return json({ error: 'Server misconfigured: WEBHOOK_DISPATCH_SECRET is not set' }, 500);
  }
  const providedSecret = req.headers.get('X-Webhook-Secret') ?? '';
  if (!timingSafeEqualStr(providedSecret, expectedSecret)) {
    return new Response('Unauthorized', { status: 401 });
  }

  // Mode 2: Scheduled retry of failed deliveries (works for all event types via stored payload)
  if (payload?.action === 'retry_failed') {
    const nowIso = new Date().toISOString();
    const { data: pending } = await admin
      .from('webhook_deliveries')
      .select('id, endpoint_id, event_id, event_type, payload, attempts')
      .eq('status', 'failed')
      .lt('attempts', MAX_ATTEMPTS)
      .lte('next_retry_at', nowIso)
      .limit(25);

    let retried = 0;
    for (const del of pending ?? []) {
      const { data: ep } = await admin
        .from('webhook_endpoints')
        .select('id, url, secret, format, active')
        .eq('id', del.endpoint_id)
        .single();
      if (!ep?.active || !del.payload) continue;

      const nextAttempts = (del.attempts || 1) + 1;
      const outcome = await deliverPayload(ep, del.payload, {
        event: del.event_type || 'report.confirmed',
        eventId: del.event_id || del.id,
      });
      await admin
        .from('webhook_deliveries')
        .update({
          status: outcome.status,
          http_status: outcome.httpStatus,
          attempts: nextAttempts,
          last_error: outcome.lastError,
          next_retry_at: outcome.status === 'failed' ? nextRetryIso(nextAttempts) : null,
        })
        .eq('id', del.id);
      retried++;
    }
    return json({ retried });
  }

  // Mode 3-5: Database Webhooks (`reports` INSERT/UPDATE, `jobs` INSERT)
  const table = payload?.table || 'reports';
  const opType = payload?.type || 'INSERT';
  const record = payload?.record;
  if (!record?.org_id) return json({ ignored: true });

  const eventsToFire: string[] = [];
  if (table === 'jobs' && opType === 'INSERT') {
    eventsToFire.push('job.created');
  } else if (table === 'reports' && opType === 'UPDATE') {
    if (record.review_status && record.review_status !== payload?.old_record?.review_status) {
      eventsToFire.push('report.reviewed');
    }
  } else if (table === 'reports' && opType === 'INSERT') {
    eventsToFire.push('report.confirmed');
    const log = record.log || {};
    const hasHigh = [...(log.safety || []), ...(log.open_issues || [])].some(
      (x: { severity?: string }) => x?.severity === 'high'
    );
    if (hasHigh) eventsToFire.push('issue.flagged');
  }

  if (!eventsToFire.length) return json({ ignored: true });

  let pdfUrl: string | null = null;
  if (table === 'reports' && record.pdf_path) {
    const { data } = await admin.storage.from('reports').createSignedUrl(record.pdf_path, SIGNED_URL_TTL);
    pdfUrl = data?.signedUrl ?? null;
  }

  const basePayload =
    table === 'reports'
      ? {
          id: record.id,
          org_id: record.org_id,
          job_id: record.job_id,
          version: record.version,
          confirmed_at: record.confirmed_at,
          confirmed_by: record.confirmed_by,
          review_status: record.review_status,
          review_note: record.review_note,
          log: record.log,
          pdf_url: pdfUrl,
          pdf_sha256: record.pdf_sha256,
        }
      : {
          id: record.id,
          org_id: record.org_id,
          job_id: record.id,
          log: { job: record, equipment: [], open_issues: [], follow_ups: [], safety: [] },
        };

  for (const event of eventsToFire) {
    const { data: endpoints } = await admin
      .from('webhook_endpoints')
      .select('id, url, secret, format')
      .eq('org_id', record.org_id)
      .eq('active', true)
      .contains('events', [event]);

    for (const ep of endpoints ?? []) {
      const eventId = `evt_${crypto.randomUUID()}`;
      const formatted = formatWebhookPayload(ep.format || 'sitemark', basePayload, {
        event,
        eventId,
        orgId: record.org_id,
      });
      const outcome = await deliverPayload(ep, formatted, { event, eventId });
      await admin.from('webhook_deliveries').insert({
        endpoint_id: ep.id,
        report_id: table === 'reports' ? record.id : null,
        event_id: eventId,
        event_type: event,
        payload: formatted,
        status: outcome.status,
        http_status: outcome.httpStatus,
        attempts: 1,
        last_error: outcome.lastError,
        next_retry_at: outcome.status === 'failed' ? nextRetryIso(1) : null,
      });
    }
  }

  return json({ ok: true, events: eventsToFire });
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

async function hmacBase64(secret: string, message: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  let bin = '';
  for (const b of new Uint8Array(sig)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function cors() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info, x-webhook-secret',
  };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors() },
  });
}
