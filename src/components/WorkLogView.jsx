import { useEffect, useRef, useState } from 'react';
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
  onRecordPdfExport,
}) {
  const t = createTranslator(lang);
  const wmSettings = sanitizeWatermark(watermark);
  const [includePdfWatermark, setIncludePdfWatermark] = useState(wmSettings.enabled);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfNotice, setPdfNotice] = useState('');
  const [pdfError, setPdfError] = useState('');
  const [mediaFilter, setMediaFilter] = useState('all'); // 'all' | 'photo' | 'voice'
  const quickPhotoRef = useRef(null);

  const handleQuickPhotoPicked = (e) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (file && onNewEntry) {
      onNewEntry({ mode: 'photo', photoFile: file });
    }
  };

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
      const filename = `sitemark-worklog-${slug}.pdf`;
      downloadPdf(bytes, filename);
      if (onRecordPdfExport) {
        onRecordPdfExport({
          job: currentJob,
          filename,
          bytes,
          entryCount: records.length,
        });
      }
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
  const filteredRecords =
    mediaFilter === 'photo'
      ? sorted.filter((r) => Boolean(r.image))
      : mediaFilter === 'voice'
        ? sorted.filter((r) => Boolean(r.audio))
        : sorted;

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
  for (const rec of filteredRecords) {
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

      <input
        ref={quickPhotoRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="fn-hidden-file"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleQuickPhotoPicked}
      />

      {sorted.length > 0 && (
        <div className="wl-filter-bar">
          <div className="wl-filter-pills" role="tablist">
            {[
              ['all', t('filterAll')],
              ['photo', t('filterPhoto')],
              ['voice', t('filterVoice')],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`wl-filter-pill${mediaFilter === key ? ' is-active' : ''}`}
                onClick={() => setMediaFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="wl-quick-shoot">
            <button
              type="button"
              className="wl-mini-shoot"
              aria-label={t('homeCapturePhoto')}
              onClick={() => quickPhotoRef.current?.click()}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </button>
            <button
              type="button"
              className="wl-mini-shoot"
              aria-label={t('launcherTileVoice')}
              onClick={() => onNewEntry?.('voice')}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="9" y="2" width="6" height="11" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {sorted.length === 0 ? (
        <div className="empty-state">
          <p>{t('noEntries')}</p>
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="empty-state">
          <p>{t('noFilteredEntries')}</p>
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
        onClick={() => onNewEntry?.()}
      >
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span>{t('addEntryBtn')}</span>
      </button>
    </div>
  );
}
