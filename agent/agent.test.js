import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import {
  AGENT_TOOLS,
  createEmptyState,
  executeAgentTool,
} from '../src/lib/agentEngine.js';
import {
  formatWebhookPayload,
  toDingTalkMarkdown,
  toFeishuCard,
  toMaximoWorkOrder,
  toProcoreDailyLog,
  toSapPmNotification,
  toServiceNowIncident,
  toSlackBlockKit,
  toSmartsheetRow,
  toTeamsAdaptiveCard,
  toWeComMarkdown,
  validateWebhookUrl,
} from '../src/lib/integrations/enterpriseAdapters.js';
import { sanitizeCsvCell, workLogToCsv } from '../src/lib/worksheet.js';
import {
  isAIRefinerConfigured,
  resolveAiRefineEndpoint,
} from '../src/lib/aiRefiner.js';

const ROOT = process.cwd();

test('agentEngine enforces SiteMark extraction, confirmation gating, markdown, and backup', () => {
  let state = createEmptyState();

  // 1. Create job
  let res = executeAgentTool(state, 'create_job', {
    customer: 'East Mfg',
    site: 'Line 2',
    equipment_id: 'PUMP-01',
    job_number: 'WO-101',
  });
  state = res.state;
  const jobId = res.result.job.id;
  assert.ok(jobId);

  // 2. Add known tricky sentences from AGENTS.md
  for (const text of [
    '电压 380',
    '换了 bearing 6205 和 coupling 两个',
    '没有漏油了不用跟进',
  ]) {
    res = executeAgentTool(state, 'add_entry', { job_id: jobId, text });
    state = res.state;
    assert.ok(res.result.entry.source_id);
  }

  // 3. Generate work log
  res = executeAgentTool(state, 'generate_work_log', { job_id: jobId });
  state = res.state;
  const log = res.result.log;

  // Missing unit on 电压 380 flagged in needs_confirmation
  assert.equal(log.needs_confirmation.length, 1);
  assert.equal(log.needs_confirmation[0].text, '电压 380');

  // Both parts extracted
  const parts = log.equipment.flatMap((e) => e.parts_used);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].name, 'bearing');
  assert.equal(parts[0].model, '6205');
  assert.equal(parts[1].name, 'coupling');

  // Negated sentence produces no false issues/follow-ups/safety
  assert.equal(log.open_issues.length, 0);
  assert.equal(log.follow_ups.length, 0);
  assert.equal(log.safety.length, 0);

  // 4. Confirming before resolving fails
  assert.throws(() => executeAgentTool(state, 'confirm_work_log', { confirmed_by: 'Claude' }));

  // 5. Resolve missing unit and confirm
  res = executeAgentTool(state, 'resolve_confirmation', {
    target_id: log.needs_confirmation[0].target_id,
    action: 'edit',
    unit: 'V',
  });
  state = res.state;
  assert.equal(res.result.remaining_confirmations, 0);

  res = executeAgentTool(state, 'confirm_work_log', { confirmed_by: 'Claude' });
  state = res.state;
  assert.ok(res.result.log.confirmed_at);

  // 6. Export Markdown (Obsidian & Notion)
  const obs = executeAgentTool(state, 'export_markdown', {
    target: 'obsidian',
    lang: 'en',
  }).result.markdown;
  assert.ok(obs.startsWith('---'));
  assert.ok(obs.includes('380** V'));

  const notion = executeAgentTool(state, 'export_markdown', {
    target: 'notion',
    lang: 'zh',
  }).result.markdown;
  assert.ok(!notion.startsWith('---'));

  // 7. Backup export & merge/replace
  const backup = executeAgentTool(state, 'export_backup').result;
  const merged = executeAgentTool(state, 'import_backup', {
    backup,
    mode: 'merge',
  }).result;
  assert.equal(merged.added_jobs, 0);
  assert.equal(merged.skipped_jobs, 1);

  const replaced = executeAgentTool(createEmptyState(), 'import_backup', {
    backup,
    mode: 'replace',
  }).result;
  assert.equal(replaced.added_jobs, 1);
  assert.equal(replaced.added_records, 3);
});

