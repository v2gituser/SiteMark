import { useEffect, useRef, useState } from 'react';
import {
  dateTimeLabel,
  equipmentLabel,
  severityLabel,
  timeLabel,
} from '../lib/format.js';
import { buildWatermarkText, sanitizeWatermark } from '../lib/watermark.js';
import { workLogToMarkdown } from '../lib/markdown.js';
import { buildWorkLogPdf, downloadPdf, sharePdf } from '../lib/pdf/pdfReport.js';
import { createTranslator } from '../lib/i18n.js';

function downloadText(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ExportReportView({
  currentJob,
  records,
  log,
  watermark,
  defaultOwner = '',
  pending,
  storageUnavailable,
  lang = 'en',
  onGenerate,
  onConfirm,
  onResolveItem,
  onEditPart,
  onJumpToSource,
  onDownloadReport,
  onShare,
  onChangeWatermark,
}) {
  const t = createTranslator(lang);
  const [editingIndex, setEditingIndex] = useState(null);
  const [editUnit, setEditUnit] = useState('');
  const [editQty, setEditQty] = useState('');
  const [editModel, setEditModel] = useState('');
  const [editError, setEditError] = useState('');
  const [exportNotice, setExportNotice] = useState('');
  const [exportError, setExportError] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  const [exportSheetOpen, setExportSheetOpen] = useState(false);

  const exportDialogRef = useRef(null);

  useEffect(() => {
    const dialog = exportDialogRef.current;
    if (!dialog) return;
    if (exportSheetOpen && !dialog.open) {
      dialog.showModal();
    } else if (!exportSheetOpen && dialog.open) {
      dialog.close();
    }
  }, [exportSheetOpen]);

  const jobRecords = records.filter((r) => r.job_id === currentJob?.id);
  const hasRecords = jobRecords.length > 0;
  const needsCount = log?.needs_confirmation?.length || 0;
  const ready =
    Boolean(log?.confirmed_at) &&
    needsCount === 0 &&
    !pending &&
    !storageUnavailable;
  const wmSettings = sanitizeWatermark(watermark);

  // Determine current step index (0..3)
  const currentStep = !log
    ? 0
    : needsCount > 0
      ? 1
      : !log.confirmed_at
        ? 2
        : 3;

  const steps = [
    { label: t('stepGenerate'), done: Boolean(log) },
    {
      label: needsCount > 0 ? `${t('stepReview')} (${needsCount})` : t('stepReview'),
      done: Boolean(log) && needsCount === 0,
    },
    { label: t('stepConfirm'), done: Boolean(log?.confirmed_at) },
    { label: t('stepExport'), done: ready },
  ];

  const sourceChip = (ids) =>
    (ids || []).map((source) => {
      const r = records.find((x) => x.source_id === source || x.id === source);
      if (!r) return null;
      return (
        <button
          key={source}
          type="button"
          className="source"
          title={r.source_id || r.id}
          onClick={() => onJumpToSource(r.id)}
        >
          {t('sourceLabel', { time: timeLabel(r.time, lang) })}
        </button>
      );
    });

  const targetFor = (item) => {
    const values = log.equipment.flatMap((e) => e[item.field] || []);
    return (
      values.find((x) => x.entry_id === item.target_id) ||
      (!item.target_id
        ? values.find((x) => item.source_ids?.some((s) => x.source_ids.includes(s)))
        : null)
    );
  };

  const openInlineEdit = (index, item) => {
    if (editingIndex === index) {
      setEditingIndex(null);
      setEditError('');
      return;
    }
    const target = targetFor(item);
    setEditingIndex(index);
    setEditError('');
    setEditUnit(target?.unit || '');
    setEditQty(target?.qty ?? '');
    setEditModel(target?.model || '');
  };

  const submitInlineEdit = (index, item) => {
    if (item.field === 'readings') {
      const unit = editUnit.trim();
      if (!unit) {
        setEditError(t('enterUnitError'));
        return;
      }
      onResolveItem(index, 'edit', { unit });
    } else {
      const qty = Number(editQty);
      if (!editQty || !Number.isInteger(qty) || qty < 1) {
        setEditError(t('enterQtyError'));
        return;
      }
      onResolveItem(index, 'edit', { qty, model: editModel.trim() || null });
    }
    setEditingIndex(null);
    setEditError('');
  };

  const handleMarkdownExport = (target) => {
    const md = workLogToMarkdown({
      job: log?.job || currentJob,
      records: jobRecords,
      log,
      target,
      lang,
    });
    const slug = (currentJob?.date || 'work-log').replace(/[^\w-]+/g, '-');
    downloadText(md, `sitemark-${slug}-${target}.md`, 'text/markdown;charset=utf-8');
    setExportNotice(target === 'obsidian' ? t('exportedObsidian') : t('exportedNotion'));
    setExportSheetOpen(false);
  };

  const handleMarkdownCopy = async (target) => {
    const md = workLogToMarkdown({
      job: log?.job || currentJob,
      records: jobRecords,
      log,
      target,
      lang,
    });
    try {
      await navigator.clipboard.writeText(md);
      setExportNotice(target === 'obsidian' ? t('copiedObsidian') : t('copiedNotion'));
    } catch (_) {
      window.prompt(t('copyMarkdownPrompt'), md);
    }
    setExportSheetOpen(false);
  };

  const handlePdfExport = async (mode = 'download') => {
    if (!hasRecords || pdfBusy) return;
    setPdfBusy(true);
    setExportError('');
    setExportNotice('');
    try {
      const bytes = await buildWorkLogPdf({
        job: log?.job || currentJob,
        records: jobRecords,
        log,
        lang,
        watermark: wmSettings,
      });
      const slug = (currentJob?.date || 'work-log').replace(/[^\w-]+/g, '-');
      const filename = `sitemark-${slug}.pdf`;
      if (mode === 'share') {
        await sharePdf(bytes, filename);
      } else {
        downloadPdf(bytes, filename);
      }
      setExportNotice(t('pdfGeneratedMsg'));
      setExportSheetOpen(false);
    } catch (err) {
      setExportError(`${t('pdfErrorMsg')}: ${err.message}`);
    } finally {
      setPdfBusy(false);
    }
  };

  const job = log?.job || {};
  const equipTitle = equipmentLabel(job.equipment);
  const heading = [
    'Work Log Report',
    job.date,
    job.customer,
    job.site,
    equipTitle,
    job.job_number ? `${t('reportJobNoPrefix')} ${job.job_number}` : '',
  ].filter((v) => String(v ?? '').trim());

  const groups = [
    ['open_issues', t('openIssuesTitle')],
    ['follow_ups', t('followUpsTitle')],
    ['safety', t('safetyTitle')],
  ];

  const latestPhoto = jobRecords.filter((r) => r.image).slice(-1)[0];

  return (
    <>
      <section className="card no-print">
        <h2>{t('reportTitle')}</h2>

        <ol className="stepper" aria-label={t('reportTitle')}>
          {steps.map((step, idx) => (
            <li
              key={step.label}
              className={`step${idx === currentStep ? ' active' : ''}${
                step.done && idx !== currentStep ? ' done' : ''
              }`}
            >
              <span className="step-num">{step.done && idx !== currentStep ? '✓' : idx + 1}</span>
              <span className="step-label">{step.label}</span>
            </li>
          ))}
        </ol>

        {pending || storageUnavailable ? (
          <div className="error" role="status">
            {t('gateStorageBlocked')}
          </div>
        ) : currentStep === 0 ? (
          <button
            type="button"
            className="big"
            disabled={!currentJob || !hasRecords}
            onClick={onGenerate}
          >
            {t('generateBtn')}
          </button>
        ) : currentStep === 1 ? (
          <div className="need" role="status" style={{ marginBottom: 8 }}>
            <strong>{t('gateResolveFirst')}</strong>
          </div>
        ) : currentStep === 2 ? (
          <button
            type="button"
            className="big"
            onClick={() => onConfirm(defaultOwner.trim() || null)}
          >
            {t('confirmReportBtn')}
            {defaultOwner.trim() ? ` · ${defaultOwner.trim()}` : ''}
          </button>
        ) : (
          <div className="confirmed" role="status">
            {t('gateConfirmed')}
          </div>
        )}

        <div className="row" style={{ marginTop: 10 }}>
          <button
            type="button"
            className={currentStep === 3 ? 'big' : 'secondary'}
            disabled={!hasRecords}
            onClick={() => setExportSheetOpen(true)}
          >
            {t('openExportSheetBtn')}
          </button>
          {log && (
            <button
              type="button"
              className="secondary"
              disabled={!currentJob || !hasRecords}
              onClick={onGenerate}
            >
              {t('generateBtn')}
            </button>
          )}
        </div>

        {exportNotice && (
          <div className="confirmed" role="status">
            {exportNotice}
          </div>
        )}
        {exportError && (
          <div className="error" role="alert">
            {exportError}
          </div>
        )}
      </section>

      {!log ? (
        <div className="empty-state no-print">
          <p>{hasRecords ? t('noReportWithRecords') : t('noReportEmpty')}</p>
        </div>
      ) : (
        <section className="card">
          <div className="print-log">
            <h2>{heading.join(' · ')}</h2>

            {needsCount > 0 && (
              <section aria-label={t('needsConfirmationTitle', { count: needsCount })}>
                <h3>{t('needsConfirmationTitle', { count: needsCount })}</h3>
                {log.needs_confirmation.map((item, index) => (
                  <div key={`${item.target_id || item.text}-${index}`} className="need">
                    <strong>{item.text}</strong>
                    <p>{item.reason_key ? t(item.reason_key) : item.reason}</p>
                    {sourceChip(item.source_ids)}
                    <div className="item-actions no-print">
                      <button
                        type="button"
                        onClick={() => onResolveItem(index, 'confirm')}
                      >
                        {t('confirmItemBtn')}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => openInlineEdit(index, item)}
                      >
                        {t('modifyItemBtn')}
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => {
                          setEditingIndex(null);
                          onResolveItem(index, 'delete');
                        }}
                      >
                        {t('deleteItemBtn')}
                      </button>
                    </div>

                    {editingIndex === index && (
                      <div className="edit-fields no-print">
                        {item.field === 'readings' ? (
                          <label>
                            {t('unitLabel')}
                            <input
                              value={editUnit}
                              onChange={(e) => setEditUnit(e.target.value)}
                              placeholder="V / bar / ℃"
                              autoFocus
                            />
                          </label>
                        ) : (
                          <>
                            <label>
                              {t('quantityLabel')}
                              <input
                                type="number"
                                min="1"
                                step="1"
                                value={editQty}
                                onChange={(e) => setEditQty(e.target.value)}
                                autoFocus
                              />
                            </label>
                            <label>
                              {t('optionalModelLabel')}
                              <input
                                value={editModel}
                                onChange={(e) => setEditModel(e.target.value)}
                              />
                            </label>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => submitInlineEdit(index, item)}
                        >
                          {t('saveEditBtn')}
                        </button>
                        {editError && <div role="alert">{editError}</div>}
                      </div>
                    )}
                  </div>
                ))}
              </section>
            )}

            <h3>{t('keyItemsTitle')}</h3>
            {groups.map(([key, title]) => (
              <section key={key} className={`key${key === 'safety' ? ' key-safety' : ''}`}>
                <h4>
                  {title} ({log[key].length})
                </h4>
                {log[key].length === 0 ? (
                  <p>{t('notDetected')}</p>
                ) : (
                  log[key].map((item, idx) => (
                    <div key={`${key}-${idx}`} className="line">
                      {item.text}
                      {item.due ? ` · ${item.due}` : ''}{' '}
                      <span className="tag tag-compact">
                        {severityLabel(item.severity, lang)}
                      </span>{' '}
                      {sourceChip(item.source_ids)}
                    </div>
                  ))
                )}
              </section>
            ))}

            {log.equipment.map((eq, eqIdx) => {
              const label =
                [eq.equipment_id, eq.equipment_name]
                  .filter((x, i, a) => x && a.indexOf(x) === i)
                  .join(' / ') ||
                equipTitle ||
                t('equipmentUnspecified');

              const photos = records.filter(
                (r) =>
                  r.job_id === log.job_id &&
                  r.image &&
                  (r.equipment_id || '') === (eq.equipment_id || '')
              );

              return (
                <div key={`${eq.equipment_id || 'eq'}-${eqIdx}`}>
                  <h3>{label}</h3>
                  {eq.entries.map((entry, idx) => (
                    <div key={`entry-${idx}`} className="line">
                      <time dateTime={entry.time}>{timeLabel(entry.time, lang)}</time>{' '}
                      {entry.text} {sourceChip(entry.source_ids)}
                    </div>
                  ))}
                  {eq.readings.map((reading) => (
                    <div key={reading.entry_id} className="line">
                      {t('readingLabel')}: {reading.name} {reading.value}{' '}
                      {reading.unit ||
                        (reading.confirmed_unknown
                          ? t('unitUnknownAck')
                          : t('unitPending'))}{' '}
                      {sourceChip(reading.source_ids)}
                    </div>
                  ))}
                  {eq.parts_used.map((part) => (
                    <div key={part.entry_id} className="line">
                      {t('partLabel')}: {part.name}
                      {part.model ? ` · ${t('modelPrefix')} ${part.model}` : ''} ·{' '}
                      {t('qtyLabel')}{' '}
                      {part.qty ??
                        (part.confirmed_unknown ? t('qtyUnknownAck') : t('qtyUnknown'))}
                      {part.quantity_note_key && (
                        <p>
                          {t(part.quantity_note_key, {
                            count: part.quantity_note_count,
                            total: part.quantity_note_total,
                          })}
                        </p>
                      )}{' '}
                      {sourceChip(part.source_ids)}{' '}
                      <button
                        type="button"
                        className="secondary no-print"
                        onClick={() => onEditPart(part)}
                      >
                        {t('editQtyBtn')}
                      </button>
                    </div>
                  ))}
                  {photos.map((photoRec) => (
                    <span key={photoRec.id} className="print-photo">
                      <img
                        className="thumb"
                        src={photoRec.image}
                        alt={`${label} ${t('photoAltField')}`}
                      />
                      {wmSettings.enabled && (
                        <span
                          className={`stamp ${wmSettings.position}`}
                          style={{ opacity: wmSettings.opacity }}
                        >
                          {buildWatermarkText({
                            record: photoRec,
                            job,
                            settings: wmSettings,
                            includeSite: true,
                            lang,
                          })}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              );
            })}

            {log.confirmed_at ? (
              <footer className="confirmed report-footer">
                {t('footerConfirmed', {
                  time: dateTimeLabel(log.confirmed_at, lang),
                })}
                {log.confirmed_by ? ` · ${log.confirmed_by}` : ''}
                <p>{t('footerConfirmedNote')}</p>
              </footer>
            ) : (
              <footer className="report-footer">{t('footerDraftNote')}</footer>
            )}
          </div>
        </section>
      )}

      <details className="card watermark-controls no-print">
        <summary>{t('watermarkSummary')}</summary>
        <div style={{ marginTop: 10 }}>
          {latestPhoto ? (
            <div className="water">
              <img src={latestPhoto.image} alt={t('watermarkPreviewAlt')} />
              {wmSettings.enabled && (
                <span
                  className={`stamp ${wmSettings.position}`}
                  style={{ opacity: wmSettings.opacity }}
                >
                  {buildWatermarkText({
                    record: latestPhoto,
                    job: currentJob || {},
                    settings: wmSettings,
                    includeSite: false,
                    lang,
                  })}
                </span>
              )}
            </div>
          ) : (
            <p className="muted-line">{t('noPhotoPreview')}</p>
          )}
        </div>

        <label
          className="field-label"
          style={{ display: 'flex', alignItems: 'center', gap: 10 }}
        >
          <input
            type="checkbox"
            checked={wmSettings.enabled}
            onChange={(e) =>
              onChangeWatermark({ ...wmSettings, enabled: e.target.checked })
            }
          />
          {t('watermarkToggle')}
        </label>

        <label
          className="field-label"
          style={{ display: 'flex', alignItems: 'center', gap: 10 }}
        >
          <input
            type="checkbox"
            checked={wmSettings.hideGPS}
            onChange={(e) =>
              onChangeWatermark({ ...wmSettings, hideGPS: e.target.checked })
            }
          />
          {t('hideGpsToggle')}
        </label>

        <label className="field-label">
          {t('positionLabel')}
          <select
            value={wmSettings.position}
            onChange={(e) =>
              onChangeWatermark({ ...wmSettings, position: e.target.value })
            }
          >
            <option value="tl">{t('posTL')}</option>
            <option value="tr">{t('posTR')}</option>
            <option value="bl">{t('posBL')}</option>
            <option value="br">{t('posBR')}</option>
          </select>
        </label>

        <label className="field-label">
          {t('opacityLabel')} ({wmSettings.opacity.toFixed(1)})
          <input
            type="range"
            min="0.2"
            max="1"
            step="0.1"
            value={wmSettings.opacity}
            onChange={(e) =>
              onChangeWatermark({ ...wmSettings, opacity: Number(e.target.value) })
            }
          />
        </label>
      </details>

      {/* Consolidated Share & Export Bottom Sheet */}
      <dialog
        ref={exportDialogRef}
        aria-labelledby="exportSheetTitle"
        onCancel={() => setExportSheetOpen(false)}
      >
        <div className="sheet-header">
          <h2 id="exportSheetTitle">{t('exportSheetTitle')}</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('closeBtn')}
            onClick={() => setExportSheetOpen(false)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <h3 className="sheet-group-title">{t('exportNotesGroup')}</h3>
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={!hasRecords}
            onClick={() => handleMarkdownExport('obsidian')}
          >
            {t('exportObsidian')}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!hasRecords}
            onClick={() => handleMarkdownCopy('obsidian')}
          >
            {t('copyObsidian')}
          </button>
        </div>
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={!hasRecords}
            onClick={() => handleMarkdownExport('notion')}
          >
            {t('exportNotion')}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!hasRecords}
            onClick={() => handleMarkdownCopy('notion')}
          >
            {t('copyNotion')}
          </button>
        </div>

        <h3 className="sheet-group-title" style={{ marginTop: 14 }}>
          {t('exportReportGroup')}
        </h3>
        <p className="muted-line">{ready ? t('reportReadyHint') : t('reportDraftHint')}</p>
        <div className="row">
          <button
            type="button"
            disabled={!ready || pdfBusy}
            onClick={() => handlePdfExport('download')}
          >
            {pdfBusy ? t('generatingPdf') : t('downloadPdfBtn')}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!ready || pdfBusy}
            onClick={() => handlePdfExport('share')}
          >
            {t('sharePdfBtn')}
          </button>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="secondary"
            disabled={!ready}
            onClick={() => {
              setExportSheetOpen(false);
              if (ready) window.print();
            }}
          >
            {t('printBtn')}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!ready}
            onClick={() => {
              setExportSheetOpen(false);
              onDownloadReport();
            }}
          >
            {t('reportJsonBtn')}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!ready}
            onClick={() => {
              setExportSheetOpen(false);
              onShare();
            }}
          >
            {t('shareBtn')}
          </button>
        </div>
      </dialog>
    </>
  );
}
