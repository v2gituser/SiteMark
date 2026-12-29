import { useEffect, useRef, useState } from 'react';
import {
  dateTimeLabel,
  equipmentLabel,
  severityLabel,
  timeLabel,
} from '../lib/format.js';
import {
  buildWatermarkText,
  isPhotoWatermarkEnabled,
  sanitizeWatermark,
} from '../lib/watermark.js';
import { workLogToMarkdown } from '../lib/markdown.js';
import { shareCsvFile, workLogToCsv } from '../lib/worksheet.js';
import { buildWorkLogPdf, downloadPdf, sharePdf } from '../lib/pdf/pdfReport.js';
import {
  shareMarkdownFile,
  shareToAIAssistant,
  shareToWhatsApp,
  shareViaEmail,
  shareViaNativeSheet,
} from '../lib/share.js';
import { createTranslator } from '../lib/i18n.js';
import { isNativePlatform, saveNativeFile } from '../lib/native/platform.js';

async function downloadText(content, filename, mimeType) {
  if (isNativePlatform()) {
    return saveNativeFile({ filename, text: content, title: filename });
  }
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
  onRegisterBackHandler,
  pdfHistory = [],
  onRecordPdfExport,
  onDownloadHistoryPdf,
  onShareHistoryPdf,
  onDeleteHistoryPdf,
}) {
  const t = createTranslator(lang);
  const [pdfScope, setPdfScope] = useState('current'); // 'current' | 'all'
  const [editingIndex, setEditingIndex] = useState(null);
  const [editUnit, setEditUnit] = useState('');
  const [editQty, setEditQty] = useState('');
  const [editModel, setEditModel] = useState('');
  const [editError, setEditError] = useState('');
  const [exportNotice, setExportNotice] = useState('');
  const [exportError, setExportError] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  const [exportSheetOpen, setExportSheetOpen] = useState(false);
  const wmSettings = sanitizeWatermark(watermark);
  const [includePdfWatermark, setIncludePdfWatermark] = useState(wmSettings.enabled);

  useEffect(() => {
    setIncludePdfWatermark(wmSettings.enabled);
  }, [wmSettings.enabled]);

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

  useEffect(() => {
    if (!exportSheetOpen || !onRegisterBackHandler) return undefined;
    return onRegisterBackHandler(() => {
      setExportSheetOpen(false);
      return true;
    });
  }, [exportSheetOpen, onRegisterBackHandler]);

  const jobRecords = records.filter((r) => r.job_id === currentJob?.id);
  const hasRecords = jobRecords.length > 0;
  const needsCount = log?.needs_confirmation?.length || 0;
  const ready =
    Boolean(log?.confirmed_at) &&
    needsCount === 0 &&
    !pending &&
    !storageUnavailable;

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

  const handleOneTapShare = async (channel) => {
    if (!hasRecords) return;
    setExportError('');
    setExportNotice('');
    const ctx = {
      job: log?.job || currentJob,
      records: jobRecords,
      log,
      lang,
    };
    if (channel === 'native' || channel === 'notion') {
      const res = await shareViaNativeSheet({ ...ctx, target: 'notion' });
      if (res.method === 'native') setExportNotice(t('sharedNativeMsg'));
      else if (res.method === 'copied') setExportNotice(t('sharedCopiedFallbackMsg'));
      setExportSheetOpen(false);
    } else if (channel === 'obsidian-file') {
      const res = await shareMarkdownFile({ ...ctx, target: 'obsidian' });
      if (res.method === 'native-file' || res.method === 'native') {
        setExportNotice(t('sharedNativeMsg'));
      } else if (res.method === 'downloaded') {
        setExportNotice(t('exportedObsidian'));
      }
      setExportSheetOpen(false);
    } else if (channel === 'whatsapp') {
      shareToWhatsApp(ctx);
      setExportSheetOpen(false);
    } else if (channel === 'email') {
      shareViaEmail(ctx);
      setExportSheetOpen(false);
    } else if (channel === 'chatgpt') {
      await shareToAIAssistant({ ...ctx, provider: 'chatgpt' });
      setExportSheetOpen(false);
    } else if (channel === 'gemini') {
      await shareToAIAssistant({ ...ctx, provider: 'gemini' });
      setExportNotice(t('sharedGeminiMsg'));
      setExportSheetOpen(false);
    }
  };

  const handleCsvExport = async (mode = 'entries') => {
    if (!hasRecords) return;
    setExportError('');
    setExportNotice('');
    try {
      const csv = workLogToCsv({
        job: log?.job || currentJob,
        records: jobRecords,
        log,
        mode,
        lang,
      });
      const slug = (currentJob?.date || 'work-log').replace(/[^\w-]+/g, '-');
      const filename = `sitemark-${slug}-${mode}.csv`;
      const res = await shareCsvFile(csv, filename, `SiteMark ${mode}`);
      if (res.method === 'native-file') setExportNotice(t('sharedNativeMsg'));
      else if (res.method === 'downloaded') setExportNotice(t('exportedCsvMsg'));
      setExportSheetOpen(false);
    } catch (err) {
      setExportError(err.message);
    }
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
        includeWatermark: includePdfWatermark,
      });
      const slug = (currentJob?.date || 'work-log').replace(/[^\w-]+/g, '-');
      const filename = `sitemark-${slug}.pdf`;
      if (mode === 'share') {
        await sharePdf(bytes, filename);
      } else {
        await downloadPdf(bytes, filename);
      }
      if (onRecordPdfExport) {
        onRecordPdfExport({
          job: log?.job || currentJob,
          filename,
          bytes,
          entryCount: jobRecords.length,
        });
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
    t('reportHeadingPrefix'),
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

      <section className="card no-print pdf-history-card">
        <div className="pdf-history-head">
          <h3>{t('pdfHistoryTitle')}</h3>
          {pdfHistory.length > 0 && currentJob && (
            <div className="wl-filter-pills">
              <button
                type="button"
                className={`wl-filter-pill${pdfScope === 'current' ? ' is-active' : ''}`}
                onClick={() => setPdfScope('current')}
              >
                {t('pdfScopeCurrentJob')}
              </button>
              <button
                type="button"
                className={`wl-filter-pill${pdfScope === 'all' ? ' is-active' : ''}`}
                onClick={() => setPdfScope('all')}
              >
                {t('pdfScopeAllJobs')}
              </button>
            </div>
          )}
        </div>

        {(() => {
          const visiblePdfs =
            pdfScope === 'current' && currentJob
              ? pdfHistory.filter((item) => item.job_id === currentJob.id)
              : pdfHistory;
          if (visiblePdfs.length === 0) {
            return <p className="pdf-history-empty">{t('pdfHistoryEmpty')}</p>;
          }
          return (
            <div className="pdf-history-list">
              {visiblePdfs.map((item) => {
                const isConfirmedVer = !item.local_only && item.version;
                const sizeBytes = item.size_bytes || item.pdf_blob?.size || 0;
                const sizeKb = sizeBytes > 0 ? `${Math.max(1, Math.round(sizeBytes / 1024))} KB` : '';
                const labelName =
                  item.filename ||
                  (isConfirmedVer
                    ? `sitemark-v${item.version}.pdf`
                    : 'sitemark-worklog.pdf');
                const subParts = [
                  dateTimeLabel(item.created_at || item.confirmed_at, lang),
                  item.job_title,
                  sizeKb,
                ].filter(Boolean);

                return (
                  <div key={item.id} className="pdf-history-row">
                    <div className="pdf-history-main">
                      <div className="pdf-history-title-line">
                        <strong className="pdf-history-filename">{labelName}</strong>
                        <span
                          className={`pdf-kind-badge${
                            isConfirmedVer ? ' is-confirmed' : ''
                          }`}
                        >
                          {isConfirmedVer
                            ? t('pdfBadgeConfirmed', { version: item.version })
                            : t('pdfBadgeWorkLog')}
                        </span>
                      </div>
                      <span className="pdf-history-meta">{subParts.join(' · ')}</span>
                    </div>

                    {item.pdf_blob && (
                      <div className="pdf-history-actions">
                        <button
                          type="button"
                          className="secondary pdf-mini-btn"
                          onClick={() => onDownloadHistoryPdf?.(item)}
                        >
                          {t('pdfRedownloadBtn')}
                        </button>
                        <button
                          type="button"
                          className="secondary pdf-mini-btn"
                          onClick={() => onShareHistoryPdf?.(item)}
                        >
                          {t('pdfShareSmallBtn')}
                        </button>
                        {item.local_only && onDeleteHistoryPdf && (
                          <button
                            type="button"
                            className="danger pdf-mini-btn"
                            onClick={() => onDeleteHistoryPdf(item.id)}
                          >
                            {t('pdfDeleteHistoryBtn')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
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
                      <span className="tag tag-compact" data-severity={item.severity || ''}>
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
                      {isPhotoWatermarkEnabled(photoRec, wmSettings) && (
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

        <label className="field-label" style={{ marginTop: 10 }}>
          {t('watermarkCustomLabel')}
          <input
            value={wmSettings.customText}
            placeholder={t('watermarkCustomPlaceholder')}
            onChange={(e) =>
              onChangeWatermark({ ...wmSettings, customText: e.target.value })
            }
          />
        </label>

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

      {/* Consolidated Share & Export Bottom Sheet (Modern Mobile Share Sheet) */}
      <dialog
        ref={exportDialogRef}
        aria-labelledby="exportSheetTitle"
        onCancel={() => setExportSheetOpen(false)}
      >
        <div className="sheet-handle" aria-hidden="true" />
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

        {/* Hero One-Tap Native OS Share */}
        <button
          type="button"
          className="share-hero-btn"
          disabled={!hasRecords}
          onClick={() => handleOneTapShare('native')}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="18" cy="5" r="3" />
            <circle cx="6" cy="12" r="3" />
            <circle cx="18" cy="19" r="3" />
            <path d="M8.6 13.5 15.4 17.5M15.4 6.5 8.6 10.5" />
          </svg>
          <span>{t('nativeShareBtn')}</span>
        </button>

        {/* Native-Style App Target Grid */}
        <div className="share-app-grid" role="group" aria-label={t('quickShareGroup')}>
          <button
            type="button"
            className="share-app-tile"
            disabled={!hasRecords}
            onClick={() => handleOneTapShare('notion')}
          >
            <span className="share-app-icon app-notion" aria-hidden="true">N</span>
            <span className="share-app-label">Notion</span>
          </button>

          <button
            type="button"
            className="share-app-tile"
            disabled={!hasRecords}
            onClick={() => handleOneTapShare('obsidian-file')}
          >
            <span className="share-app-icon app-obsidian" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <polygon points="12 2 20 8 17 21 7 21 4 8" />
              </svg>
            </span>
            <span className="share-app-label">Obsidian</span>
          </button>

          <button
            type="button"
            className="share-app-tile"
            disabled={!hasRecords}
            onClick={() => handleOneTapShare('whatsapp')}
          >
            <span className="share-app-icon app-whatsapp" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5z" />
              </svg>
            </span>
            <span className="share-app-label">WhatsApp</span>
          </button>

          <button
            type="button"
            className="share-app-tile"
            disabled={!hasRecords}
            onClick={() => handleOneTapShare('email')}
          >
            <span className="share-app-icon app-email" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="m3 7 9 6 9-6" />
              </svg>
            </span>
            <span className="share-app-label">{t('shareToEmailLabel')}</span>
          </button>

          <button
            type="button"
            className="share-app-tile"
            disabled={!hasRecords}
            onClick={() => handleOneTapShare('chatgpt')}
          >
            <span className="share-app-icon app-chatgpt" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="9" />
                <path d="M8.5 12h7M12 8.5v7" />
              </svg>
            </span>
            <span className="share-app-label">ChatGPT</span>
          </button>

          <button
            type="button"
            className="share-app-tile"
            disabled={!hasRecords}
            onClick={() => handleOneTapShare('gemini')}
          >
            <span className="share-app-icon app-gemini" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M12 2c.8 5.2 4.8 9.2 10 10-5.2.8-9.2 4.8-10 10-.8-5.2-4.8-9.2-10-10 5.2-.8 9.2-4.8 10-10z" />
              </svg>
            </span>
            <span className="share-app-label">Gemini</span>
          </button>
        </div>

        {/* PDF & Document Actions */}
        <h3 className="sheet-group-title" style={{ marginTop: 14 }}>
          {t('exportNotesGroup')}
        </h3>
        <div className="export-section-card">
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

          <button
            type="button"
            className="export-action-row"
            disabled={!hasRecords || pdfBusy}
            onClick={() => handlePdfExport('download')}
          >
            <span className="export-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6M12 18v-6M9 15l3 3 3-3" />
              </svg>
            </span>
            <span className="export-action-text">
              <span className="export-action-title">
                {pdfBusy ? t('generatingPdf') : t('exportWorkLogPdfBtn')}
              </span>
            </span>
            <span className="export-action-chevron" aria-hidden="true">›</span>
          </button>

          <button
            type="button"
            className="export-action-row"
            disabled={!hasRecords || pdfBusy}
            onClick={() => handlePdfExport('share')}
          >
            <span className="export-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13" />
              </svg>
            </span>
            <span className="export-action-text">
              <span className="export-action-title">{t('sharePdfBtn')}</span>
            </span>
            <span className="export-action-chevron" aria-hidden="true">›</span>
          </button>

          <button
            type="button"
            className="export-action-row"
            disabled={!hasRecords}
            onClick={() => handleCsvExport('entries')}
          >
            <span className="export-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M3 9h18M3 15h18M9 3v18" />
              </svg>
            </span>
            <span className="export-action-text">
              <span className="export-action-title">{t('exportCsvEntriesBtn')}</span>
              <span className="export-action-sub">{t('exportCsvEntriesSub')}</span>
            </span>
            <span className="export-action-chevron" aria-hidden="true">›</span>
          </button>

          <button
            type="button"
            className="export-action-row"
            disabled={!hasRecords}
            onClick={() => handleCsvExport('items')}
          >
            <span className="export-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
              </svg>
            </span>
            <span className="export-action-text">
              <span className="export-action-title">{t('exportCsvItemsBtn')}</span>
              <span className="export-action-sub">{t('exportCsvItemsSub')}</span>
            </span>
            <span className="export-action-chevron" aria-hidden="true">›</span>
          </button>

          <button
            type="button"
            className="export-action-row"
            disabled={!hasRecords}
            onClick={() => handleMarkdownExport('obsidian')}
          >
            <span className="export-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
              </svg>
            </span>
            <span className="export-action-text">
              <span className="export-action-title">{t('exportObsidian')}</span>
            </span>
            <span className="export-action-chevron" aria-hidden="true">›</span>
          </button>

          <button
            type="button"
            className="export-action-row"
            disabled={!hasRecords}
            onClick={() => handleMarkdownCopy('notion')}
          >
            <span className="export-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            </span>
            <span className="export-action-text">
              <span className="export-action-title">{t('copyNotion')}</span>
            </span>
            <span className="export-action-chevron" aria-hidden="true">›</span>
          </button>
        </div>

        {/* Confirmed Report Actions */}
        <h3 className="sheet-group-title" style={{ marginTop: 14 }}>
          {t('exportReportGroup')}
        </h3>
        <p className="muted-line">{ready ? t('reportReadyHint') : t('reportDraftHint')}</p>
        <div className="export-section-card">
          <button
            type="button"
            className="export-action-row"
            disabled={!ready || pdfBusy}
            onClick={() => handlePdfExport('download')}
          >
            <span className="export-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M9 12l2 2 4-4M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              </svg>
            </span>
            <span className="export-action-text">
              <span className="export-action-title">
                {pdfBusy ? t('generatingPdf') : t('downloadPdfBtn')}
              </span>
            </span>
            <span className="export-action-chevron" aria-hidden="true">›</span>
          </button>

          <button
            type="button"
            className="export-action-row"
            disabled={!ready}
            onClick={() => {
              setExportSheetOpen(false);
              if (!ready) return;
              if (isNativePlatform()) {
                handlePdfExport('share');
              } else {
                window.print();
              }
            }}
          >
            <span className="export-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
            </span>
            <span className="export-action-text">
              <span className="export-action-title">{t('printBtn')}</span>
            </span>
            <span className="export-action-chevron" aria-hidden="true">›</span>
          </button>

          <button
            type="button"
            className="export-action-row"
            disabled={!ready}
            onClick={() => {
              setExportSheetOpen(false);
              onDownloadReport();
            }}
          >
            <span className="export-action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v5a2 2 0 0 0 2 2 2 2 0 0 0-2 2v5a2 2 0 0 1-2 2h-1" />
              </svg>
            </span>
            <span className="export-action-text">
              <span className="export-action-title">{t('reportJsonBtn')}</span>
            </span>
            <span className="export-action-chevron" aria-hidden="true">›</span>
          </button>
        </div>
      </dialog>
    </>
  );
}