test('CLI executes end-to-end workflow with file persistence', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemark-cli-'));
  const dataFile = path.join(tmpDir, 'sitemark-data.json');
  const cli = path.join(ROOT, 'agent', 'cli.js');

  try {
    const run = (args) =>
      JSON.parse(
        execFileSync(process.execPath, [cli, ...args, '--data', dataFile], {
          encoding: 'utf8',
        })
      );

    const tools = run(['tools']);
    assert.equal(tools.length, AGENT_TOOLS.length);

    const created = run([
      'create-job',
      '--customer',
      'Acme',
      '--equipment-id',
      'MTR-9',
    ]);
    assert.equal(created.job.customer, 'Acme');

    run(['add-entry', 'pressure 4.2 bar normal', '--tags', '读数']);
    const gen = run(['generate']);
    assert.equal(gen.log.equipment[0].readings[0].value, 4.2);

    const md = run(['export-md', '--target', 'obsidian', '--lang', 'en']);
    assert.ok(md.markdown.includes('4.2** bar'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('MCP stdio server handles initialize, tools/list, tools/call, and resources/read', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemark-mcp-'));
  const dataFile = path.join(tmpDir, 'sitemark-data.json');
  const serverPath = path.join(ROOT, 'agent', 'mcp-server.js');

  try {
    const proc = spawn(process.execPath, [serverPath, '--data', dataFile], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const responses = [];
    let buffer = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) responses.push(JSON.parse(line));
      }
    });

    const send = (obj) => proc.stdin.write(JSON.stringify(obj) + '\n');

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '1.0' } },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'create_job',
        arguments: { customer: 'MCP Plant', equipment_id: 'VALVE-3' },
      },
    });
    send({
      jsonrpc: '2.0',
      id: 4,
      method: 'resources/read',
      params: { uri: 'sitemark://overview' },
    });
    proc.stdin.end();

    await new Promise((resolve, reject) => {
      proc.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(`MCP exited with ${code}`))
      );
      proc.on('error', reject);
    });

    const byId = new Map(responses.map((r) => [r.id, r]));
    assert.equal(byId.get(1).result.serverInfo.name, 'sitemark');
    assert.equal(byId.get(2).result.tools.length, AGENT_TOOLS.length);
    assert.equal(byId.get(3).result.isError, false);
    const created = JSON.parse(byId.get(3).result.content[0].text);
    assert.equal(created.job.customer, 'MCP Plant');

    const overview = JSON.parse(byId.get(4).result.contents[0].text);
    assert.equal(overview.jobs_count, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 2/3: enterprise adapters (SAP PM, Maximo, ServiceNow) and server-side AI refiner config', () => {
  const sampleReport = {
    id: 'rep-123',
    job_id: 'job-1',
    version: 2,
    confirmed_at: '2026-12-25T00:00:00Z',
    confirmed_by: 'Zhang Wei',
    pdf_url: 'https://example.com/v2.pdf',
    pdf_sha256: 'abc123',
    log: {
      job: {
        customer: 'East Mfg',
        site: 'Line 2',
        job_number: 'WO-99',
        equipment: { id: 'PUMP-01' },
      },
      equipment: [
        {
          equipment_id: 'PUMP-01',
          readings: [{ name: '电压', value: 380, unit: 'V', source_ids: ['src-1'] }],
          parts_used: [{ name: 'bearing', model: '6205', qty: 1, source_ids: ['src-2'] }],
        },
      ],
      open_issues: [],
      follow_ups: [{ text: '下周一复检', due: '下周一', source_ids: ['src-3'] }],
      safety: [{ text: '安全隐患', severity: 'high', source_ids: ['src-3'] }],
    },
  };

  const sap = toSapPmNotification(sampleReport);
  assert.equal(sap.System, 'SAP_PM');
  assert.equal(sap.NotificationType, 'M2');
  assert.equal(sap.Priority, '1');
  assert.equal(sap.MeasurementDocuments[0].ReadingValue, 380);
  assert.equal(sap.MaterialMovements[0].PartNumber, '6205');

  const maximo = toMaximoWorkOrder(sampleReport);
  assert.equal(maximo.system, 'IBM_MAXIMO');
  assert.equal(maximo.wonum, 'WO-99');
  assert.equal(maximo.status, 'COMP');
  assert.equal(maximo.matusetrans[0].quantity, 1);

  const snow = toServiceNowIncident(sampleReport);
  assert.equal(snow.system, 'SERVICENOW');
  assert.equal(snow.cmdb_ci, 'PUMP-01');
  assert.equal(snow.urgency, '1');
  assert.ok(snow.work_notes.includes('380 V'));

  assert.equal(formatWebhookPayload('sap_pm', sampleReport).format, 'sap_pm');
  assert.equal(formatWebhookPayload('maximo', sampleReport).format, 'maximo');
  assert.equal(formatWebhookPayload('servicenow', sampleReport).format, 'servicenow');

  // Server-side AI refiner uses Supabase Edge Function + session JWT (no client API key)
  assert.equal(
    resolveAiRefineEndpoint({ supabaseUrl: 'https://demo.supabase.co/' }),
    'https://demo.supabase.co/functions/v1/ai-refine'
  );
  assert.equal(isAIRefinerConfigured({ supabaseUrl: 'https://demo.supabase.co' }), false);
  assert.equal(
    isAIRefinerConfigured({ supabaseUrl: 'https://demo.supabase.co', accessToken: 'jwt' }),
    true
  );
});

