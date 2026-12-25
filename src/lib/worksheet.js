/**
 * Dual-grain offline Worksheet (.csv) exporter for Excel, Google Sheets,
 * Smartsheet, and Airtable (Tier 1.1).
 *
 * - Prepends UTF-8 BOM (\uFEFF) so Chinese characters open cleanly in Excel.
 * - Strict RFC 4180 escaping.
 * - CWE-1236 CSV Formula Injection neutralization (prefixes dangerous leading
 *   =, @, \t, \r, or non-numeric +/- with a single quote while preserving real
 *   numbers like -4.2).
 * - Two clean grains:
 *   1. `entries`: 1 row per Work Log entry (readings & parts matched strictly
 *      by source_ids to that entry — zero double counting).
 *   2. `items`: 1 row per extracted reading / part / open issue / follow-up /
 *      safety item for punch lists & material takeoffs.
 */

import { generateWorkLog } from './extraction.js';
import { equipmentLabel, localDate, severityLabel, timeLabel } from './format.js';
import { createTranslator, tagLabel } from './i18n.js';

const NUMERIC_RE = /^[+-]?\d+(?:\.\d+)?$/;

export function sanitizeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  const trimmed = str.trimStart();
  if (trimmed.length > 0) {
    const first = trimmed[0];
    const isFormulaPrefix =
      first === '=' ||
      first === '@' ||
      first === '\t' ||
      first === '\r' ||
      ((first === '+' || first === '-') && !NUMERIC_RE.test(trimmed.trim()));
    if (isFormulaPrefix) {
      str = `'${str}`;
    }
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsvLine(cells) {
  return cells.map(sanitizeCsvCell).join(',');
}

function brandModelLabel(equipment) {
  return [equipment?.brand, equipment?.model].filter(Boolean).join(' ').trim();
}

export function workLogToCsv({
  job = null,
  records = [],
  log = null,
  mode = 'entries',
  lang = 'en',
}) {
  const t = createTranslator(lang);
  const effectiveJob = log?.job || job || {};
  const effectiveLog = log || generateWorkLog(records);
  const lines = [];

  if (mode === 'items') {
    lines.push(
      toCsvLine([
        t('csvColDate'),
        t('csvColJobNumber'),
        t('csvColCustomer'),
        t('csvColSite'),
        t('csvColEquipmentId'),
        t('csvColCategory'),
        t('csvColItem'),
        t('csvColValueQty'),
        t('csvColUnitModel'),
        t('csvColSeverity'),
        t('csvColDue'),
        t('csvColStatus'),
        t('csvColConfirmedBy'),
        t('csvColSourceId'),
      ])
    );

    const jobDate = effectiveJob.date || localDate();
    const confirmedBy = effectiveLog.confirmed_by || '';

    for (const eq of effectiveLog.equipment || []) {
      const eqId = eq.equipment_id || effectiveJob.equipment?.id || '';
      for (const r of eq.readings || []) {
        lines.push(
          toCsvLine([
            jobDate,
            effectiveJob.job_number || '',
            effectiveJob.customer || '',
            effectiveJob.site || '',
            eqId,
            t('readingLabel'),
            r.name,
            r.value,
            r.unit ?? '',
            '',
            '',
            r.unit ? 'ok' : r.confirmed_unknown ? t('unitUnknownAck') : t('unitPending'),
            confirmedBy,
            (r.source_ids || []).join(';'),
          ])
        );
      }
      for (const p of eq.parts_used || []) {
        lines.push(
          toCsvLine([
            jobDate,
            effectiveJob.job_number || '',
            effectiveJob.customer || '',
            effectiveJob.site || '',
            eqId,
            t('partLabel'),
            p.name,
            p.qty ?? '',
            p.model ?? '',
            '',
            '',
            p.qty !== null && p.qty !== undefined
              ? 'ok'
              : p.confirmed_unknown
                ? t('qtyUnknownAck')
                : t('qtyUnknown'),
            confirmedBy,
            (p.source_ids || []).join(';'),
          ])
        );
      }
    }

    const groups = [
      ['open_issues', t('openIssuesTitle')],
      ['follow_ups', t('followUpsTitle')],
      ['safety', t('safetyTitle')],
    ];
    for (const [key, label] of groups) {
      for (const item of effectiveLog[key] || []) {
        lines.push(
          toCsvLine([
            jobDate,
            effectiveJob.job_number || '',
            effectiveJob.customer || '',
            effectiveJob.site || '',
            effectiveJob.equipment?.id || '',
            label,
            item.text,
            '',
            '',
            severityLabel(item.severity, lang),
            item.due || '',
            effectiveLog.confirmed_at ? t('csvStatusConfirmed') : t('csvStatusDraft'),
            confirmedBy,
            (item.source_ids || []).join(';'),
          ])
        );
      }
    }

    return `\uFEFF${lines.join('\r\n')}\r\n`;
  }

  // Default grain: `entries` (1 row per Work Log entry)
  lines.push(
    toCsvLine([
      t('csvColDate'),
      t('csvColTime'),
      t('csvColJobNumber'),
      t('csvColCustomer'),
      t('csvColSite'),
      t('csvColEquipmentId'),
      t('csvColBrandModel'),
      t('csvColTags'),
      t('csvColRawNote'),
      t('csvColAiNote'),
      t('csvColEntryReadings'),
      t('csvColEntryParts'),
      t('csvColGps'),
      t('csvColSourceId'),
    ])
  );

  // Index extracted readings and parts strictly by source_id to prevent double counting
  const readingsBySource = new Map();
  const partsBySource = new Map();
  for (const eq of effectiveLog.equipment || []) {
    for (const r of eq.readings || []) {
      const sid = r.source_ids?.[0];
      if (!sid) continue;
      const list = readingsBySource.get(sid) || [];
      list.push(`${r.name}: ${r.value}${r.unit ? ' ' + r.unit : ''}`);
      readingsBySource.set(sid, list);
    }
    for (const p of eq.parts_used || []) {
      const sid = p.source_ids?.[0];
      if (!sid) continue;
      const list = partsBySource.get(sid) || [];
      const model = p.model ? ` ${p.model}` : '';
      const qty = p.qty !== null && p.qty !== undefined ? ` x${p.qty}` : '';
      list.push(`${p.name}${model}${qty}`);
      partsBySource.set(sid, list);
    }
  }

  const sorted = records.slice().sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  for (const rec of sorted) {
    const sid = rec.source_id || rec.id || '';
    const eqId =
      rec.equipment_id ||
      equipmentLabel(rec.equipment) ||
      effectiveJob.equipment?.id ||
      '';
    const bm = brandModelLabel(rec.equipment) || brandModelLabel(effectiveJob.equipment);
    const tags = (rec.tags || []).map((tg) => tagLabel(tg, lang)).join('; ');
    const lat = Number(rec.gps?.lat);
    const lng = Number(rec.gps?.lng);
    const gps =
      rec.gps != null && Number.isFinite(lat) && Number.isFinite(lng)
        ? `${lat.toFixed(5)}, ${lng.toFixed(5)}`
        : '';
    const entryReadings = (readingsBySource.get(sid) || []).join('; ');
    const entryParts = (partsBySource.get(sid) || []).join('; ');

    lines.push(
      toCsvLine([
        rec.time ? localDate(rec.time) : effectiveJob.date || '',
        rec.time ? timeLabel(rec.time, lang) : '',
        effectiveJob.job_number || '',
        rec.customer || effectiveJob.customer || '',
        rec.site || effectiveJob.site || '',
        eqId,
        bm,
        tags,
        rec.text || '',
        rec.ai_refined_text || '',
        entryReadings,
        entryParts,
        gps,
        sid,
      ])
    );
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function downloadCsv(csv, filename = 'sitemark-worklog.csv') {
  if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
    return import('./native/platform.js').then(({ saveNativeFile }) =>
      saveNativeFile({ filename, text: csv, title: filename })
    );
  }
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareCsvFile(csv, filename = 'sitemark-worklog.csv', title = 'SiteMark CSV') {
  if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
    const { shareNativeFile } = await import('./native/platform.js');
    return shareNativeFile({ filename, text: csv, title });
  }
  const file = new File([csv], filename, { type: 'text/csv;charset=utf-8' });
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({ title, files: [file] });
      return { method: 'native-file' };
    } catch (err) {
      if (err?.name === 'AbortError') return { method: 'cancelled' };
    }
  }
  await downloadCsv(csv, filename);
  return { method: 'downloaded' };
}
