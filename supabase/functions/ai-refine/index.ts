// Supabase Edge Function: ai-refine (Phase 2)
// Moves the AI refinement key off the client (VITE_AI_REFINE_KEY is currently
// bundled into the PWA). Request/response shape matches src/lib/aiRefiner.js:
//   POST { entries: [{ id, source_id, text, tags, time }] }
//   ->   { refined: [{ id, text }] }
//
// Deploy: supabase functions deploy ai-refine
// Secrets: supabase secrets set LLM_API_KEY=... LLM_MODEL=...

import { createClient } from 'npm:@supabase/supabase-js@2';

const MAX_ENTRIES = 50;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors() });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // Require a signed-in SiteMark user (JWT from supabase-js session).
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) return json({ error: 'Unauthorized' }, 401);

  const body = await req.json().catch(() => null);
  const entries = Array.isArray(body?.entries) ? body.entries.slice(0, MAX_ENTRIES) : [];
  if (!entries.length) return json({ refined: [] });

  // TODO(phase-2): call the LLM with LLM_API_KEY. Prompt rules (project rules):
  //  - organize/clarify only; NEVER invent values, units, quantities, or parts
  //  - keep every number and model string verbatim
  //  - return one item per input id; omit ids you cannot improve
  //  - add per-user rate limiting (e.g. count rows in a usage table)
  const refined: Array<{ id: string; text: string }> = [];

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
