import { useEffect, useState } from 'react';
import { equipmentLabel, localDate } from '../lib/format.js';
import { createTranslator } from '../lib/i18n.js';
import { buildWorkLogPdf, downloadPdf } from '../lib/pdf/pdfReport.js';
import { shareViaNativeSheet } from '../lib/share.js';
import { sanitizeWatermark } from '../lib/watermark.js';
import WorkLogEntryCard from './RecordCard.jsx';

function formatDayHeading(dateStr, lang, t) {
  const today = localDate(new Date());
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const yesterday = localDate(y);
  if (dateStr === today) return `${t('todayLabel')} · ${dateStr}`;
  if (dateStr === yesterday) return `${t('yesterdayLabel')} · ${dateStr}`;
  return dateStr;
}

export default function WorkLogView({
  currentJob,
  records,
  log = null,
  watermark = null,
  saveError,
  lang = 'en',
  highlightedRecordId,
  onNewEntry,
  onEditRecord,
  onOpenJobDetails,
}) {
  const t = createTranslator(lang);
  const wmSettings = sanitizeWatermark(watermark);
  const [includePdfWatermark, setIncludePdfWatermark] = useState(wmSettings.enabled);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfNotice, setPdfNotice] = useState('');
  const [pdfError, setPdfError] = useState('');

  useEffect(() => {
    setIncludePdfWatermark(wmSettings.enabled);
  }, [wmSettings.enabled]);

  const handleQuickShareWorkLog = async () => {
    if (!records.length) return;
    setPdfNotice('');
    setPdfError('');
    const res = await shareViaNativeSheet({
      job: currentJob,
      records,
      log: log?.job_id === currentJob?.id ? log : null,
      lang,
      target: 'notion',
    });
    if (res.method === 'native') setPdfNotice(t('sharedNativeMsg'));
    else if (res.method === 'copied') setPdfNotice(t('sharedCopiedFallbackMsg'));
  };

  const handleExportWorkLogPdf = async () => {
    if (!records.length || pdfBusy) return;
    setPdfBusy(true);
    setPdfNotice('');
    setPdfError('');
    try {
      const bytes = await buildWorkLogPdf({
        job: currentJob,
        records,
        log: log?.job_id === currentJob?.id ? log : null,
        lang,
        watermark: wmSettings,
        includeWatermark: includePdfWatermark,
      });
      const slug = (currentJob?.date || 'work-log').replace(/[^\w-]+/g, '-');
      downloadPdf(bytes, `sitemark-worklog-${slug}.pdf`);
      setPdfNotice(t('pdfGeneratedMsg'));
    } catch (err) {
      setPdfError(`${t('pdfErrorMsg')}: ${err.message}`);
    } finally {
      setPdfBusy(false);
    }
  };

  useEffect(() => {
    if (!highlightedRecordId) return;
    const el = document.getElementById(`rec-${highlightedRecordId}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlightedRecordId]);

  const sorted = records.slice().sort((a, b) => b.time.localeCompare(a.time));

  const equipLabel = equipmentLabel(currentJob?.equipment);
  const jobTitle = currentJob
    ? [currentJob.customer, currentJob.site, equipLabel]
        .filter(Boolean)
        .join(' · ') || currentJob.date
    : t('unassigned');

  // Show equipment per entry only when multiple distinct assets exist in this job
  const distinctAssets = new Set(
    sorted
      .map((r) => equipmentLabel(r.equipment) || r.equipment_id || '')
      .filter(Boolean)
  );
  const showEquipmentPerEntry = distinctAssets.size > 1;

  // Group entries by local date (newest day first)
  const grouped = [];
  const byDay = new Map();
  for (const rec of sorted) {
    const day = localDate(rec.time);
    if (!byDay.has(day)) {
      const bucket = { day, items: [] };
      byDay.set(day, bucket);
      grouped.push(bucket);
    }
    byDay.get(day).items.push(rec);
  }

  return (
    <div className="worklog-shell">
      <button
        type="button"
        className="job-banner-card"
        onClick={onOpenJobDetails}
      >
        <div className="job-banner-text">
          <span className="job-banner-kicker">{t('jobDetailsTitle')}</span>
          <strong className="job-banner-title">{jobTitle}</strong>
          {currentJob?.job_number && (
            <span className="job-banner-sub">
              {t('reportJobNoPrefix')} {currentJob.job_number}
            </span>
          )}
        </div>
        <span className="job-banner-chevron" aria-hidden="true">›</span>
      </button>

      {saveError && (
        <div className="error" role="alert">
          {saveError}
        </div>
      )}

      {sorted.length > 0 && (
        <section className="worklog-toolbar" aria-label={t('tabWorkLog')}>
          <div className="worklog-toolbar-actions">
            <button
              type="button"
              className="tonal-action-btn"
              onClick={handleQuickShareWorkLog}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="18" cy="5" r="3" />
                <circle cx="6" cy="12" r="3" />
                <circle cx="18" cy="19" r="3" />
                <path d="M8.6 13.5 15.4 17.5M15.4 6.5 8.6 10.5" />
              </svg>
              <span>{t('shareWorkLogBtn')}</span>
            </button>
            <button
              type="button"
              className="tonal-action-btn"
              disabled={pdfBusy}
              onClick={handleExportWorkLogPdf}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6M12 18v-6M9 15l3 3 3-3" />
              </svg>
              <span>{pdfBusy ? t('generatingPdf') : t('exportWorkLogPdfBtn')}</span>
            </button>
          </div>
          <label className="m3-switch-row">
            <span className="m3-switch-copy">
              <span className="m3-switch-title">{t('pdfIncludeWatermark')}</span>
            </span>
            <span className="m3-switch">
              <input
                type="checkbox"
                checked={includePdfWatermark}
                onChange={(e) => setIncludePdfWatermark(e.target.checked)}
              />
              <span className="m3-switch-track" aria-hidden="true" />
            </span>
          </label>
        </section>
      )}

      {pdfNotice && (
        <div className="confirmed" role="status" style={{ marginBottom: 10 }}>
          {pdfNotice}
        </div>
      )}

      {pdfError && (
        <div className="error" role="alert" style={{ marginBottom: 10 }}>
          {pdfError}
        </div>
      )}

      {sorted.length === 0 ? (
        <div className="empty-state">
          <p>{t('noEntries')}</p>
        </div>
      ) : (
        grouped.map(({ day, items }) => (
          <section key={day} className="day-group">
            <h3 className="day-heading">{formatDayHeading(day, lang, t)}</h3>
            {items.map((record) => (
              <WorkLogEntryCard
                key={record.id}
                record={record}
                currentJob={currentJob}
                currentEquipment={currentJob?.equipment}
                watermark={watermark}
                showEquipment={showEquipmentPerEntry}
                lang={lang}
                highlighted={highlightedRecordId === record.id}
                onEdit={onEditRecord}
              />
            ))}
          </section>
        ))
      )}

      <button
        type="button"
        className="fab-extended"
        onClick={onNewEntry}
      >
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span>{t('addEntryBtn')}</span>
      </button>
    </div>
  );
}
