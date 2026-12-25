import { dateTimeLabel, equipmentLabel, timeLabel } from '../lib/format.js';
import { createTranslator, tagLabel } from '../lib/i18n.js';

export default function RecycleBinView({
  trash = [],
  lang = 'en',
  onRestore,
  onDeleteForever,
  onEmptyBin,
  onRequestConfirm,
}) {
  const t = createTranslator(lang);
  const sorted = trash
    .slice()
    .sort((a, b) => (b.deleted_at || '').localeCompare(a.deleted_at || ''));

  return (
    <section className="card">
      <div className="entry-head" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>
          {t('recycleBinTitle')} ({sorted.length})
        </h2>
        {sorted.length > 0 && (
          <button
            type="button"
            className="danger"
            style={{ minHeight: 40, padding: '6px 14px', fontSize: 13 }}
            onClick={() => {
              onRequestConfirm({
                title: t('emptyBinBtn'),
                message: t('confirmEmptyBin', { count: sorted.length }),
                confirmLabel: t('emptyBinBtn'),
                danger: true,
                onConfirm: onEmptyBin,
              });
            }}
          >
            {t('emptyBinBtn')}
          </button>
        )}
      </div>

      {sorted.length === 0 ? (
        <div className="empty-state">
          <p>{t('recycleBinEmpty')}</p>
        </div>
      ) : (
        sorted.map((rec) => {
          const equip = equipmentLabel(rec.equipment) || rec.equipment_id || '';
          const meta = [rec.customer, rec.site, equip].filter(Boolean).join(' · ');
          return (
            <article key={rec.id} className="record">
              <div className="entry-head">
                <strong>
                  <time dateTime={rec.time}>{timeLabel(rec.time, lang)}</time>
                  {meta ? ` · ${meta}` : ''}
                </strong>
              </div>
              {rec.deleted_at && (
                <p className="muted-line" style={{ margin: '4px 0' }}>
                  {t('deletedAtLabel', { time: dateTimeLabel(rec.deleted_at, lang) })}
                </p>
              )}
              {rec.tags?.length > 0 && (
                <div className="entry-tags">
                  {rec.tags.map((tag) => (
                    <span key={tag} className="tag tag-compact" data-tag={tag}>
                      {tagLabel(tag, lang)}
                    </span>
                  ))}
                </div>
              )}
              {rec.image && (
                <img
                  className="thumb"
                  src={rec.image}
                  alt={t('photoAltField')}
                />
              )}
              {rec.text && <p className="entry-text">{rec.text}</p>}
              {rec.audio && <audio controls src={rec.audio} />}

              <div className="row" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => onRestore(rec.id)}
                >
                  {t('restoreEntryBtn')}
                </button>
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    onRequestConfirm({
                      title: t('deleteForeverBtn'),
                      message: t('confirmDeleteForever'),
                      confirmLabel: t('deleteForeverBtn'),
                      danger: true,
                      onConfirm: () => onDeleteForever(rec.id),
                    });
                  }}
                >
                  {t('deleteForeverBtn')}
                </button>
              </div>
            </article>
          );
        })
      )}
    </section>
  );
}
