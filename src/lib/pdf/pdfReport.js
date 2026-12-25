/**
 * Client-side PDF report generator (Phase 0) using pdf-lib.
 *
 * Produces a real .pdf file offline that can be downloaded, shared, and later
 * uploaded unchanged to the server (same bytes + sha256 = tamper evidence).
 * Watermark is drawn on the PDF only; original photos are never modified.
 *
 * pdf-lib and @pdf-lib/fontkit are dynamically imported so they don't grow
 * the main bundle.
 */
import { createTranslator, tagLabel } from '../i18n.js';
import {
  dateTimeLabel,
  equipmentLabel,
  severityLabel,
  timeLabel,
} from '../format.js';
import {
  buildWatermarkText,
  isPhotoWatermarkEnabled,
  sanitizeWatermark,
} from '../watermark.js';
import { needsCjkFont, loadCjkFontBytes } from './fontLoader.js';

const A4 = [595.28, 841.89];
const MARGIN = 48;

function decodeDataUrlBytes(dataUrl) {
  const [header, b64] = String(dataUrl || '').split(',');
  if (!b64) return null;
  const mime = header.match(/data:([^;]+)/)?.[1]?.toLowerCase() || '';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, mime };
}

/**
 * Strip zero-width / variation selectors and replace glyphs unencodable by the
 * given pdf-lib font (e.g. emoji in technician notes) with '?' so PDF export
 * never throws.
 */
export function sanitizeTextForPdfFont(text, font) {
  const cleaned = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFE0E\uFE0F]/g, '');
  if (!cleaned) return '';
  try {
    font.widthOfTextAtSize(cleaned, 10);
    return cleaned;
  } catch (_) {
    let out = '';
    for (const ch of cleaned) {
      if (ch === '\n') {
        out += ch;
        continue;
      }
      try {
        font.widthOfTextAtSize(ch, 10);
        out += ch;
      } catch (_) {
        out += '?';
      }
    }
    return out;
  }
}

