/**
 * Enterprise, Chat Bot & Construction PM Payload Adapters (Phase 2 & 3 / Connectivity Plan).
 *
 * Pure ES module — shared by Supabase Edge Functions (`dispatch-webhook`, `mcp`),
 * Node.js tests, and browser tooling. Never fabricates unknown values.
 *
 * Supported formats:
 *   - sitemark   (versioned v1 flat-friendly envelope for n8n, Make, Zapier, Power Automate)
 *   - teams      (Microsoft Teams Workflows Adaptive Card v1.4)
 *   - slack      (Slack Block Kit)
 *   - feishu     (Lark / Feishu interactive message card)
 *   - dingtalk   (DingTalk robot markdown)
 *   - wecom      (WeCom group bot markdown, <= 4096 UTF-8 bytes)
 *   - sap_pm     (SAP Plant Maintenance notification + measurements + materials)
 *   - maximo     (IBM Maximo OSLC mxwo)
 *   - servicenow (ServiceNow Field Service / Incident)
 *   - procore    (Procore Daily Log payload)
 *   - smartsheet (Smartsheet Add-Rows payload)
 */

export const SUPPORTED_WEBHOOK_FORMATS = [
  'sitemark',
  'teams',
  'slack',
  'feishu',
  'dingtalk',
  'wecom',
  'sap_pm',
  'maximo',
  'servicenow',
  'procore',
  'smartsheet',
];

export const SUPPORTED_WEBHOOK_EVENTS = [
  'report.confirmed',
  'report.reviewed',
  'issue.flagged',
  'job.created',
];

/**
 * Strict SSRF guard for user-supplied webhook URLs.
 * Allows only public HTTPS endpoints; blocks localhost, loopback, RFC1918
 * private ranges, cloud metadata (169.254.169.254), IPv6 loopback/link-local,
 * and `.local` / `.internal` hostnames.
 */
export function validateWebhookUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (_) {
    return { ok: false, reason: 'Invalid URL format' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Webhook URL must use https://' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, reason: 'Only default HTTPS port 443 is allowed' };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return { ok: false, reason: 'Missing hostname' };

  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host === '0:0:0:0:0:0:0:1' ||
    host === '0:0:0:0:0:0:0:0' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.startsWith('::ffff:') ||
    host.startsWith('0:0:0:0:0:ffff:') ||
    /^fe[89ab][0-9a-f]:/.test(host) ||
    /^f[cd][0-9a-f]{2}:/.test(host) ||
    /^ff[0-9a-f]{2}:/.test(host) ||
    /^64:ff9b(?::1)?:/.test(host) ||
    /^2001:0?:/.test(host) ||
    /^2002:/.test(host)
  ) {
    return { ok: false, reason: 'Private or loopback hostnames are blocked' };
  }

  // Block IPv4 private / loopback / link-local / metadata / CGNAT / multicast / broadcast ranges
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    ) {
      return { ok: false, reason: 'Private, loopback, or link-local IP addresses are blocked' };
    }
  }

  return { ok: true, url: parsed.toString() };
}

function collectEquipmentSummary(log) {
  const equipment = Array.isArray(log?.equipment) ? log.equipment : [];
  const readings = [];
  const parts = [];
  for (const eq of equipment) {
    for (const r of eq.readings || []) {
      readings.push({
        equipment_id: eq.equipment_id || log?.job?.equipment?.id || null,
        name: r.name,
        value: r.value,
        unit: r.unit ?? null,
        source_ids: r.source_ids || [],
      });
    }
    for (const p of eq.parts_used || []) {
      parts.push({
        equipment_id: eq.equipment_id || log?.job?.equipment?.id || null,
        name: p.name,
        model: p.model ?? null,
        qty: p.qty ?? null,
        source_ids: p.source_ids || [],
      });
    }
  }
  return { readings, parts };
}

function buildFlatSummary(report) {
  const log = report?.log || {};
  const job = log.job || {};
  const { readings, parts } = collectEquipmentSummary(log);
  const openIssues = log.open_issues || [];
  const followUps = log.follow_ups || [];
  const safety = log.safety || [];
  const hasHigh = [...openIssues, ...safety].some((x) => x.severity === 'high');

  return {
    report_id: report?.id || null,
    job_id: report?.job_id || job.id || null,
    job_number: job.job_number || null,
    date: job.date || null,
    customer: job.customer || null,
    site: job.site || null,
    equipment_id: job.equipment?.id || null,
    version: report?.version ?? 1,
    confirmed_at: report?.confirmed_at || null,
    confirmed_by: report?.confirmed_by || null,
    review_status: report?.review_status || 'pending',
    readings_count: readings.length,
    parts_count: parts.length,
    open_issues_count: openIssues.length,
    follow_ups_count: followUps.length,
    safety_count: safety.length,
    has_high_severity: hasHigh,
    pdf_url: report?.pdf_url || null,
    pdf_sha256: report?.pdf_sha256 || null,
  };
}

