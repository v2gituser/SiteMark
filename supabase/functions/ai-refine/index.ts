// Supabase Edge Function: ai-refine (Phase 2)
// Moves the AI refinement key off the client (no VITE_AI_REFINE_KEY in PWA).
// Request/response shape matches src/lib/aiRefiner.js:
//   POST { entries: [{ id, source_id, text, tags, time }] }
//   ->   { refined: [{ id, text }] }
//
// Deploy: supabase functions deploy ai-refine
// Secrets: supabase secrets set LLM_API_KEY=... LLM_MODEL=gpt-4o-mini LLM_API_URL=https://api.openai.com/v1/chat/completions

import { createClient } from 'npm:@supabase/supabase-js@2';

const MAX_ENTRIES = 50;
const MAX_TEXT_CHARS = 4000;
const DAILY_ENTRY_LIMIT = 500;

const SYSTEM_PROMPT = `You are a field-service work-log organizer for SiteMark.
Rules:
1. Organize and clarify technician notes ONLY. NEVER fabricate or guess missing values, units, quantities, part models, or root causes.
2. Preserve every number, unit, model string, and equipment ID verbatim.
3. Keep the same language as the input entry (Chinese stays Chinese, English stays English).
4. Return strict JSON: { "refined": [ { "id": "<entry_id>", "text": "<organized text>" } ] }.
5. Omit any entry you cannot improve cleanly.`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors() });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth } = await userClient.auth.getUser();
  if (!auth?.user) return json({ error: 'Unauthorized' }, 401);

  const body = await req.json().catch(() => null);
  const entries = Array.isArray(body?.entries) ? body.entries.slice(0, MAX_ENTRIES) : [];
  if (!entries.length) return json({ refined: [] });

  // Per-user 24h rate limit
  const admin = createClient(supabaseUrl, serviceKey);
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: usageRows } = await admin
    .from('ai_refine_usage')
    .select('entry_count')
    .eq('user_id', auth.user.id)
    .gte('created_at', since24h);
  const used = (usageRows ?? []).reduce((sum, r) => sum + (r.entry_count || 0), 0);
  if (used + entries.length > DAILY_ENTRY_LIMIT) {
    return json({ error: 'Daily AI refinement limit reached' }, 429);
  }

  const apiKey = Deno.env.get('LLM_API_KEY');
  if (!apiKey) {
    return json({ refined: [], warning: 'LLM_API_KEY not configured on server' });
  }

  const apiUrl =
    Deno.env.get('LLM_API_URL') || 'https://api.openai.com/v1/chat/completions';
  const model = Deno.env.get('LLM_MODEL') || 'gpt-4o-mini';

  const llmRes = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: JSON.stringify({
            entries: entries.map((e: Record<string, unknown>) => ({
              id: e.id,
              source_id: e.source_id,
              text: typeof e.text === 'string' ? e.text.slice(0, MAX_TEXT_CHARS) : '',
              tags: e.tags,
            })),
          }),
        },
      ],
    }),
    signal: AbortSignal.timeout(25_000),
  });

  if (!llmRes.ok) {
    return json({ error: `Upstream LLM HTTP ${llmRes.status}` }, 502);
  }

  const llmData = await llmRes.json();
  const content = llmData?.choices?.[0]?.message?.content || '{}';
  let parsed: { refined?: Array<{ id?: unknown; text?: unknown }> } = {};
  let parsedOk = true;
  try {
    parsed = JSON.parse(content);
  } catch (_) {
    parsed = {};
    parsedOk = false;
  }

  const validIds = new Set(entries.map((e: Record<string, unknown>) => String(e.id)));
  const refined = (Array.isArray(parsed.refined) ? parsed.refined : [])
    .filter(
      (item) =>
        item &&
        validIds.has(String(item.id)) &&
        typeof item.text === 'string' &&
        item.text.trim().length > 0
    )
    .map((item) => ({ id: String(item.id), text: String(item.text).trim() }));

  if (parsedOk) {
    await admin.from('ai_refine_usage').insert({
      user_id: auth.user.id,
      entry_count: entries.length,
    });
  }

  return json({ refined });
});

function cors() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
  };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors() },
  });
}
