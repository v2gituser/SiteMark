/**
 * Enterprise system payload adapters (Phase 3).
 *
 * Converts a confirmed SiteMark report payload into native payloads for:
 *   - SAP Plant Maintenance (SAP PM)
 *   - IBM Maximo (OSLC mxwo)
 *   - ServiceNow (Field Service / Incident)
 *
 * Pure ES module — usable both in Supabase Edge Functions (dispatch-webhook)
 * and in Node.js / browser tooling. Never fabricates unknown values.
 */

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

/**
 * SAP PM Maintenance Notification + Measurement & Material payload.
 */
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

/**
 * IBM Maximo OSLC Work Order (`mxwo`) update payload.
 */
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
      ? [{ urlname: report.pdf_url, description: `SiteMark Report v${report.version || 1}`, sha256: report.pdf_sha256 || null }]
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
      ...(log.open_issues || []).map((x) => ({ logtype: 'ISSUE', description: x.text, severity: x.severity })),
      ...(log.follow_ups || []).map((x) => ({ logtype: 'FOLLOWUP', description: x.text, due: x.due || null })),
      ...(log.safety || []).map((x) => ({ logtype: 'SAFETY', description: x.text, severity: x.severity })),
    ],
  };
}

/**
 * ServiceNow Field Service Management / Incident payload.
 */
export function toServiceNowIncident(report) {
  const log = report?.log || {};
  const job = log.job || {};
  const { readings, parts } = collectEquipmentSummary(log);
  const hasHighSafety = (log.safety || []).some((s) => s.severity === 'high');

  const lines = [
    `SiteMark Confirmed Report v${report.version || 1}`,
    `Confirmed by: ${report.confirmed_by || 'Unknown'} at ${report.confirmed_at || ''}`,
    readings.length
      ? `Readings: ${readings.map((r) => `${r.name}=${r.value}${r.unit ? ' ' + r.unit : ''}`).join('; ')}`
      : null,
    parts.length
      ? `Parts: ${parts.map((p) => `${p.name}${p.model ? ' ' + p.model : ''} x${p.qty ?? '?'}`).join('; ')}`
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

export function formatWebhookPayload(format, report) {
  switch (format) {
    case 'sap_pm':
      return { event: 'report.confirmed', format, payload: toSapPmNotification(report) };
    case 'maximo':
      return { event: 'report.confirmed', format, payload: toMaximoWorkOrder(report) };
    case 'servicenow':
      return { event: 'report.confirmed', format, payload: toServiceNowIncident(report) };
    default:
      return { event: 'report.confirmed', format: 'sitemark', report };
  }
}
