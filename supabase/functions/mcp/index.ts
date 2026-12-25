// Supabase Edge Function: mcp (Phase 3)
// Remote Model Context Protocol (MCP) Streamable HTTP endpoint for company
// systems and cloud AI agents (Claude, Codex, AutoGPT, Zapier, etc.).
//
// Auth: Authorization: Bearer smk_<org_api_key>
// Protocol: JSON-RPC 2.0 over HTTP POST

import { createClient } from 'npm:@supabase/supabase-js@2';
import { formatWebhookPayload } from '../../../src/lib/integrations/enterpriseAdapters.js';

const REMOTE_TOOLS = [
  {
    name: 'list_jobs',
    description: 'List active maintenance jobs for this organization.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', default: 50 } },
      additionalProperties: false,
    },
  },
  {
    name: 'list_entries',
    description: 'List work log entries for a specific job in this organization.',
    inputSchema: {
      type: 'object',
      properties: { job_id: { type: 'string' } },
      required: ['job_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_reports',
    description: 'List confirmed reports for this organization with optional cursor and review_status filter.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', default: 50 },
        cursor: { type: 'string' },
        review_status: { type: 'string', enum: ['pending', 'approved', 'changes_requested'] },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_report',
    description: 'Fetch a confirmed report by ID, optionally formatted for SAP PM, Maximo, or ServiceNow.',
    inputSchema: {
      type: 'object',
      properties: {
        report_id: { type: 'string' },
        format: { type: 'string', enum: ['sitemark', 'sap_pm', 'maximo', 'servicenow'] },
      },
      required: ['report_id'],
      additionalProperties: false,
    },
  },
];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors() });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  const auth = await authenticate(admin, req.headers.get('Authorization'));
  if (!auth) {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } }, 401);
  }

  const rpc = await req.json().catch(() => null);
  if (!rpc || rpc.jsonrpc !== '2.0') {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON-RPC request' } }, 400);
  }

  const { id, method, params = {} } = rpc;
  if (id === undefined || id === null) {
    return new Response(null, { status: 202, headers: cors() });
  }

  switch (method) {
    case 'initialize':
      return json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'sitemark-remote', version: '0.2.0' },
        },
      });
    case 'ping':
      return json({ jsonrpc: '2.0', id, result: {} });
    case 'tools/list':
      return json({ jsonrpc: '2.0', id, result: { tools: REMOTE_TOOLS } });
    case 'tools/call': {
      try {
        const result = await executeRemoteTool(admin, auth, params.name, params.arguments || {});
        return json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError: false,
          },
        });
      } catch (err) {
        return json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ error: String(err) }) }],
            isError: true,
          },
        });
      }
    }
    default:
      return json({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
  }
});

type ApiKeyAuth = {
  org_id: string;
  scopes: string[];
};

function hasScope(auth: ApiKeyAuth, required: string) {
  const scopes = Array.isArray(auth.scopes) ? auth.scopes : ['reports:read'];
  if (scopes.includes('*') || scopes.includes(required)) return true;
  if (required === 'jobs:read' && scopes.includes('reports:read')) return true;
  return false;
}

async function executeRemoteTool(
  admin: ReturnType<typeof createClient>,
  auth: ApiKeyAuth,
  name: string,
  args: Record<string, unknown>
) {
  const orgId = auth.org_id;
  switch (name) {
    case 'list_jobs': {
      if (!hasScope(auth, 'jobs:read')) throw new Error('Missing scope: jobs:read');
      const limit = Math.min(Math.max(1, Number(args.limit || 50)), 200);
      const { data, error } = await admin
        .from('jobs')
        .select('id, date, customer, site, job_number, equipment, updated_at')
        .eq('org_id', orgId)
        .is('deleted_at', null)
        .order('updated_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return { jobs: data ?? [] };
    }
    case 'list_entries': {
      if (!hasScope(auth, 'jobs:read')) throw new Error('Missing scope: jobs:read');
      const { data, error } = await admin
        .from('records')
        .select('id, source_id, job_id, time, text, tags, equipment_id, ai_refined_text')
        .eq('org_id', orgId)
        .eq('job_id', String(args.job_id || ''))
        .is('deleted_at', null)
        .order('time', { ascending: true });
      if (error) throw new Error(error.message);
      return { entries: data ?? [] };
    }
    case 'list_reports': {
      if (!hasScope(auth, 'reports:read')) throw new Error('Missing scope: reports:read');
      const limit = Math.min(Math.max(1, Number(args.limit || 50)), 200);
      let q = admin
        .from('reports')
        .select('id, job_id, version, confirmed_at, confirmed_by, review_status, pdf_sha256, created_at')
        .eq('org_id', orgId)
        .order('created_at', { ascending: true })
        .limit(limit);
      if (args.cursor) q = q.gt('created_at', String(args.cursor));
      if (args.review_status) q = q.eq('review_status', String(args.review_status));
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return { reports: data ?? [] };
    }
    case 'get_report': {
      if (!hasScope(auth, 'reports:read')) throw new Error('Missing scope: reports:read');
      const { data: report, error } = await admin
        .from('reports')
        .select('*')
        .eq('org_id', orgId)
        .eq('id', String(args.report_id || ''))
        .single();
      if (error || !report) throw new Error('Report not found');
      let pdfUrl: string | null = null;
      if (report.pdf_path) {
        const { data } = await admin.storage.from('reports').createSignedUrl(report.pdf_path, 3600);
        pdfUrl = data?.signedUrl ?? null;
      }
      return formatWebhookPayload(String(args.format || 'sitemark'), { ...report, pdf_url: pdfUrl });
    }
    default:
      throw new Error(`Unknown remote tool: ${name}`);
  }
}

async function authenticate(
  admin: ReturnType<typeof createClient>,
  header: string | null
): Promise<ApiKeyAuth | null> {
  const key = header?.replace(/^Bearer\s+/i, '').trim();
  if (!key?.startsWith('smk_')) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const { data } = await admin
    .from('api_keys')
    .select('org_id, scopes')
    .eq('key_hash', hash)
    .is('revoked_at', null)
    .maybeSingle();
  if (!data?.org_id) return null;
  return {
    org_id: data.org_id,
    scopes: Array.isArray(data.scopes) ? data.scopes : ['reports:read'],
  };
}

function cors() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
  };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors() },
  });
}
