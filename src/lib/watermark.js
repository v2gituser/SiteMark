import { equipmentLabel, timeLabel } from './format.js';
import { createTranslator } from './i18n.js';

const VALID_POSITIONS = new Set(['tl', 'tr', 'bl', 'br']);

export function sanitizeWatermark(raw) {
  const position = VALID_POSITIONS.has(raw?.position) ? raw.position : 'tl';
  const opacityNum = Number(raw?.opacity);
  const opacity = Number.isFinite(opacityNum)
    ? Math.min(1, Math.max(0.2, opacityNum))
    : 0.8;
  return {
    enabled: raw?.enabled !== false,
    hideGPS: Boolean(raw?.hideGPS),
    position,
    opacity,
    customText: typeof raw?.customText === 'string' ? raw.customText : '',
  };
}

export function isPhotoWatermarkEnabled(record, settings) {
  if (typeof record?.watermark_enabled === 'boolean') {
    return record.watermark_enabled;
  }
  return sanitizeWatermark(settings).enabled;
}

export function buildWatermarkText({
  record,
  job,
  settings,
  includeSite = true,
  lang = 'en',
}) {
  const t = createTranslator(lang);
  const wm = sanitizeWatermark(settings);
  const custom = (record?.watermark_text ?? wm.customText ?? '').trim();
  const lat = Number(record?.gps?.lat);
  const lng = Number(record?.gps?.lng);
  const hasValidGps =
    record?.gps != null && Number.isFinite(lat) && Number.isFinite(lng);
  const gpsText =
    !wm.hideGPS && hasValidGps
      ? `${lat.toFixed(5)}, ${lng.toFixed(5)}`
      : t('gpsOff');
  const equip =
    equipmentLabel(record?.equipment) ||
    equipmentLabel(job?.equipment) ||
    t('unknownEquip');

  const parts = [];
  if (custom) parts.push(custom);
  parts.push(timeLabel(record?.time, lang));
  if (!wm.hideGPS) parts.push(gpsText);
  parts.push(equip);

  if (includeSite) {
    const customer = record?.customer || job?.customer || t('unknownCustomer');
    const site = record?.site || job?.site || t('unknownSite');
    parts.push(`${customer} / ${site}`);
  } else if (job?.job_number) {
    parts.push(job.job_number);
  } else if (!custom) {
    parts.push(t('unknownJob'));
  }

  return parts.filter(Boolean).join(' · ');
}

/**
 * Renders a watermarked copy of an image onto a canvas for download/export
 * ONLY. The original stored image is never modified.
 */
export function renderWatermarkedPhotoDataUrl(imageSrc, text, settings) {
  const wm = sanitizeWatermark(settings);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);

      if (text) {
        const fontSize = Math.max(14, Math.round(canvas.width * 0.022));
        ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
        const padX = Math.round(fontSize * 0.7);
        const padY = Math.round(fontSize * 0.45);
        const metrics = ctx.measureText(text);
        const boxW = Math.min(canvas.width - padX * 2, metrics.width + padX * 2);
        const boxH = fontSize + padY * 2;
        const margin = Math.round(fontSize * 0.8);

        const isRight = wm.position === 'tr' || wm.position === 'br';
        const isBottom = wm.position === 'bl' || wm.position === 'br';
        const x = isRight ? canvas.width - boxW - margin : margin;
        const y = isBottom ? canvas.height - boxH - margin : margin;

        ctx.save();
        ctx.globalAlpha = wm.opacity;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fillRect(x, y, boxW, boxH);
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + padX, y + boxH / 2, boxW - padX * 2);
        ctx.restore();
      }

      resolve(canvas.toDataURL('image/jpeg', 0.9));
    };
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = imageSrc;
  });
}
