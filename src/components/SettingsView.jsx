import { useRef, useState } from 'react';
import { createTranslator } from '../lib/i18n.js';
import { validateBackup } from '../lib/backup.js';
import {
  signInWithEmailOtp,
  signInWithOAuth,
  verifyEmailOtp,
} from '../lib/auth/authClient.js';

export default function SettingsView({
  lang = 'en',
  highContrast = false,
  defaultOwner = '',
  recordsCount = 0,
  onChangeLang,
  onToggleHighContrast,
  onChangeDefaultOwner,
  onDownloadBackup,
  onRestoreBackup,
  onClearData,
  onRequestConfirm,
  cloudConfigured = false,
  session = null,
  syncStatus = null,
  onSyncNow,
  onSignOut,
}) {
  const t = createTranslator(lang);
  const fileInputRef = useRef(null);
  const [pendingBackup, setPendingBackup] = useState(null);
  const [restoreMsg, setRestoreMsg] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const [confirmClearChecked, setConfirmClearChecked] = useState(false);
  const [authEmail, setAuthEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const options = [
    ['en', 'English'],
    ['zh', '中文'],
  ];

  const handleFileSelected = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setRestoreMsg('');
    setRestoreError('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const valid = validateBackup(parsed, lang);
      setPendingBackup({ fileName: file.name, data: valid });
    } catch (err) {
      setPendingBackup(null);
      setRestoreError(`${t('backupError')}: ${err.message}`);
    }
  };

  const executeRestore = async (mode) => {
    if (!pendingBackup) return;
    const result = await onRestoreBackup(pendingBackup.data, mode);
    if (result?.ok) {
      setRestoreMsg(
        mode === 'merge'
          ? t('mergedMsg', {
              jobs: result.addedJobs,
              records: result.addedRecords,
              skippedJobs: result.skippedJobs,
              skippedRecords: result.skippedRecords,
            })
          : t('replacedMsg', {
              jobs: result.addedJobs,
              records: result.addedRecords,
            })
      );
      setPendingBackup(null);
      setRestoreError('');
    }
  };

  const applyRestore = (mode) => {
    if (!pendingBackup) return;
    if (mode === 'replace' && recordsCount > 0) {
      onRequestConfirm({
        title: t('replaceBtn'),
        message: t('confirmReplaceBackup'),
        confirmLabel: t('replaceBtn'),
        danger: true,
        onConfirm: () => executeRestore('replace'),
      });
      return;
    }
    executeRestore(mode);
  };

  return (
    <>
      <section className="card">
        <h2>{t('settingsTitle')}</h2>
        <h3>{t('languageLabel')}</h3>
        <p className="muted-line">{t('languageHint')}</p>

        <div className="radio-group" role="radiogroup" aria-label={t('languageLabel')}>
          {options.map(([code, nativeLabel]) => {
            const selected = lang === code;
            return (
              <label
                key={code}
                className={`radio-item${selected ? ' selected' : ''}`}
              >
                <input
                  type="radio"
                  name="sitemark-lang"
                  value={code}
                  checked={selected}
                  onChange={() => onChangeLang(code)}
                />
                <span>{nativeLabel}</span>
              </label>
            );
          })}
        </div>
      </section>

      <section className="card">
        <h3>{t('displaySection')}</h3>

        <label
          className="field-label"
          style={{ display: 'flex', alignItems: 'center', gap: 12 }}
        >
          <input
            type="checkbox"
            checked={highContrast}
            onChange={(e) => onToggleHighContrast(e.target.checked)}
          />
          <span>{t('highContrastLabel')}</span>
        </label>
        <p className="muted-line">{t('highContrastHint')}</p>

        <label className="field-label" style={{ marginTop: 14 }}>
          {t('defaultOwnerLabel')}
          <input
            autoComplete="name"
            placeholder={t('ownerPlaceholder')}
            value={defaultOwner}
            onChange={(e) => onChangeDefaultOwner(e.target.value)}
          />
        </label>
        <p className="muted-line">{t('defaultOwnerHint')}</p>
      </section>

      {cloudConfigured && (
        <section className="card">
          <h3>{t('accountSectionTitle')}</h3>
          {session ? (
            <>
              <p className="muted-line">
                {t('accountSignedInAs', { email: session.user?.email || '' })}
              </p>
              {syncStatus?.error && (
                <div className="error" role="alert">
                  {syncStatus.error}
                </div>
              )}
              <div className="row">
                <button
                  type="button"
                  className="secondary"
                  disabled={syncStatus?.state === 'syncing'}
                  onClick={onSyncNow}
                >
                  {syncStatus?.state === 'syncing' ? t('syncSyncing') : t('syncNowBtn')}
                </button>
                <button type="button" className="secondary" onClick={onSignOut}>
                  {t('signOutBtn')}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="muted-line">{t('accountSignedOutHint')}</p>
              <label className="field-label">
                {t('emailLabel')}
                <input
                  type="email"
                  autoComplete="email"
                  placeholder={t('emailPlaceholder')}
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                />
              </label>
              {!otpSent ? (
                <button
                  type="button"
                  disabled={!authEmail.trim() || authBusy}
                  onClick={async () => {
                    setAuthBusy(true);
                    setAuthError('');
                    try {
                      await signInWithEmailOtp(authEmail.trim());
                      setOtpSent(true);
                    } catch (err) {
                      setAuthError(err.message);
                    } finally {
                      setAuthBusy(false);
                    }
                  }}
                >
                  {t('sendOtpBtn')}
                </button>
              ) : (
                <>
                  <p className="confirmed" role="status">
                    {t('otpSentMsg')}
                  </p>
                  <label className="field-label">
                    {t('otpCodeLabel')}
                    <input
                      inputMode="numeric"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={!otpCode.trim() || authBusy}
                    onClick={async () => {
                      setAuthBusy(true);
                      setAuthError('');
                      try {
                        await verifyEmailOtp(authEmail.trim(), otpCode.trim());
                        setOtpSent(false);
                        setOtpCode('');
                      } catch (err) {
                        setAuthError(err.message);
                      } finally {
                        setAuthBusy(false);
                      }
                    }}
                  >
                    {t('verifyOtpBtn')}
                  </button>
                </>
              )}
              <div className="row" style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="secondary"
                  disabled={authBusy}
                  onClick={() => signInWithOAuth('google').catch((e) => setAuthError(e.message))}
                >
                  {t('signInGoogleBtn')}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={authBusy}
                  onClick={() => signInWithOAuth('azure').catch((e) => setAuthError(e.message))}
                >
                  {t('signInMicrosoftBtn')}
                </button>
              </div>
              {authError && (
                <div className="error" role="alert">
                  {authError}
                </div>
              )}
            </>
          )}
        </section>
      )}

      <section className="card">
        <h3>{t('backupTitle')}</h3>
        <div className="row">
          <button type="button" className="secondary" onClick={onDownloadBackup}>
            {t('exportBackupBtn')}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            {t('importBackupBtn')}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={handleFileSelected}
          />
        </div>

        {restoreError && (
          <div className="error" role="alert">
            {restoreError}
          </div>
        )}
        {restoreMsg && (
          <div className="confirmed" role="status">
            {restoreMsg}
          </div>
        )}

        {pendingBackup && (
          <div className="need">
            <strong>{pendingBackup.fileName}</strong>
            <p>
              {t('backupContains', {
                jobs: pendingBackup.data.jobs.length,
                records: pendingBackup.data.records.length,
              })}
            </p>
            <div className="row">
              <button type="button" onClick={() => applyRestore('merge')}>
                {t('mergeBtn')}
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => applyRestore('replace')}
              >
                {t('replaceBtn')}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setPendingBackup(null)}
              >
                {t('cancelBtn')}
              </button>
            </div>
          </div>
        )}
      </section>

      <details className="card danger-zone">
        <summary>{t('dangerZoneTitle')}</summary>
        <p className="muted-line" style={{ marginTop: 10 }}>
          {t('dangerZoneHint')}
        </p>
        <label
          className="field-label"
          style={{ display: 'flex', alignItems: 'center', gap: 10 }}
        >
          <input
            type="checkbox"
            checked={confirmClearChecked}
            onChange={(e) => setConfirmClearChecked(e.target.checked)}
          />
          <span>{t('dangerZoneConfirmCheck')}</span>
        </label>
        <button
          type="button"
          className="danger full-width"
          disabled={!confirmClearChecked}
          onClick={() => {
            onRequestConfirm({
              title: t('clearDataBtn'),
              message: t('confirmClearAll'),
              confirmLabel: t('clearDataBtn'),
              danger: true,
              onConfirm: () => {
                onClearData?.();
                setConfirmClearChecked(false);
              },
            });
          }}
        >
          {t('clearDataBtn')}
        </button>
      </details>

      <section className="card">
        <h3>{t('aboutTitle')}</h3>
        <p className="muted-line">{t('appTitle')} · v0.1.0</p>
        <p className="muted-line">{t('offlineReadyNote')}</p>
      </section>
    </>
  );
}
