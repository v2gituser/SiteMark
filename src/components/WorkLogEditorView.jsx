import { useEffect, useRef, useState } from 'react';
import { compressImage, readFileAsDataURL } from '../lib/media.js';
import { timeLabel } from '../lib/format.js';
import {
  buildWatermarkText,
  renderWatermarkedPhotoDataUrl,
  sanitizeWatermark,
} from '../lib/watermark.js';
import { createTranslator, TAG_KEYS, tagLabel } from '../lib/i18n.js';
import { isNativePlatform, saveNativeFile } from '../lib/native/platform.js';

export default function WorkLogEditorView({
  initialRecord = null,
  currentJob = null,
  watermark = null,
  lang = 'en',
  gpsEnabled = false,
  saveError = '',
  onSave,
  onDelete,
  onRequestConfirm,
  onCancel,
}) {
  const t = createTranslator(lang);
  const isEditing = Boolean(initialRecord);
  const wmSettings = sanitizeWatermark(watermark);

  const [note, setNote] = useState(initialRecord?.text || '');
  const [tags, setTags] = useState(initialRecord?.tags || []);
  const [photoData, setPhotoData] = useState(initialRecord?.image || null);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreviewURL, setPhotoPreviewURL] = useState(null);
  const [photoWatermarkEnabled, setPhotoWatermarkEnabled] = useState(
    typeof initialRecord?.watermark_enabled === 'boolean'
      ? initialRecord.watermark_enabled
      : wmSettings.enabled
  );
  const [photoWatermarkText, setPhotoWatermarkText] = useState(
    initialRecord?.watermark_text ?? wmSettings.customText ?? ''
  );
  const [audioData, setAudioData] = useState(initialRecord?.audio || null);
  const [recState, setRecState] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');
  const [gps, setGps] = useState(initialRecord?.gps || null);
  const [gpsAcquiring, setGpsAcquiring] = useState(false);
  const [createdAt] = useState(() => initialRecord?.time || new Date().toISOString());

  const fileInputRef = useRef(null);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const recognitionRef = useRef(null);
  const timerRef = useRef(null);
  const maxTimerRef = useRef(null);
  const chunksRef = useRef([]);
  const startingVoiceRef = useRef(false);
  const mountedRef = useRef(true);
  const baseNoteRef = useRef('');
  const noteRef = useRef(note);
  noteRef.current = note;

  const stopVoiceHardware = () => {
    clearInterval(timerRef.current);
    clearTimeout(maxTimerRef.current);
    try {
      recognitionRef.current?.stop();
    } catch (_) {
      // ignore if already stopped
    }
    recognitionRef.current = null;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      } catch (_) {
        // ignore
      }
    }
    recorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    startingVoiceRef.current = false;
  };

  useEffect(() => {
    if (isEditing || !gpsEnabled || !navigator.geolocation) return;
    setGpsAcquiring(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGps({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          captured_at: new Date().toISOString(),
        });
        setGpsAcquiring(false);
      },
      () => {
        setGpsAcquiring(false);
      }
    );
  }, [isEditing, gpsEnabled]);

  useEffect(() => {
    return () => {
      if (photoPreviewURL) URL.revokeObjectURL(photoPreviewURL);
    };
  }, [photoPreviewURL]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopVoiceHardware();
    };
  }, []);

  const isDirty = () => {
    if (!isEditing) {
      return Boolean(note.trim() || photoFile || photoData || audioData || tags.length > 0);
    }
    const origTags = (initialRecord.tags || []).slice().sort().join(',');
    const currTags = tags.slice().sort().join(',');
    return (
      note !== (initialRecord.text || '') ||
      Boolean(photoFile) ||
      photoData !== (initialRecord.image || null) ||
      audioData !== (initialRecord.audio || null) ||
      currTags !== origTags
    );
  };

  const handleClose = () => {
    if (isDirty()) {
      onRequestConfirm({
        title: t('closeBtn'),
        message: t('confirmDiscardChanges'),
        confirmLabel: t('closeBtn'),
        danger: true,
        onConfirm: () => {
          stopVoiceHardware();
          onCancel();
        },
      });
      return;
    }
    stopVoiceHardware();
    onCancel();
  };

  const handlePhotoChange = (event) => {
    const file = event.target.files?.[0] || null;
    if (photoPreviewURL) URL.revokeObjectURL(photoPreviewURL);
    setPhotoFile(file);
    setPhotoPreviewURL(file ? URL.createObjectURL(file) : null);
    if (file) setPhotoData(null);
    setLocalError('');
  };

  const handleRemovePhoto = () => {
    if (photoPreviewURL) URL.revokeObjectURL(photoPreviewURL);
    setPhotoFile(null);
    setPhotoPreviewURL(null);
    setPhotoData(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Before (维修前) and After (维修后) are mutually exclusive
  const toggleTag = (tag) => {
    setTags((prev) => {
      if (prev.includes(tag)) {
        return prev.filter((item) => item !== tag);
      }
      const cleaned =
        tag === '维修前'
          ? prev.filter((item) => item !== '维修后')
          : tag === '维修后'
            ? prev.filter((item) => item !== '维修前')
            : prev;
      return [...cleaned, tag];
    });
  };

  const toggleVoice = () => {
    if (recorderRef.current?.state === 'recording') {
      recorderRef.current.stop();
      try {
        recognitionRef.current?.stop();
      } catch (_) {
        // ignore
      }
      clearTimeout(maxTimerRef.current);
      setIsRecording(false);
      return;
    }
    if (startingVoiceRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setRecState(t('recordingUnavailable'));
      return;
    }

    startingVoiceRef.current = true;
    baseNoteRef.current = noteRef.current || '';

    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        startingVoiceRef.current = false;
        if (!mountedRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        chunksRef.current = [];
        const recorder = new MediaRecorder(stream);
        recorderRef.current = recorder;

        recorder.ondataavailable = (e) => chunksRef.current.push(e.data);
        recorder.onstop = async () => {
          clearInterval(timerRef.current);
          clearTimeout(maxTimerRef.current);
          stream.getTracks().forEach((track) => track.stop());
          if (streamRef.current === stream) streamRef.current = null;
          if (!mountedRef.current) return;
          const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
          const blob = new Blob(chunksRef.current, { type: recorder.mimeType });
          if (blob.size > MAX_AUDIO_BYTES) {
            setIsRecording(false);
            setRecState(t('maxLimitReached'));
            return;
          }
          const dataUrl = await readFileAsDataURL(blob);
          if (!mountedRef.current) return;
          setAudioData(dataUrl);
          setIsRecording(false);
          setRecState(t('audioReady'));
        };

        recorder.start();
        setIsRecording(true);
        const started = Date.now();
        timerRef.current = setInterval(() => {
          setRecState(
            t('recordingSeconds', { seconds: Math.floor((Date.now() - started) / 1000) })
          );
        }, 500);
        maxTimerRef.current = setTimeout(() => {
          if (recorderRef.current?.state === 'recording') {
            recorderRef.current.stop();
            try {
              recognitionRef.current?.stop();
            } catch (_) {
              // ignore
            }
            setRecState(t('maxLimitReached'));
          }
        }, 300000);

        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SR) {
          setRecState(t('speechPrivacyNotice'));
          const recognition = new SR();
          recognitionRef.current = recognition;
          recognition.lang = lang === 'zh' ? 'zh-CN' : 'en-US';
          recognition.interimResults = true;
          recognition.continuous = true;
          recognition.onresult = (e) => {
            let spoken = '';
            for (let i = 0; i < e.results.length; i++) {
              spoken += e.results[i][0].transcript;
            }
            const base = baseNoteRef.current;
            if (!base) {
              setNote(spoken);
            } else if (!spoken) {
              setNote(base);
            } else {
              const sep = /\s$/.test(base) ? '' : '\n';
              setNote(`${base}${sep}${spoken}`);
            }
          };
          try {
            recognition.start();
          } catch (_) {
            // keep audio recording even if transcription fails offline
          }
        } else {
          setRecState(t('speechUnavailable'));
        }
        navigator.vibrate?.(40);
      })
      .catch(() => {
        startingVoiceRef.current = false;
        if (mountedRef.current) setRecState(t('micUnavailable'));
      });
  };

  const handleSave = async () => {
    const hasImage = Boolean(photoFile || photoData);
    if (!note.trim() && !hasImage && !audioData) {
      setLocalError(t('emptyEntryError'));
      return;
    }
    setSaving(true);
    setLocalError('');
    try {
      const image = photoFile ? await compressImage(photoFile, lang) : photoData;
      const ok = await onSave({
        id: initialRecord?.id || null,
        text: note,
        image,
        audio: audioData,
        gps,
        tags,
        watermark_enabled: photoWatermarkEnabled,
        watermark_text: photoWatermarkText.trim(),
      });
      if (!ok) {
        setSaving(false);
      }
    } catch (e) {
      setLocalError(`${t('recordFailed')}: ${e.message}`);
      setSaving(false);
    }
  };

  const previewSrc = photoPreviewURL || photoData;
  const displayError = localError || saveError;

  const liveWatermarkText = buildWatermarkText({
    record: {
      time: createdAt,
      gps,
      customer: currentJob?.customer,
      site: currentJob?.site,
      equipment: currentJob?.equipment,
      watermark_text: photoWatermarkText,
    },
    job: currentJob,
    settings: wmSettings,
    includeSite: true,
    lang,
  });

  const quickWatermarkChips = [
    currentJob?.customer,
    currentJob?.site,
    currentJob?.job_number ? `#${currentJob.job_number}` : '',
    currentJob?.equipment?.id,
  ].filter(Boolean);

  const handleDownloadWatermarked = async () => {
    if (!previewSrc) return;
    try {
      const url = await renderWatermarkedPhotoDataUrl(
        previewSrc,
        photoWatermarkEnabled ? liveWatermarkText : '',
        wmSettings
      );
      const filename = `sitemark-photo-${Date.now()}.jpg`;
      if (isNativePlatform()) {
        const res = await fetch(url);
        const bytes = new Uint8Array(await res.arrayBuffer());
        await saveNativeFile({ filename, bytes, title: filename });
        return;
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
    } catch (e) {
      setLocalError(e.message);
    }
  };

  const gpsSummary = gps
    ? t('gpsStatusAttached', {
        meters: gps.accuracy != null ? Math.round(gps.accuracy) : '?',
      })
    : gpsAcquiring
      ? t('gpsStatusPending')
      : t('gpsOff');

  return (
    <div className="editor-fullscreen">
      <header className="top-app-bar editor-app-bar">
        <button
          type="button"
          className="icon-btn"
          aria-label={t('closeBtn')}
          onClick={handleClose}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
        <div className="header-title">
          <h1>{isEditing ? t('editEntryTitle') : t('newEntryTitle')}</h1>
        </div>
        <button
          type="button"
          className="editor-top-save"
          disabled={saving}
          onClick={handleSave}
        >
          {saving ? t('savingBtn') : t('saveBtn')}
        </button>
      </header>

      <main className="editor-body">
        <div className="editor-context-bar">
          <span>
            <time dateTime={createdAt}>{timeLabel(createdAt, lang)}</time>
          </span>
          <span className="meta-pill">{gpsSummary}</span>
        </div>

        {displayError && (
          <div className="error" role="alert">
            {displayError}
          </div>
        )}

        {/* Voice primary (easiest with gloves), Photo secondary */}
        <div className="capture-grid editor-capture-grid">
          <button
            type="button"
            className={`big voice-btn${isRecording ? ' recording' : ''}`}
            onClick={toggleVoice}
          >
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
            </svg>
            <span>{isRecording ? t('stopRecording') : t('tapToTalk')}</span>
          </button>

          <label className="big photo-control secondary">
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 7h4l2-3h6l2 3h4v14H3z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
            <span>{t('photoBtn')}</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoChange}
            />
          </label>
        </div>

        {recState && (
          <div className="status" role="status">
            {recState}
          </div>
        )}

        {previewSrc && (
          <div className="watermark-editor-card">
            <div className="water">
              <img src={previewSrc} alt={t('photoAltSelected')} />
              {photoWatermarkEnabled && (
                <span
                  className={`stamp ${wmSettings.position}`}
                  style={{ opacity: wmSettings.opacity }}
                >
                  {liveWatermarkText}
                </span>
              )}
            </div>

            <label className="m3-switch-row">
              <span className="m3-switch-copy">
                <span className="m3-switch-title">{t('photoWatermarkToggle')}</span>
              </span>
              <span className="m3-switch">
                <input
                  type="checkbox"
                  checked={photoWatermarkEnabled}
                  onChange={(e) => setPhotoWatermarkEnabled(e.target.checked)}
                />
                <span className="m3-switch-track" aria-hidden="true" />
              </span>
            </label>

            {photoWatermarkEnabled && (
              <>
                <label className="field-label">
                  {t('watermarkCustomLabel')}
                  <input
                    value={photoWatermarkText}
                    onChange={(e) => setPhotoWatermarkText(e.target.value)}
                    placeholder={t('watermarkCustomPlaceholder')}
                  />
                </label>
                {quickWatermarkChips.length > 0 && (
                  <div className="chip-strip">
                    {quickWatermarkChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        className="assist-chip"
                        onClick={() =>
                          setPhotoWatermarkText((prev) =>
                            prev.trim() ? `${prev.trim()} · ${chip}` : chip
                          )
                        }
                      >
                        + {chip}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            <div className="worklog-toolbar-actions" style={{ borderBottom: 0, paddingBottom: 0, marginTop: 8 }}>
              {photoWatermarkEnabled && (
                <button
                  type="button"
                  className="tonal-action-btn"
                  onClick={handleDownloadWatermarked}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                  </svg>
                  <span>{t('downloadWatermarkedPhotoBtn')}</span>
                </button>
              )}
              <button
                type="button"
                className="secondary"
                onClick={handleRemovePhoto}
              >
                {t('removePhotoBtn')}
              </button>
            </div>
          </div>
        )}

        {audioData && (
          <div className="card">
            <audio controls src={audioData} style={{ width: '100%' }} />
          </div>
        )}

        <textarea
          className="note-input editor-note"
          rows={6}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('notePlaceholder')}
        />

        <div>
          <strong>{t('tagsLabel')}</strong>
          <div className="tags-row editor-tags">
            {TAG_KEYS.map((tag) => {
              const checked = tags.includes(tag);
              return (
                <label key={tag} className={`tag${checked ? ' checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleTag(tag)}
                  />
                  {tagLabel(tag, lang)}
                </label>
              );
            })}
          </div>
        </div>

        <div className="editor-footer">
          <button
            type="button"
            className="big editor-save-btn"
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? t('savingBtn') : t('saveEntryBtn')}
          </button>
          {isEditing && onDelete && (
            <button
              type="button"
              className="danger full-width"
              onClick={() => onDelete(initialRecord.id)}
            >
              {t('deleteBtn')}
            </button>
          )}
        </div>
      </main>
    </div>
  );
}
