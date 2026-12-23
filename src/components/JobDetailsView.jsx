import { useEffect, useState } from 'react';
import { createTranslator } from '../lib/i18n.js';

export default function JobDetailsView({
  currentJob,
  recordsCount = 0,
  gpsEnabled,
  lang = 'en',
  onToggleGps,
  onSaveMeta,
  onDeleteJob,
  onRequestConfirm,
  onBack,
}) {
  const t = createTranslator(lang);
  const [meta, setMeta] = useState({
    customer: '',
    site: '',
    equipmentId: '',
    brand: '',
    model: '',
    serial: '',
    jobNumber: '',
  });
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    const e = currentJob?.equipment || {};
    setMeta({
      customer: currentJob?.customer || '',
      site: currentJob?.site || '',
      equipmentId: e.id || e.name || '',
      brand: e.brand || '',
      model: e.model || '',
      serial: e.serial || '',
      jobNumber: currentJob?.job_number || '',
    });
    setSavedNotice(false);
  }, [currentJob?.id]);

  const handleSave = (e) => {
    e.preventDefault();
    onSaveMeta(meta);
    setSavedNotice(true);
  };

  return (
    <section className="card">
      <div className="editor-topbar" style={{ marginBottom: 12 }}>
        <button type="button" className="secondary" onClick={onBack}>
          {t('backBtn')}
        </button>
        <h2>{t('jobDetailsTitle')}</h2>
      </div>

      <form onSubmit={handleSave} className="edit-fields">
        <label>
          {t('customerPlaceholder')}
          <input
            value={meta.customer}
            onChange={(e) => {
              setSavedNotice(false);
              setMeta((m) => ({ ...m, customer: e.target.value }));
            }}
          />
        </label>
        <label>
          {t('sitePlaceholder')}
          <input
            value={meta.site}
            onChange={(e) => {
              setSavedNotice(false);
              setMeta((m) => ({ ...m, site: e.target.value }));
            }}
          />
        </label>
        <label>
          {t('equipmentPlaceholder')}
          <input
            value={meta.equipmentId}
            onChange={(e) => {
              setSavedNotice(false);
              setMeta((m) => ({ ...m, equipmentId: e.target.value }));
            }}
          />
        </label>
        <label>
          {t('brandPlaceholder')}
          <input
            value={meta.brand}
            onChange={(e) => {
              setSavedNotice(false);
              setMeta((m) => ({ ...m, brand: e.target.value }));
            }}
          />
        </label>
        <label>
          {t('modelPlaceholder')}
          <input
            value={meta.model}
            onChange={(e) => {
              setSavedNotice(false);
              setMeta((m) => ({ ...m, model: e.target.value }));
            }}
          />
        </label>
        <label>
          {t('serialPlaceholder')}
          <input
            value={meta.serial}
            onChange={(e) => {
              setSavedNotice(false);
              setMeta((m) => ({ ...m, serial: e.target.value }));
            }}
          />
        </label>
        <label>
          {t('jobNumberPlaceholder')}
          <input
            value={meta.jobNumber}
            onChange={(e) => {
              setSavedNotice(false);
              setMeta((m) => ({ ...m, jobNumber: e.target.value }));
            }}
          />
        </label>

        <label
          className="field-label"
          style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '6px 0' }}
        >
          <input
            type="checkbox"
            checked={gpsEnabled}
            onChange={(e) => onToggleGps(e.target.checked)}
          />
          {t('gpsToggleLabel')}
        </label>

        {savedNotice && (
          <div className="confirmed" role="status">
            {t('detailsSavedMsg')}
          </div>
        )}

        <button type="submit" className="big">
          {t('saveDetailsBtn')}
        </button>
      </form>

      {currentJob && onDeleteJob && (
        <div style={{ marginTop: 16 }}>
          <button
            type="button"
            className="danger full-width"
            onClick={() => {
              onRequestConfirm({
                title: t('deleteJobBtn'),
                message: t('confirmDeleteJob', { count: recordsCount }),
                confirmLabel: t('deleteBtn'),
                danger: true,
                onConfirm: () => onDeleteJob(currentJob.id),
              });
            }}
          >
            {t('deleteJobBtn')}
          </button>
        </div>
      )}
    </section>
  );
}