function buildTitleLine(report) {
  const s = buildFlatSummary(report);
  return (
    [s.date, s.customer, s.site, s.equipment_id, s.job_number ? `#${s.job_number}` : '']
      .filter(Boolean)
      .join(' · ') || 'SiteMark Work Log'
  );
}

function truncateUtf8Bytes(str, maxBytes) {
  const enc = new TextEncoder();
  if (enc.encode(str).length <= maxBytes) return str;
  let out = '';
  for (const ch of str) {
    if (enc.encode(out + ch + '\n…').length > maxBytes) break;
    out += ch;
  }
  return `${out}\n…`;
}

// ───────────────────────── Versioned v1 SiteMark Envelope ─────────────────────────
export function buildV1WebhookEnvelope(report, { event = 'report.confirmed', eventId = null, orgId = null } = {}) {
  return {
    schema_version: '1.0',
    event_id: eventId || `evt_${Date.now().toString(36)}`,
    event,
    occurred_at: new Date().toISOString(),
    org_id: orgId || report?.org_id || null,
    summary: buildFlatSummary(report),
    report,
  };
}

// ───────────────────────── Company Chat Bot Adapters (Tier 2.1) ─────────────────────────

/** Microsoft Teams Workflows Adaptive Card v1.4 */
export function toTeamsAdaptiveCard(report, event = 'report.confirmed') {
  const s = buildFlatSummary(report);
  const log = report?.log || {};
  const title = buildTitleLine(report);
  const highlights = [
    ...(log.safety || []).map((x) => `[Safety] ${x.text}`),
    ...(log.open_issues || []).map((x) => `[Issue] ${x.text}`),
    ...(log.follow_ups || []).map((x) => `[Follow-up] ${x.text}`),
  ].slice(0, 6);

  const body = [
    {
      type: 'TextBlock',
      size: 'Medium',
      weight: 'Bolder',
      text: `SiteMark · ${title}`,
      wrap: true,
    },
    {
      type: 'FactSet',
      facts: [
        { title: 'Event', value: event },
        { title: 'Confirmed By', value: s.confirmed_by || '—' },
        { title: 'Readings / Parts', value: `${s.readings_count} / ${s.parts_count}` },
        {
          title: 'Issues / Follow-ups / Safety',
          value: `${s.open_issues_count} / ${s.follow_ups_count} / ${s.safety_count}`,
        },
      ],
    },
  ];

  if (highlights.length) {
    body.push({
      type: 'TextBlock',
      text: highlights.map((h) => `• ${h}`).join('\n'),
      wrap: true,
    });
  }

  const actions = s.pdf_url
    ? [{ type: 'Action.OpenUrl', title: 'Open Confirmed PDF', url: s.pdf_url }]
    : [];

  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body,
          actions,
        },
      },
    ],
  };
}

/** Slack Block Kit */
export function toSlackBlockKit(report, event = 'report.confirmed') {
  const s = buildFlatSummary(report);
  const log = report?.log || {};
  const title = buildTitleLine(report);
  const blocks = [
    {
      type: 'header',
      text: { type: 'plain_text', text: `SiteMark: ${title}`.slice(0, 150) },
    },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: `*Event:*\n${event}` },
        { type: 'mrkdwn', text: `*Confirmed By:*\n${s.confirmed_by || '—'}` },
        { type: 'mrkdwn', text: `*Readings / Parts:*\n${s.readings_count} / ${s.parts_count}` },
        {
          type: 'mrkdwn',
          text: `*Issues / Follow-ups / Safety:*\n${s.open_issues_count} / ${s.follow_ups_count} / ${s.safety_count}`,
        },
      ],
    },
  ];

  const items = [
    ...(log.safety || []).map((x) => `• *[Safety]* ${x.text}`),
    ...(log.open_issues || []).map((x) => `• *[Issue]* ${x.text}`),
    ...(log.follow_ups || []).map((x) => `• *[Follow-up]* ${x.text}`),
  ].slice(0, 6);
  if (items.length) {
    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text: items.join('\n') },
    });
  }

  if (s.pdf_url) {
    blocks.push({
      type: 'actions',
      elements: [
        {
          type: 'button',
          text: { type: 'plain_text', text: 'Open Confirmed PDF' },
          url: s.pdf_url,
        },
      ],
    });
  }

  return { text: `SiteMark: ${title}`, blocks };
}

