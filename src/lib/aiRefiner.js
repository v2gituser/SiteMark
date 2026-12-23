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

export function isAIRefinerConfigured(config = {}) {
  return Boolean(config?.endpoint);
}

export async function refineEntriesOnline(entries, config = {}) {
  if (!isAIRefinerConfigured(config) || !entries.length) {
    return null;
  }

  const response = await fetch(config.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      entries: entries.map((e) => ({
        id: e.id,
        source_id: e.source_id || e.id,
        text: e.text || '',
        tags: e.tags || [],
        time: e.time,
      })),
    }),
  });

  if (!response.ok) {
    throw new Error(`AI refinement HTTP ${response.status}`);
  }

  const data = await response.json();
  return Array.isArray(data?.refined) ? data.refined : null;
}
