import { useEffect, useMemo, useRef, useState } from 'react';
import { dateTimeLabel, equipmentLabel, timeLabel } from '../lib/format.js';
import { createTranslator, TAG_KEYS, tagLabel } from '../lib/i18n.js';
import { isNativePlatform, saveNativeFile } from '../lib/native/platform.js';
import {
  buildWatermarkText,
  isPhotoWatermarkEnabled,
  renderWatermarkedPhotoDataUrl,
  sanitizeWatermark,
} from '../lib/watermark.js';

function formatJobLabel(job) {
  if (!job) return '';
  return (
    [job.customer, job.site, equipmentLabel(job.equipment)]
      .filter(Boolean)
      .join(' · ') || job.date
  );
}

export default function GalleryView({
  jobs = [],
  records = [],
  currentJob = null,
  watermark = null,
  lang = 'en',
  onSnapPhoto,
  onImportPhotos,
  onEditRecord,
  onRegisterBackHandler,
}) {
  const t = createTranslator(lang);
  const wmSettings = sanitizeWatermark(watermark);

  const [scope, setScope] = useState(currentJob ? 'current' : 'all'); // 'current' | 'all'
  const [tagFilter, setTagFilter] = useState('all');
  const [activePhotoId, setActivePhotoId] = useState(null);
  const [importing, setImporting] = useState(false);

  const snapInputRef = useRef(null);
  const importInputRef = useRef(null);
  const dialogRef = useRef(null);

  const jobMap = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs]);

  const allPhotos = useMemo(
    () =>
      records
        .filter((r) => Boolean(r.image))
        .slice()
        .sort((a, b) => String(b.time || '').localeCompare(String(a.time || ''))),
    [records]
  );

  const scopedPhotos = useMemo(() => {
    if (scope === 'current' && currentJob) {
      return allPhotos.filter((r) => r.job_id === currentJob.id);
    }
    return allPhotos;
  }, [allPhotos, scope, currentJob]);

  const visiblePhotos = useMemo(() => {
    if (tagFilter === 'all') return scopedPhotos;
    return scopedPhotos.filter((r) => (r.tags || []).includes(tagFilter));
  }, [scopedPhotos, tagFilter]);

  const selectedRecord = useMemo(
    () => allPhotos.find((r) => r.id === activePhotoId) || null,
    [allPhotos, activePhotoId]
  );

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (selectedRecord && !dlg.open) {
      dlg.showModal();
    } else if (!selectedRecord && dlg.open) {
      dlg.close();
    }
  }, [selectedRecord]);

  useEffect(() => {
    if (!selectedRecord || !onRegisterBackHandler) return undefined;
    return onRegisterBackHandler(() => {
      setActivePhotoId(null);
      return true;
    });
  }, [selectedRecord, onRegisterBackHandler]);

  const handleSnapPicked = (e) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (file && onSnapPhoto) {
      onSnapPhoto(file);
    }
  };

  const handleImportPicked = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !onImportPhotos) return;
    setImporting(true);
    try {
      await onImportPhotos(files);
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadPhoto = async (rec) => {
    if (!rec?.image) return;
    const recJob = jobMap.get(rec.job_id) || currentJob;
    const showWm = isPhotoWatermarkEnabled(rec, wmSettings);
    const stampText = showWm
      ? buildWatermarkText({
          record: rec,
          job: recJob,
          settings: wmSettings,
          includeSite: true,
          lang,
        })
      : '';
    const dataUrl = showWm
      ? await renderWatermarkedPhotoDataUrl(rec.image, stampText, wmSettings)
      : rec.image;
    const filename = `sitemark-photo-${String(rec.time || Date.now()).slice(0, 10)}.jpg`;
    if (isNativePlatform()) {
      const res = await fetch(dataUrl);
      const bytes = new Uint8Array(await res.arrayBuffer());
      await saveNativeFile({ filename, bytes, title: filename });
      return;
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
  };

  const selectedJob = selectedRecord
    ? jobMap.get(selectedRecord.job_id) || currentJob
    : null;
  const selectedShowWm = selectedRecord
    ? isPhotoWatermarkEnabled(selectedRecord, wmSettings)
    : false;
  const selectedStamp =
    selectedRecord && selectedShowWm
      ? buildWatermarkText({
          record: selectedRecord,
          job: selectedJob,
          settings: wmSettings,
          includeSite: true,
          lang,
        })
      : '';

  return (
    <div className="gal-shell">
      <input
        ref={snapInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="fn-hidden-file"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleSnapPicked}
      />
      <input
        ref={importInputRef}
        type="file"
        accept="image/*"
        multiple
        className="fn-hidden-file"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleImportPicked}
      />

      <section className="card gal-hero-card">
        <div className="gal-head">
          <div>
            <h2>{t('galleryTitle')}</h2>
            <p className="muted-line" style={{ margin: 0 }}>
              {t('gallerySubtitle')}
            </p>
          </div>
          <span className="meta-pill" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
            {t('galleryCountBadge', {
              count: visiblePhotos.length,
              unit: t(visiblePhotos.length === 1 ? 'unitPhotoOne' : 'unitPhotoMany'),
            })}
          </span>
        </div>

        <div className="gal-actions">
          <button
            type="button"
            className="gal-btn-primary"
            onClick={() => snapInputRef.current?.click()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
            <span>{t('gallerySnapBtn')}</span>
          </button>

          <button
            type="button"
            className="secondary gal-btn-import"
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="3" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
            <span>{t('galleryImportBtn')}</span>
          </button>
        </div>

        <div className="gal-filters">
          {currentJob && jobs.length > 1 && (
            <div className="wl-filter-pills">
              <button
                type="button"
                className={`wl-filter-pill${scope === 'current' ? ' is-active' : ''}`}
                onClick={() => setScope('current')}
              >
                {t('pdfScopeCurrentJob')}
              </button>
              <button
                type="button"
                className={`wl-filter-pill${scope === 'all' ? ' is-active' : ''}`}
                onClick={() => setScope('all')}
              >
                {t('pdfScopeAllJobs')}
              </button>
            </div>
          )}

          {scopedPhotos.length > 0 && (
            <div className="chip-strip" style={{ paddingBottom: 2 }}>
              <button
                type="button"
                className={`wl-filter-pill${tagFilter === 'all' ? ' is-active' : ''}`}
                onClick={() => setTagFilter('all')}
              >
                {t('filterAll')}
              </button>
              {TAG_KEYS.map((tg) => (
                <button
                  key={tg}
                  type="button"
                  className={`wl-filter-pill${tagFilter === tg ? ' is-active' : ''}`}
                  onClick={() => setTagFilter(tg)}
                >
                  {tagLabel(tg, lang)}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {visiblePhotos.length === 0 ? (
        <div className="empty-state">
          <p>{allPhotos.length === 0 ? t('galleryEmpty') : t('noFilteredEntries')}</p>
        </div>
      ) : (
        <div className="gal-grid">
          {visiblePhotos.map((rec) => {
            const recJob = jobMap.get(rec.job_id) || currentJob;
            const firstTag = (rec.tags || [])[0];
            const showWm = isPhotoWatermarkEnabled(rec, wmSettings);
            return (
              <button
                key={rec.id}
                type="button"
                className="gal-thumb-card"
                onClick={() => setActivePhotoId(rec.id)}
              >
                <img
                  src={rec.image}
                  alt={rec.text || t('photoAltField')}
                  loading="lazy"
                />
                {showWm && (
                  <span className="gal-wm-dot" title={t('photoWatermarkToggle')}>
                    WM
                  </span>
                )}
                <div className="gal-thumb-meta">
                  <span className="gal-thumb-time">{timeLabel(rec.time, lang)}</span>
                  <span className="gal-thumb-tag">
                    {firstTag ? tagLabel(firstTag, lang) : formatJobLabel(recJob)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <dialog
        ref={dialogRef}
        className="gal-dialog"
        onClose={() => setActivePhotoId(null)}
        onClick={(e) => {
          if (e.target === dialogRef.current) setActivePhotoId(null);
        }}
      >
        {selectedRecord && (
          <div className="gal-lightbox">
            <div className="sheet-handle" aria-hidden="true" />
            <div className="gal-lb-head">
              <div>
                <strong>{dateTimeLabel(selectedRecord.time, lang)}</strong>
                {selectedJob && (
                  <div className="gal-lb-sub">{formatJobLabel(selectedJob)}</div>
                )}
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('closeBtn')}
                onClick={() => setActivePhotoId(null)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="water gal-lb-water">
              <img
                src={selectedRecord.image}
                alt={selectedRecord.text || t('photoAltField')}
              />
              {selectedShowWm && selectedStamp && (
                <span
                  className={`stamp ${wmSettings.position}`}
                  style={{ opacity: wmSettings.opacity }}
                >
                  {selectedStamp}
                </span>
              )}
            </div>

            {(selectedRecord.tags || []).length > 0 && (
              <div className="entry-tags">
                {selectedRecord.tags.map((tg) => (
                  <span key={tg} className="tag tag-compact" data-tag={tg}>
                    {tagLabel(tg, lang)}
                  </span>
                ))}
              </div>
            )}

            {selectedRecord.text && (
              <p className="gal-lb-note">{selectedRecord.text}</p>
            )}

            <div className="gal-lb-actions">
              <button
                type="button"
                className="tonal-action-btn"
                onClick={() => handleDownloadPhoto(selectedRecord)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                </svg>
                <span>{t('downloadWatermarkedPhotoBtn')}</span>
              </button>

              {onEditRecord && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const id = selectedRecord.id;
                    setActivePhotoId(null);
                    onEditRecord(id);
                  }}
                >
                  {t('galleryEditEntryBtn')}
                </button>
              )}
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