/** Feishu / Lark (飞书) Interactive Card */
export function toFeishuCard(report, event = 'report.confirmed') {
  const s = buildFlatSummary(report);
  const log = report?.log || {};
  const title = buildTitleLine(report);
  const lines = [
    `**事件**: ${event}`,
    `**确认人**: ${s.confirmed_by || '—'}`,
    `**读数 / 零件**: ${s.readings_count} / ${s.parts_count}`,
    `**遗留问题 / 待办 / 安全**: ${s.open_issues_count} / ${s.follow_ups_count} / ${s.safety_count}`,
  ];
  for (const x of (log.safety || []).slice(0, 3)) lines.push(`• [安全] ${x.text}`);
  for (const x of (log.open_issues || []).slice(0, 3)) lines.push(`• [问题] ${x.text}`);
  for (const x of (log.follow_ups || []).slice(0, 3)) lines.push(`• [待办] ${x.text}`);

  const elements = [{ tag: 'markdown', content: lines.join('\n') }];
  if (s.pdf_url) {
    elements.push({
      tag: 'action',
      actions: [
        {
          tag: 'button',
          text: { tag: 'plain_text', content: '查看确认 PDF' },
          type: 'primary',
          url: s.pdf_url,
        },
      ],
    });
  }

  return {
    msg_type: 'interactive',
    card: {
      header: {
        title: { tag: 'plain_text', content: `SiteMark · ${title}` },
        template: s.has_high_severity ? 'red' : 'blue',
      },
      elements,
    },
  };
}

/** DingTalk (钉钉) Markdown Robot */
export function toDingTalkMarkdown(report, event = 'report.confirmed') {
  const s = buildFlatSummary(report);
  const log = report?.log || {};
  const title = buildTitleLine(report);
  const lines = [
    `### SiteMark · ${title}`,
    `- 事件: ${event}`,
    `- 确认人: ${s.confirmed_by || '—'}`,
    `- 读数 / 零件: ${s.readings_count} / ${s.parts_count}`,
    `- 问题 / 待办 / 安全: ${s.open_issues_count} / ${s.follow_ups_count} / ${s.safety_count}`,
  ];
  for (const x of (log.safety || []).slice(0, 3)) lines.push(`- [安全] ${x.text}`);
  for (const x of (log.open_issues || []).slice(0, 3)) lines.push(`- [问题] ${x.text}`);
  if (s.pdf_url) lines.push(`\n[查看确认 PDF](${s.pdf_url})`);

  return {
    msgtype: 'markdown',
    markdown: {
      title: `SiteMark · ${title}`,
      text: lines.join('\n'),
    },
  };
}

/** WeCom (企业微信) Group Bot Markdown (<= 4096 UTF-8 bytes) */
export function toWeComMarkdown(report, event = 'report.confirmed') {
  const s = buildFlatSummary(report);
  const log = report?.log || {};
  const title = buildTitleLine(report);
  const lines = [
    `### SiteMark · ${title}`,
    `> 事件：<font color="info">${event}</font>`,
    `> 确认人：${s.confirmed_by || '—'}`,
    `> 读数 / 零件：${s.readings_count} / ${s.parts_count}`,
    `> 问题 / 待办 / 安全：${s.open_issues_count} / ${s.follow_ups_count} / ${s.safety_count}`,
  ];
  for (const x of (log.safety || []).slice(0, 3)) {
    lines.push(`- <font color="warning">[安全]</font> ${x.text}`);
  }
  for (const x of (log.open_issues || []).slice(0, 3)) lines.push(`- [问题] ${x.text}`);
  if (s.pdf_url) lines.push(`[查看确认 PDF](${s.pdf_url})`);

  return {
    msgtype: 'markdown',
    markdown: {
      content: truncateUtf8Bytes(lines.join('\n'), 4000),
    },
  };
}

// ───────────────────────── Industrial CMMS / EAM Adapters ─────────────────────────

