import { equipmentLabel, timeLabel } from '../lib/format.js';
import { aiStatusLabel } from '../lib/aiRefiner.js';
import {
  buildWatermarkText,
  isPhotoWatermarkEnabled,
  sanitizeWatermark,
} from '../lib/watermark.js';
import { createTranslator, tagLabel } from '../lib/i18n.js';

export default function WorkLogEntryCard({
  record,
  currentJob = null,
  currentEquipment,
  watermark = null,
  showEquipment = false,
  lang = 'en',
  highlighted = false,
  onEdit,
}) {
  const t = createTranslator(lang);
  const wmSettings = sanitizeWatermark(watermark);
  const showPhotoWatermark = isPhotoWatermarkEnabled(record, wmSettings);
  const equipment =
    equipmentLabel(record.equipment) ||
    record.equipment_id ||
    equipmentLabel(currentEquipment) ||
    t('equipmentUnspecified');

  const status = record.ai_status || 'local';
  const showAiBadge = status !== 'local';

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onEdit(record.id);
    }
  };

  return (
    <article
      id={`rec-${record.id}`}
      role="button"
      tabIndex={0}
      className={`entry-card${highlighted ? ' source-highlight' : ''}`}
      onClick={() => onEdit(record.id)}
      onKeyDown={handleKeyDown}
    >
      <div className="entry-head">
        <div className="entry-meta">
          <time className="entry-time" dateTime={record.time}>
            {timeLabel(record.time, lang)}
          </time>
          {showEquipment && <span className="entry-equip">{equipment}</span>}
        </div>
        <div className="entry-badges">
          {showAiBadge && (
            <span className={`ai-badge ai-${status}`}>{aiStatusLabel(status, lang)}</span>
          )}
          {record.gps && (
            <span className="meta-pill" title={`${record.gps.lat.toFixed(5)}, ${record.gps.lng.toFixed(5)}`}>
              GPS
            </span>
          )}
          <span className="entry-chevron" aria-hidden="true">›</span>
        </div>
      </div>

      {record.tags?.length > 0 && (
        <div className="entry-tags">
          {record.tags.map((tag) => (
            <span key={tag} className="tag tag-compact" data-tag={tag}>
              {tagLabel(tag, lang)}
            </span>
          ))}
        </div>
      )}

      {record.image && (
        <div className="water">
          <img
            className="thumb"
            src={record.image}
            alt={`${equipment} ${t('photoAltField')}`}
          />
          {showPhotoWatermark && (
            <span
              className={`stamp ${wmSettings.position}`}
              style={{ opacity: wmSettings.opacity }}
            >
              {buildWatermarkText({
                record,
                job: currentJob,
                settings: wmSettings,
                includeSite: true,
                lang,
              })}
            </span>
          )}
        </div>
      )}

      {record.text && <p className="entry-text">{record.text}</p>}

      {record.ai_refined_text && (
        <p className="ai-refined-note">
          {t('aiRefinedLabel')}: {record.ai_refined_text}
        </p>
      )}

      {record.audio && (
        <div onClick={(e) => e.stopPropagation()}>
          <audio controls src={record.audio} />
        </div>
      )}
    </article>
  );
}