test('Connectivity Plan: dual-grain CSV (BOM + CWE-1236), chat/PM adapters, and SSRF guard', () => {
  // 1. CWE-1236 formula injection neutralization vs real negative numbers
  assert.equal(sanitizeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('- check pump'), "'- check pump");
  assert.equal(sanitizeCsvCell('-4.2'), '-4.2');
  assert.equal(sanitizeCsvCell('华东, "制造"'), '"华东, ""制造"""');

  // 2. Dual-grain CSV via workLogToCsv & agentEngine export_csv
  let state = createEmptyState();
  state = executeAgentTool(state, 'create_job', {
    customer: '华东制造',
    site: '二号车间',
    job_number: 'WO-88',
    equipment_id: 'PUMP-01',
  }).state;
  state = executeAgentTool(state, 'add_entry', {
    text: '电压 380 V，换了 bearing 6205 1 个',
    tags: ['读数', '零件'],
  }).state;
  state = executeAgentTool(state, 'add_entry', {
    text: '=SUM(1,2) 安全隐患，下周一复检',
    tags: ['故障'],
  }).state;
  state = executeAgentTool(state, 'generate_work_log', {}).state;

  const entriesCsv = executeAgentTool(state, 'export_csv', { mode: 'entries', lang: 'zh' }).result.csv;
  assert.ok(entriesCsv.startsWith('\uFEFF'));
  assert.ok(entriesCsv.includes('华东制造'));
  assert.ok(entriesCsv.includes("'=SUM(1,2)"));
  // Header + 2 entry rows
  assert.equal(entriesCsv.trim().split('\r\n').length, 3);

  const itemsCsv = executeAgentTool(state, 'export_csv', { mode: 'items', lang: 'en' }).result.csv;
  assert.ok(itemsCsv.startsWith('\uFEFF'));
  assert.ok(itemsCsv.includes('bearing'));
  assert.ok(itemsCsv.includes('380'));

  // 3. All Tier 2 & Tier 3 webhook adapters
  const sampleReport = {
    id: 'rep-900',
    org_id: 'org-1',
    job_id: 'job-9',
    version: 1,
    confirmed_at: '2026-12-25T01:00:00Z',
    confirmed_by: 'Li Ming',
    pdf_url: 'https://example.com/rep.pdf',
    pdf_sha256: 'deadbeef',
    log: state.log,
  };

  const v1 = formatWebhookPayload('sitemark', sampleReport, { event: 'report.confirmed', eventId: 'evt_1' });
  assert.equal(v1.schema_version, '1.0');
  assert.equal(v1.event_id, 'evt_1');
  assert.equal(v1.summary.customer, '华东制造');
  assert.equal(v1.summary.readings_count, 1);

  const teams = toTeamsAdaptiveCard(sampleReport);
  assert.equal(teams.attachments[0].content.version, '1.4');
  assert.equal(toSlackBlockKit(sampleReport).blocks[0].type, 'header');
  assert.equal(toFeishuCard(sampleReport).msg_type, 'interactive');
  assert.equal(toDingTalkMarkdown(sampleReport).msgtype, 'markdown');
  const wecom = toWeComMarkdown(sampleReport);
  assert.equal(wecom.msgtype, 'markdown');
  assert.ok(new TextEncoder().encode(wecom.markdown.content).length <= 4096);
  assert.equal(toProcoreDailyLog(sampleReport).system, 'PROCORE_DAILY_LOG');
  assert.equal(toSmartsheetRow(sampleReport).system, 'SMARTSHEET');

  // 4. SSRF guard
  assert.equal(validateWebhookUrl('https://hooks.slack.com/services/T0/B0/XX').ok, true);
  assert.equal(validateWebhookUrl('http://hooks.slack.com/services/T0/B0/XX').ok, false);
  assert.equal(validateWebhookUrl('https://localhost/hook').ok, false);
  assert.equal(validateWebhookUrl('https://127.0.0.1/hook').ok, false);
  assert.equal(validateWebhookUrl('https://10.0.0.5/hook').ok, false);
  assert.equal(validateWebhookUrl('https://192.168.1.10/hook').ok, false);
  assert.equal(validateWebhookUrl('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateWebhookUrl('https://[::1]/hook').ok, false);

  // Sanity check direct workLogToCsv export
  assert.ok(workLogToCsv({ job: state.jobs[0], records: state.records, log: state.log }).startsWith('\uFEFF'));
});