export function toSapPmNotification(report) {
  const log = report?.log || {};
  const job = log.job || {};
  const { readings, parts } = collectEquipmentSummary(log);
  const hasHighSafety = (log.safety || []).some((s) => s.severity === 'high');
  const hasAnyIssue =
    (log.open_issues || []).length > 0 || (log.safety || []).length > 0;

  return {
    System: 'SAP_PM',
    NotificationType: hasHighSafety ? 'M2' : 'M1',
    ExternalReferenceId: report.id,
    OrderNumber: job.job_number || null,
    Equipment: job.equipment?.id || null,
    FunctionalLocation: job.site || null,
    CustomerName: job.customer || null,
    Priority: hasHighSafety ? '1' : hasAnyIssue ? '2' : '3',
    ReportedBy: report.confirmed_by || null,
    ConfirmedAt: report.confirmed_at || null,
    AttachmentUrl: report.pdf_url || null,
    AttachmentSha256: report.pdf_sha256 || null,
    MeasurementDocuments: readings.map((r) => ({
      Equipment: r.equipment_id,
      Characteristic: r.name,
      ReadingValue: r.value,
      Unit: r.unit,
      SourceIds: r.source_ids,
    })),
    MaterialMovements: parts.map((p) => ({
      Equipment: p.equipment_id,
      MaterialDescription: p.name,
      PartNumber: p.model,
      Quantity: p.qty,
      SourceIds: p.source_ids,
    })),
    OpenIssues: (log.open_issues || []).map((i) => ({
      Text: i.text,
      Severity: i.severity,
      SourceIds: i.source_ids || [],
    })),
    FollowUps: (log.follow_ups || []).map((f) => ({
      Text: f.text,
      Due: f.due || null,
      SourceIds: f.source_ids || [],
    })),
    SafetyFindings: (log.safety || []).map((s) => ({
      Text: s.text,
      Severity: s.severity,
      SourceIds: s.source_ids || [],
    })),
  };
}

export function toMaximoWorkOrder(report) {
  const log = report?.log || {};
  const job = log.job || {};
  const { readings, parts } = collectEquipmentSummary(log);

  return {
    system: 'IBM_MAXIMO',
    wonum: job.job_number || report.job_id,
    assetnum: job.equipment?.id || null,
    location: job.site || null,
    siteid: job.customer || null,
    status: (log.open_issues || []).length ? 'INPRG' : 'COMP',
    actfinish: report.confirmed_at || null,
    reportedby: report.confirmed_by || null,
    externalrefid: report.id,
    doclinks: report.pdf_url
      ? [
          {
            urlname: report.pdf_url,
            description: `SiteMark Report v${report.version || 1}`,
            sha256: report.pdf_sha256 || null,
          },
        ]
      : [],
    matusetrans: parts.map((p) => ({
      description: p.name,
      itemnum: p.model,
      quantity: p.qty,
      source_ids: p.source_ids,
    })),
    measurement: readings.map((r) => ({
      pointnum: r.name,
      measurementvalue: r.value,
      measureunitid: r.unit,
      source_ids: r.source_ids,
    })),
    worklog: [
      ...(log.open_issues || []).map((x) => ({
        logtype: 'ISSUE',
        description: x.text,
        severity: x.severity,
      })),
      ...(log.follow_ups || []).map((x) => ({
        logtype: 'FOLLOWUP',
        description: x.text,
        due: x.due || null,
      })),
      ...(log.safety || []).map((x) => ({
        logtype: 'SAFETY',
        description: x.text,
        severity: x.severity,
      })),
    ],
  };
}

export function toServiceNowIncident(report) {
  const log = report?.log || {};
  const job = log.job || {};
  const { readings, parts } = collectEquipmentSummary(log);
  const hasHighSafety = (log.safety || []).some((s) => s.severity === 'high');

  const lines = [
    `SiteMark Confirmed Report v${report.version || 1}`,
    `Confirmed by: ${report.confirmed_by || 'Unknown'} at ${report.confirmed_at || ''}`,
    readings.length
      ? `Readings: ${readings
          .map((r) => `${r.name}=${r.value}${r.unit ? ' ' + r.unit : ''}`)
          .join('; ')}`
      : null,
    parts.length
      ? `Parts: ${parts
          .map((p) => `${p.name}${p.model ? ' ' + p.model : ''} x${p.qty ?? '?'}`)
          .join('; ')}`
      : null,
    (log.open_issues || []).length
      ? `Open Issues: ${log.open_issues.map((i) => i.text).join('; ')}`
      : null,
    (log.follow_ups || []).length
      ? `Follow-ups: ${log.follow_ups.map((f) => f.text).join('; ')}`
      : null,
    (log.safety || []).length
      ? `Safety: ${log.safety.map((s) => s.text).join('; ')}`
      : null,
    report.pdf_url ? `PDF: ${report.pdf_url}` : null,
  ].filter(Boolean);

  return {
    system: 'SERVICENOW',
    correlation_id: report.id,
    u_work_order: job.job_number || null,
    cmdb_ci: job.equipment?.id || null,
    location: job.site || null,
    company: job.customer || null,
    urgency: hasHighSafety ? '1' : (log.open_issues || []).length ? '2' : '3',
    short_description: [job.customer, job.site, job.equipment?.id, 'Field Service Work Log']
      .filter(Boolean)
      .join(' · '),
    work_notes: lines.join('\n'),
    u_pdf_sha256: report.pdf_sha256 || null,
  };
}