/** Minimal flowing-text + image writer with wrapping and automatic page breaks. */
function createWriter(doc, font, rgb) {
  let page = doc.addPage(A4);
  let y = A4[1] - MARGIN;
  const maxWidth = A4[0] - MARGIN * 2;

  function ensure(height) {
    if (y - height < MARGIN + 16) {
      page = doc.addPage(A4);
      y = A4[1] - MARGIN;
    }
  }

  // Wraps by code point so it works cleanly for both CJK (no spaces) and Latin text.
  function wrap(text, size, indent = 0) {
    const avail = Math.max(40, maxWidth - indent);
    const safeText = sanitizeTextForPdfFont(text, font);
    const lines = [];
    for (const para of safeText.split('\n')) {
      if (!para) {
        lines.push('');
        continue;
      }
      if (font.widthOfTextAtSize(para, size) <= avail) {
        lines.push(para);
        continue;
      }
      let line = '';
      for (const ch of para) {
        if (font.widthOfTextAtSize(line + ch, size) > avail && line) {
          lines.push(line);
          line = ch;
        } else {
          line += ch;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  return {
    get page() {
      return page;
    },
    text(str, { size = 10, color = rgb(0.12, 0.14, 0.18), gap = 4, indent = 0 } = {}) {
      for (const line of wrap(str, size, indent)) {
        ensure(size + gap);
        page.drawText(line, { x: MARGIN + indent, y: y - size, size, font, color });
        y -= size + gap;
      }
    },
    heading(str, size = 13) {
      y -= 6;
      ensure(size + 10);
      this.text(str, { size, color: rgb(0.06, 0.22, 0.42), gap: 6 });
    },
    subheading(str, size = 11) {
      y -= 3;
      ensure(size + 8);
      this.text(str, { size, color: rgb(0.18, 0.24, 0.32), gap: 4 });
    },
    divider() {
      ensure(10);
      page.drawLine({
        start: { x: MARGIN, y: y - 4 },
        end: { x: A4[0] - MARGIN, y: y - 4 },
        thickness: 0.6,
        color: rgb(0.82, 0.85, 0.9),
      });
      y -= 10;
    },
    spacer(h = 8) {
      y -= h;
    },
    async image(dataUrl, { maxH = 190, caption = '' } = {}) {
      const decoded = decodeDataUrlBytes(dataUrl);
      if (!decoded) return;
      let embedded;
      try {
        if (decoded.mime.includes('png')) {
          embedded = await doc.embedPng(decoded.bytes);
        } else {
          embedded = await doc.embedJpg(decoded.bytes);
        }
      } catch (_) {
        return;
      }
      const scale = Math.min(maxWidth / embedded.width, maxH / embedded.height, 1);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      ensure(drawH + (caption ? 18 : 10));
      page.drawImage(embedded, {
        x: MARGIN,
        y: y - drawH,
        width: drawW,
        height: drawH,
      });
      if (caption) {
        page.drawRectangle({
          x: MARGIN,
          y: y - drawH,
          width: drawW,
          height: 14,
          color: rgb(0, 0, 0),
          opacity: 0.55,
        });
        page.drawText(caption.slice(0, 80), {
          x: MARGIN + 4,
          y: y - drawH + 3,
          size: 7.5,
          font,
          color: rgb(1, 1, 1),
        });
      }
      y -= drawH + 8;
    },
  };
}

/**
 * @param {{ job: object, records: object[], log: object|null, lang?: 'en'|'zh',
 *           watermark?: object | null }} input
 * @returns {Promise<Uint8Array>} PDF bytes
 */
export async function buildWorkLogPdf({
  job,
  records = [],
  log = null,
  lang = 'en',
  watermark = null,
  includeWatermark = null,
}) {
  const t = createTranslator(lang);
  const { PDFDocument, StandardFonts, rgb, degrees } = await import('pdf-lib');

  const doc = await PDFDocument.create();
  const effectiveJob = log?.job || job || {};
  const wmSettings = sanitizeWatermark(watermark);
  const applyWatermark =
    typeof includeWatermark === 'boolean' ? includeWatermark : wmSettings.enabled;
  const equipTitle = equipmentLabel(effectiveJob.equipment);

  const titleParts = [
    log ? t('reportTitle') : t('tabWorkLog'),
    effectiveJob.date,
    effectiveJob.customer,
    effectiveJob.site,
    equipTitle,
    effectiveJob.job_number ? `${t('reportJobNoPrefix')} ${effectiveJob.job_number}` : '',
  ].filter((v) => String(v ?? '').trim());
  const titleText = titleParts.join(' · ') || 'SiteMark Work Log';

  doc.setTitle(titleText);
  doc.setCreator('SiteMark');

  // Detect if CJK font is needed across UI labels + user data
  const sampleText = JSON.stringify({
    lang,
    titleText,
    records: records.map((r) => [r.text, r.ai_refined_text, r.tags]),
    log,
    watermark,
  });

  let font;
  if (lang === 'zh' || needsCjkFont(sampleText)) {
    const fontkit = (await import('@pdf-lib/fontkit')).default;
    doc.registerFontkit(fontkit);
    // subset: false avoids @pdf-lib/fontkit's 32-bit loca subsetting bug on large CJK TTFs
    font = await doc.embedFont(await loadCjkFontBytes(), { subset: false });
  } else {
    font = await doc.embedFont(StandardFonts.Helvetica);
  }

  const w = createWriter(doc, font, rgb);

  // --- Header ---
  w.heading(titleText, 16);
  if (log?.confirmed_at) {
    w.text(
      `${t('footerConfirmed', { time: dateTimeLabel(log.confirmed_at, lang) })}${
        log.confirmed_by ? ` · ${log.confirmed_by}` : ''
      }`,
      { size: 9.5, color: rgb(0.08, 0.45, 0.22) }
    );
  } else {
    w.text(t('footerDraftNote'), { size: 9.5, color: rgb(0.6, 0.35, 0.05) });
  }
  w.divider();

  // --- Needs Confirmation (drafts only) ---
  if (log?.needs_confirmation?.length) {
    w.heading(t('needsConfirmationTitle', { count: log.needs_confirmation.length }));
    for (const item of log.needs_confirmation) {
      const reason = item.reason_key ? t(item.reason_key) : item.reason;
      w.text(`• ${item.text} — ${reason}`, {
        size: 10,
        indent: 8,
        color: rgb(0.65, 0.25, 0.05),
      });
    }
    w.spacer();
  }

  // --- Key Items (Open Issues / Follow-ups / Safety) ---
  if (log) {
    const groups = [
      ['open_issues', t('openIssuesTitle')],
      ['follow_ups', t('followUpsTitle')],
      ['safety', t('safetyTitle')],
    ];
    w.heading(t('keyItemsTitle'));
    for (const [key, label] of groups) {
      const items = log[key] || [];
      w.subheading(`${label} (${items.length})`);
      if (items.length === 0) {
        w.text(`• ${t('notDetected')}`, {
          size: 9.5,
          indent: 8,
          color: rgb(0.45, 0.48, 0.52),
        });
      } else {
        for (const item of items) {
          const due = item.due ? ` · ${item.due}` : '';
          w.text(`• ${item.text}${due} [${severityLabel(item.severity, lang)}]`, {
            size: 10,
            indent: 8,
          });
        }
      }
    }
    w.spacer();

    // --- Per-Equipment Readings, Parts, and Photos ---
    for (const eq of log.equipment || []) {
      const eqLabel =
        [eq.equipment_id, eq.equipment_name]
          .filter((v, i, a) => v && a.indexOf(v) === i)
          .join(' / ') ||
        equipTitle ||
        t('equipmentUnspecified');

      w.heading(eqLabel);

      if (eq.readings?.length) {
        w.subheading(t('mdReadingsTitle'));
        for (const r of eq.readings) {
          const unit =
            r.unit || (r.confirmed_unknown ? t('unitUnknownAck') : t('unitPending'));
          w.text(`• ${r.name}: ${r.value} ${unit}`, { size: 10, indent: 8 });
        }
      }

      if (eq.parts_used?.length) {
        w.subheading(t('mdPartsTitle'));
        for (const p of eq.parts_used) {
          const model = p.model ? ` · ${t('modelPrefix')} ${p.model}` : '';
          const qty =
            p.qty ?? (p.confirmed_unknown ? t('qtyUnknownAck') : t('qtyUnknown'));
          w.text(`• ${p.name}${model} · ${t('qtyLabel')} ${qty}`, {
            size: 10,
            indent: 8,
          });
        }
      }

      const eqPhotos = records.filter(
        (r) => r.image && (r.equipment_id || '') === (eq.equipment_id || '')
      );
      for (const photoRec of eqPhotos) {
        const caption =
          applyWatermark && isPhotoWatermarkEnabled(photoRec, wmSettings)
            ? buildWatermarkText({
                record: photoRec,
                job: effectiveJob,
                settings: wmSettings,
                includeSite: true,
                lang,
              })
            : '';
        await w.image(photoRec.image, { caption });
      }
      w.spacer(4);
    }
  }

  // --- Raw Work Log Entries (AI never overwrites raw text) ---
  w.divider();
  w.heading(t('mdLogEntriesTitle'));
  const sorted = records.slice().sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  if (sorted.length === 0) {
    w.text(t('mdNoEntries'), { size: 10, color: rgb(0.45, 0.48, 0.52) });
  } else {
    for (const r of sorted) {
      const tagStr = r.tags?.length
        ? ` [${r.tags.map((tg) => tagLabel(tg, lang)).join(', ')}]`
        : '';
      const body =
        (r.text || '').trim() ||
        (r.image ? t('mdPhotoPlaceholder') : r.audio ? t('mdAudioPlaceholder') : '');
      w.text(`${timeLabel(r.time, lang)}${tagStr}  ${body}`, { size: 10 });
      if (r.ai_refined_text) {
        w.text(`${t('aiRefinedLabel')}: ${r.ai_refined_text}`, {
          size: 9,
          indent: 14,
          color: rgb(0.25, 0.35, 0.5),
        });
      }
      if (!log && r.image) {
        const caption =
          applyWatermark && isPhotoWatermarkEnabled(r, wmSettings)
            ? buildWatermarkText({
                record: r,
                job: effectiveJob,
                settings: wmSettings,
                includeSite: true,
                lang,
              })
            : '';
        await w.image(r.image, { caption });
      }
    }
  }

  // --- Footer Note ---
  w.spacer();
  w.divider();
  w.text(log?.confirmed_at ? t('footerConfirmedNote') : t('mdGeneratedOffline'), {
    size: 8.5,
    color: rgb(0.45, 0.48, 0.52),
  });

  // --- Page Watermark Overlay (only when user enables watermark for PDF) + Page Numbers ---
  const customPageWm =
    (typeof watermark?.text === 'string' && watermark.text.trim()) ||
    (typeof wmSettings.customText === 'string' && wmSettings.customText.trim()) ||
    '';
  const pageWatermarkText = !applyWatermark
    ? ''
    : customPageWm || (!log?.confirmed_at ? (lang === 'zh' ? '草稿' : 'DRAFT') : '');

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    if (pageWatermarkText) {
      p.drawText(pageWatermarkText, {
        x: 160,
        y: 340,
        size: 48,
        font,
        rotate: degrees(35),
        opacity: typeof watermark?.opacity === 'number' ? Math.min(watermark.opacity, 0.2) : 0.1,
        color: rgb(0.5, 0.5, 0.5),
      });
    }
    p.drawText(`${i + 1} / ${pages.length}`, {
      x: A4[0] - MARGIN - 30,
      y: MARGIN / 2,
      size: 8.5,
      font,
      color: rgb(0.45, 0.48, 0.52),
    });
  });

  return doc.save();
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function downloadPdf(bytes, filename = 'work-log.pdf') {
  if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
    const { saveNativeFile } = await import('../native/platform.js');
    return saveNativeFile({ filename, bytes, title: filename });
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Native share sheet with the file attached (mobile), falls back to download. */
export async function sharePdf(bytes, filename = 'work-log.pdf') {
  if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
    const { shareNativeFile } = await import('../native/platform.js');
    return shareNativeFile({ filename, bytes, title: filename });
  }
  const file = new File([bytes], filename, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] });
  } else {
    await downloadPdf(bytes, filename);
  }
}
