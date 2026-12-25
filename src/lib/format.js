import { createTranslator } from './i18n.js';

export function makeId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

export function timeLabel(value, lang = 'en') {
  const t = createTranslator(lang);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return t('unknownTime');
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function localDate(value = new Date()) {
  const d = new Date(value);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

export function dateTimeLabel(value, lang = 'en') {
  return `${localDate(value)} ${timeLabel(value, lang)}`;
}

export function equipmentLabel(equipment) {
  return [equipment?.id, equipment?.name]
    .filter((v, i, a) => v && a.indexOf(v) === i)
    .join(' / ');
}

export function severityLabel(value, lang = 'en') {
  const t = createTranslator(lang);
  return (
    {
      high: t('severityHigh'),
      med: t('severityMed'),
      medium: t('severityMed'),
      low: t('severityLow'),
    }[value] || t('severityMed')
  );
}