// ───────────────────────── Construction PM & Worksheet Adapters (Tier 3.1) ─────────────────────────

/** Procore Daily Log payload (feeds n8n / Make / Power Automate / middleware) */
export function toProcoreDailyLog(report) {
  const s = buildFlatSummary(report);
  const log = report?.log || {};
  const entries = (log.equipment || []).flatMap((eq) => eq.entries || []);

  return {
    system: 'PROCORE_DAILY_LOG',
    external_id: report.id,
    date: s.date,
    project_reference: s.job_number || s.customer || null,
    location: s.site,
    asset_id: s.equipment_id,
    confirmed_by: s.confirmed_by,
    confirmed_at: s.confirmed_at,
    notes_log: entries.map((e) => ({
      time: e.time,
      comments: e.text,
      source_ids: e.source_ids || [],
    })),
    safety_violation_log: (log.safety || []).map((item) => ({
      subject: item.text,
      severity: item.severity,
      source_ids: item.source_ids || [],
    })),
    punch_items: [
      ...(log.open_issues || []).map((i) => ({
        type: 'open_issue',
        description: i.text,
        severity: i.severity,
        source_ids: i.source_ids || [],
      })),
      ...(log.follow_ups || []).map((f) => ({
        type: 'follow_up',
        description: f.text,
        due_date: f.due || null,
        source_ids: f.source_ids || [],
      })),
    ],
    attachments: s.pdf_url
      ? [{ name: `sitemark-${s.date || 'report'}-v${s.version}.pdf`, url: s.pdf_url, sha256: s.pdf_sha256 }]
      : [],
  };
}

/** Smartsheet Add-Rows payload (column-keyed for iPaaS mapping) */
export function toSmartsheetRow(report) {
  const s = buildFlatSummary(report);
  const log = report?.log || {};
  const { readings, parts } = collectEquipmentSummary(log);

  return {
    system: 'SMARTSHEET',
    toBottom: true,
    cells_by_title: {
      Date: s.date || '',
      'Job Number': s.job_number || '',
      Customer: s.customer || '',
      Site: s.site || '',
      'Equipment ID': s.equipment_id || '',
      'Confirmed By': s.confirmed_by || '',
      Readings: readings
        .map((r) => `${r.name}: ${r.value}${r.unit ? ' ' + r.unit : ''}`)
        .join('; '),
      'Parts Used': parts
        .map((p) => `${p.name}${p.model ? ' ' + p.model : ''}${p.qty != null ? ' x' + p.qty : ''}`)
        .join('; '),
      'Open Issues': (log.open_issues || []).map((x) => x.text).join('; '),
      'Follow-ups': (log.follow_ups || []).map((x) => x.text).join('; '),
      Safety: (log.safety || []).map((x) => x.text).join('; '),
      'PDF URL': s.pdf_url || '',
      'Report ID': s.report_id || '',
    },
  };
}

export function formatWebhookPayload(
  format,
  report,
  { event = 'report.confirmed', eventId = null, orgId = null } = {}
) {
  switch (format) {
    case 'teams':
      return toTeamsAdaptiveCard(report, event);
    case 'slack':
      return toSlackBlockKit(report, event);
    case 'feishu':
      return toFeishuCard(report, event);
    case 'dingtalk':
      return toDingTalkMarkdown(report, event);
    case 'wecom':
      return toWeComMarkdown(report, event);
    case 'sap_pm':
      return { event, format, payload: toSapPmNotification(report) };
    case 'maximo':
      return { event, format, payload: toMaximoWorkOrder(report) };
    case 'servicenow':
      return { event, format, payload: toServiceNowIncident(report) };
    case 'procore':
      return { event, format, payload: toProcoreDailyLog(report) };
    case 'smartsheet':
      return { event, format, payload: toSmartsheetRow(report) };
    default:
      return buildV1WebhookEnvelope(report, { event, eventId, orgId });
  }
}
