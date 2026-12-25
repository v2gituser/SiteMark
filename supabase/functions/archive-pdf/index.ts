// Supabase Edge Function: archive-pdf (Tier 3.2)
// Optional Vault-backed Cloud Drive Auto-Archiver for SharePoint/OneDrive and Google Drive.
// Triggered by a Database Webhook on `reports` INSERT.
//
// Security:
//   - OAuth refresh tokens live strictly in Supabase Vault (`vault.decrypted_secrets`),
//     referenced by `org_archives.vault_secret_id` (never stored in plaintext tables).
//   - Deterministic archive path:
//     /{Customer}/{Site}/{Job_Number}/sitemark-{date}-v{version}.pdf

import { createClient } from 'npm:@supabase/supabase-js@2';

function cleanSegment(val: unknown, fallback: string) {
  const s = String(val ?? '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .slice(0, 64);
  return s || fallback;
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

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const expectedSecret = Deno.env.get('WEBHOOK_DISPATCH_SECRET');
  if (!expectedSecret) {
    return new Response(
      JSON.stringify({ error: 'Server misconfigured: WEBHOOK_DISPATCH_SECRET is not set' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
  const providedSecret = req.headers.get('X-Webhook-Secret') ?? '';
  if (!timingSafeEqualStr(providedSecret, expectedSecret)) {
    return new Response('Unauthorized', { status: 401 });
  }

  const payload = await req.json().catch(() => null);
  const report = payload?.record;
  if (!report?.org_id || !report?.pdf_path) {
    return new Response(JSON.stringify({ ignored: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  const { data: archives } = await admin
    .from('org_archives')
    .select('id, provider, root_folder_id, vault_secret_id')
    .eq('org_id', report.org_id)
    .eq('active', true);

  if (!archives?.length) {
    return new Response(JSON.stringify({ archived: 0 }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { data: pdfBlob, error: dlErr } = await admin.storage
    .from('reports')
    .download(report.pdf_path);
  if (dlErr || !pdfBlob) {
    return new Response(JSON.stringify({ error: 'PDF download failed' }), { status: 500 });
  }
  const pdfBytes = new Uint8Array(await pdfBlob.arrayBuffer());

  const job = report.log?.job || {};
  const customer = cleanSegment(job.customer, 'Customer');
  const site = cleanSegment(job.site, 'Site');
  const jobNo = cleanSegment(job.job_number || report.job_id, 'Job');
  const dateStr = cleanSegment(job.date || String(report.confirmed_at || '').slice(0, 10), 'report');
  const fileName = `sitemark-${dateStr}-v${report.version || 1}.pdf`;
  const relativePath = `${customer}/${site}/${jobNo}/${fileName}`;

  const results = [];
  for (const cfg of archives) {
    const { data: secretRow } = await admin
      .schema('vault')
      .from('decrypted_secrets')
      .select('decrypted_secret')
      .eq('id', cfg.vault_secret_id)
      .maybeSingle();

    const refreshToken = secretRow?.decrypted_secret;
    if (!refreshToken) {
      results.push({ provider: cfg.provider, ok: false, error: 'Missing Vault secret' });
      continue;
    }

    try {
      if (cfg.provider === 'sharepoint') {
        const accessToken = await exchangeMicrosoftToken(refreshToken);
        const uploadUrl = `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(
          cfg.root_folder_id
        )}/root:/${encodeURI(relativePath)}:/content`;
        const res = await fetch(uploadUrl, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/pdf',
          },
          body: pdfBytes,
        });
        if (!res.ok) throw new Error(`SharePoint HTTP ${res.status}`);
        results.push({ provider: 'sharepoint', ok: true, path: relativePath });
      } else if (cfg.provider === 'google_drive') {
        const accessToken = await exchangeGoogleToken(refreshToken);
        const boundary = `sitemark_${crypto.randomUUID()}`;
        const metadata = JSON.stringify({
          name: `${customer}_${site}_${jobNo}_${fileName}`,
          parents: [cfg.root_folder_id],
        });
        const head = new TextEncoder().encode(
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`
        );
        const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
        const multipart = new Uint8Array(head.length + pdfBytes.length + tail.length);
        multipart.set(head, 0);
        multipart.set(pdfBytes, head.length);
        multipart.set(tail, head.length + pdfBytes.length);

        const res = await fetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': `multipart/related; boundary=${boundary}`,
            },
            body: multipart,
          }
        );
        if (!res.ok) throw new Error(`Google Drive HTTP ${res.status}`);
        results.push({ provider: 'google_drive', ok: true, name: `${customer}_${site}_${jobNo}_${fileName}` });
      }
    } catch (err) {
      results.push({ provider: cfg.provider, ok: false, error: String(err) });
    }
  }

  return new Response(JSON.stringify({ archived: results.filter((r) => r.ok).length, results }), {
    headers: { 'Content-Type': 'application/json' },
  });
});

async function exchangeMicrosoftToken(refreshToken: string) {
  const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: Deno.env.get('MS_OAUTH_CLIENT_ID') || '',
      client_secret: Deno.env.get('MS_OAUTH_CLIENT_SECRET') || '',
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope: 'Files.ReadWrite.All offline_access',
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error('Microsoft token refresh failed');
  return data.access_token as string;
}

async function exchangeGoogleToken(refreshToken: string) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: Deno.env.get('GOOGLE_OAUTH_CLIENT_ID') || '',
      client_secret: Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET') || '',
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error('Google token refresh failed');
  return data.access_token as string;
}
