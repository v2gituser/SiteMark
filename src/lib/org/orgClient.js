/**
 * Organization, role, invite, API key, webhook, and supervisor review client
 * (Phase 2 & Phase 3). Only active when Supabase is configured and signed in.
 */
import { getSupabase } from '../auth/authClient.js';
import { validateWebhookUrl } from '../integrations/enterpriseAdapters.js';

async function requireClient() {
  const sb = await getSupabase();
  if (!sb) throw new Error('Cloud sync is not configured');
  return sb;
}

function randomHex(byteLength = 24) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ───────────────────────── Organizations & Members ─────────────────────────
export async function listMyOrganizations() {
  const sb = await requireClient();
  const { data, error } = await sb
    .from('memberships')
    .select('role, org_id, organizations ( id, name, sso_domain, created_at )');
  if (error) throw error;
  return (data || [])
    .filter((row) => row.organizations)
    .map((row) => ({
      id: row.organizations.id,
      name: row.organizations.name,
      sso_domain: row.organizations.sso_domain,
      role: row.role,
    }));
}

export async function createOrganization(name, ssoDomain = '') {
  const sb = await requireClient();
  const { data, error } = await sb.rpc('create_organization', {
    p_name: name.trim(),
    p_sso_domain: ssoDomain.trim() || null,
  });
  if (error) throw error;
  return { ...data, role: 'admin' };
}

export async function listOrgMembers(orgId) {
  const sb = await requireClient();
  const { data, error } = await sb
    .from('memberships')
    .select('user_id, role, created_at')
    .eq('org_id', orgId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function inviteOrgMember(orgId, email, role = 'technician') {
  const sb = await requireClient();
  const { data: auth } = await sb.auth.getUser();
  const plaintextToken = randomHex(24);
  const tokenHash = await sha256Hex(plaintextToken);
  const { data, error } = await sb
    .from('org_invites')
    .insert({
      org_id: orgId,
      email: email.trim().toLowerCase(),
      role,
      token_hash: tokenHash,
      invited_by: auth?.user?.id || null,
    })
    .select('id, email, role, expires_at')
    .single();
  if (error) throw error;
  return { ...data, token: plaintextToken };
}

export async function acceptOrgInvite(token) {
  const sb = await requireClient();
  const { data, error } = await sb.rpc('accept_org_invite', {
    p_token: token.trim(),
  });
  if (error) throw error;
  return data;
}

export async function updateMemberRole(orgId, userId, role) {
  const sb = await requireClient();
  const { error } = await sb
    .from('memberships')
    .update({ role })
    .eq('org_id', orgId)
    .eq('user_id', userId);
  if (error) throw error;
}

// ───────────────────────── API Keys ─────────────────────────
export async function listApiKeys(orgId) {
  const sb = await requireClient();
  const { data, error } = await sb
    .from('api_keys')
    .select('id, name, key_prefix, scopes, created_at, revoked_at')
    .eq('org_id', orgId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

/**
 * Generates `smk_<48-hex>` client-side, stores ONLY its SHA-256 hash on the
 * server, and returns `{ record, plaintextKey }` so the full key is shown once.
 */
export async function createApiKey(orgId, name, scopes = ['reports:read']) {
  const sb = await requireClient();
  const { data: auth } = await sb.auth.getUser();
  const plaintextKey = `smk_${randomHex(24)}`;
  const keyPrefix = plaintextKey.slice(0, 10);
  const keyHash = await sha256Hex(plaintextKey);
  const safeScopes = Array.isArray(scopes) && scopes.length ? scopes : ['reports:read'];

  const { data, error } = await sb
    .from('api_keys')
    .insert({
      org_id: orgId,
      name: name.trim(),
      key_prefix: keyPrefix,
      key_hash: keyHash,
      scopes: safeScopes,
      created_by: auth?.user?.id || null,
    })
    .select('id, name, key_prefix, scopes, created_at, revoked_at')
    .single();
  if (error) throw error;
  return { record: data, plaintextKey };
}

export async function revokeApiKey(keyId) {
  const sb = await requireClient();
  const { error } = await sb
    .from('api_keys')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', keyId);
  if (error) throw error;
}

// ───────────────────────── Webhooks ─────────────────────────
export async function listWebhooks(orgId) {
  const sb = await requireClient();
  const { data, error } = await sb
    .from('webhook_endpoints')
    .select('id, url, format, events, active, created_at')
    .eq('org_id', orgId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function createWebhook(
  orgId,
  url,
  format = 'sitemark',
  events = ['report.confirmed'],
  customSecret = ''
) {
  const check = validateWebhookUrl(url);
  if (!check.ok) throw new Error(check.reason);
  const sb = await requireClient();
  const secret = customSecret.trim() || `whsec_${randomHex(24)}`;
  const safeEvents = Array.isArray(events) && events.length ? events : ['report.confirmed'];
  const { data, error } = await sb
    .from('webhook_endpoints')
    .insert({
      org_id: orgId,
      url: check.url,
      secret,
      format,
      events: safeEvents,
      active: true,
    })
    .select('id, url, format, events, active, created_at')
    .single();
  if (error) throw error;
  return { record: data, secret };
}

export async function sendTestWebhook(endpointId) {
  const sb = await requireClient();
  const { data, error } = await sb.functions.invoke('dispatch-webhook', {
    body: { action: 'send_test', endpoint_id: endpointId },
  });
  if (error) throw error;
  return data;
}

export async function deleteWebhook(id) {
  const sb = await requireClient();
  const { error } = await sb.from('webhook_endpoints').delete().eq('id', id);
  if (error) throw error;
}

// ───────────────────────── Supervisor Review Queue ─────────────────────────
export async function listOrgReportsForReview(orgId) {
  const sb = await requireClient();
  const { data, error } = await sb
    .from('reports')
    .select('id, job_id, version, confirmed_at, confirmed_by, review_status, review_note, reviewed_at, pdf_sha256')
    .eq('org_id', orgId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return data || [];
}

export async function reviewOrgReport(reportId, status, note = '') {
  const sb = await requireClient();
  const { data, error } = await sb.rpc('review_report', {
    p_report_id: reportId,
    p_status: status,
    p_note: note.trim() || null,
  });
  if (error) throw error;
  return data;
}
