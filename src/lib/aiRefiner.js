import { createTranslator } from './i18n.js';

export function aiStatusLabel(status, lang = 'en') {
  const t = createTranslator(lang);
  const map = {
    local: t('aiLocal'),
    queued: t('aiQueued'),
    refining: t('aiRefining'),
    refined: t('aiRefined'),
    error: t('aiError'),
  };
  return map[status] || map.local;
}

/**
 * Resolve the AI refinement endpoint:
 *  1. Explicit `VITE_AI_REFINE_ENDPOINT` if provided
 *  2. Otherwise, the Supabase Edge Function `${VITE_SUPABASE_URL}/functions/v1/ai-refine`
 *     authenticated with the signed-in user's session JWT (no client API key!).
 */
export function resolveAiRefineEndpoint(config = {}) {
  if (config?.endpoint) return config.endpoint;
  if (config?.supabaseUrl) {
    return `${String(config.supabaseUrl).replace(/\/$/, '')}/functions/v1/ai-refine`;
  }
  return '';
}

export function isAIRefinerConfigured(config = {}) {
  const endpoint = resolveAiRefineEndpoint(config);
  if (!endpoint) return false;
  if (!config?.endpoint && config?.supabaseUrl) {
    return Boolean(config?.accessToken);
  }
  return true;
}

export async function refineEntriesOnline(entries, config = {}) {
  const endpoint = resolveAiRefineEndpoint(config);
  if (!isAIRefinerConfigured(config) || !entries.length) {
    return null;
  }

  const headers = { 'Content-Type': 'application/json' };
  if (config?.accessToken) {
    headers.Authorization = `Bearer ${config.accessToken}`;
  }
  if (config?.supabaseAnonKey) {
    headers.apikey = config.supabaseAnonKey;
  }

  const fetchOpts = {
    method: 'POST',
    headers,
    body: JSON.stringify({
      entries: entries.map((e) => ({
        id: e.id,
        source_id: e.source_id || e.id,
        text: e.text || '',
        tags: e.tags || [],
        time: e.time,
      })),
    }),
  };
  if (config?.signal) {
    fetchOpts.signal = config.signal;
  }

  const response = await fetch(endpoint, fetchOpts);

  if (!response.ok) {
    throw new Error(`AI refinement HTTP ${response.status}`);
  }

  const data = await response.json();
  return Array.isArray(data?.refined) ? data.refined : null;
}
