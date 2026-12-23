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
  };
}

export function buildWatermarkText({
  record,
  job,
  settings,
  includeSite = true,
  lang = 'en',
}) {
  const t = createTranslator(lang);
  const hideGPS = Boolean(settings?.hideGPS);
  const gpsText =
    !hideGPS && record?.gps
      ? `${record.gps.lat.toFixed(5)}, ${record.gps.lng.toFixed(5)}`
      : t('gpsOff');
  const equip =
    equipmentLabel(record?.equipment) ||
    equipmentLabel(job?.equipment) ||
    t('unknownEquip');

  if (includeSite) {
    const customer = record?.customer || job?.customer || t('unknownCustomer');
    const site = record?.site || job?.site || t('unknownSite');
    return `${timeLabel(record?.time, lang)} · ${gpsText} · ${equip} · ${customer} / ${site}`;
  }
  return `${timeLabel(record?.time, lang)} · ${gpsText} · ${equip} · ${
    job?.job_number || t('unknownJob')
  }`;
}
