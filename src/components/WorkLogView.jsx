import { useEffect } from 'react';
import { equipmentLabel, localDate } from '../lib/format.js';
import { createTranslator } from '../lib/i18n.js';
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
  saveError,
  lang = 'en',
  highlightedRecordId,
  onNewEntry,
  onEditRecord,
  onOpenJobDetails,
}) {
  const t = createTranslator(lang);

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
                currentEquipment={currentJob?.equipment}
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
