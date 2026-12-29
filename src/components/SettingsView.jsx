import { useEffect, useRef, useState } from 'react';
import { createTranslator } from '../lib/i18n.js';
import { validateBackup } from '../lib/backup.js';
import {
  signInWithCompanySSO,
  signInWithEmailOtp,
  signInWithOAuth,
  verifyEmailOtp,
} from '../lib/auth/authClient.js';
import {
  acceptOrgInvite,
  createApiKey,
  createOrganization,
  createWebhook,
  deleteWebhook,
  inviteOrgMember,
  listApiKeys,
  listMyOrganizations,
  listOrgReportsForReview,
  listWebhooks,
  reviewOrgReport,
  revokeApiKey,
  sendTestWebhook,
} from '../lib/org/orgClient.js';
import { SUPPORTED_WEBHOOK_EVENTS } from '../lib/integrations/enterpriseAdapters.js';

export default function SettingsView({
  lang = 'en',
  highContrast = false,
  theme = 'ocean',
  defaultOwner = '',
  profiles = [],
  activeProfileId = '',
  recordsCount = 0,
  onChangeLang,
  onToggleHighContrast,
  onSelectTheme,
  onChangeDefaultOwner,
  onSelectProfile,
  onAddProfile,
  onDeleteProfile,
  onDownloadBackup,
  onRestoreBackup,
  onClearData,
  onRequestConfirm,
  cloudConfigured = false,
  session = null,
  syncStatus = null,
  activeOrgId = null,
  onSelectOrg,
  onSyncNow,
  onSignOut,
}) {
  const t = createTranslator(lang);
  const fileInputRef = useRef(null);
  const [pendingBackup, setPendingBackup] = useState(null);
  const [restoreMsg, setRestoreMsg] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const [addingProfile, setAddingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileType, setNewProfileType] = useState('company');
  const [newProfileOrg, setNewProfileOrg] = useState('');
  const [newProfileOwner, setNewProfileOwner] = useState('');
  const [confirmClearChecked, setConfirmClearChecked] = useState(false);
  const [authEmail, setAuthEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [ssoDomain, setSsoDomain] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // Phase 2 & 3 company state (only loaded when signed in)
  const [orgs, setOrgs] = useState([]);
  const [orgName, setOrgName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('technician');
  const [inviteToken, setInviteToken] = useState('');
  const [createdInviteToken, setCreatedInviteToken] = useState('');
  const [apiKeys, setApiKeys] = useState([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyWriteScope, setNewKeyWriteScope] = useState(false);
  const [createdApiKey, setCreatedApiKey] = useState('');
  const [webhooks, setWebhooks] = useState([]);
  const [newWebhookUrl, setNewWebhookUrl] = useState('');
  const [newWebhookFormat, setNewWebhookFormat] = useState('sitemark');
  const [newWebhookSecret, setNewWebhookSecret] = useState('');
  const [newWebhookEvents, setNewWebhookEvents] = useState(['report.confirmed']);
  const [createdWebhookSecret, setCreatedWebhookSecret] = useState('');
  const [webhookTestMsg, setWebhookTestMsg] = useState('');
  const [testingWebhookId, setTestingWebhookId] = useState(null);
  const [reviewReports, setReviewReports] = useState([]);
  const [orgError, setOrgError] = useState('');

  const activeOrg = orgs.find((o) => o.id === activeOrgId) || null;
  const isOrgAdmin = activeOrg?.role === 'admin';
  const isOrgSupervisor = activeOrg?.role === 'supervisor' || isOrgAdmin;

  useEffect(() => {
    if (!cloudConfigured || !session) {
      setOrgs([]);
      return;
    }
    listMyOrganizations()
      .then(setOrgs)
      .catch(() => {});
  }, [cloudConfigured, session]);

  useEffect(() => {
    if (!cloudConfigured || !session || !activeOrgId) {
      setApiKeys([]);
      setWebhooks([]);
      setReviewReports([]);
      return;
    }
    if (isOrgAdmin) {
      listApiKeys(activeOrgId).then(setApiKeys).catch(() => {});
      listWebhooks(activeOrgId).then(setWebhooks).catch(() => {});
    }
    if (isOrgSupervisor) {
      listOrgReportsForReview(activeOrgId).then(setReviewReports).catch(() => {});
    }
  }, [cloudConfigured, session, activeOrgId, isOrgAdmin, isOrgSupervisor]);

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
      const MAX_BACKUP_BYTES = 200 * 1024 * 1024; // 200 MB (accommodates inline photo/audio backups)
      if (file.size > MAX_BACKUP_BYTES) {
        throw new Error(t('backupInvalidFormat'));
      }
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

  const lightThemeOptions = [
    { id: 'ocean', label: t('themeOcean'), bg: '#f2f5f9', accent: '#005883' },
    { id: 'graphite', label: t('themeGraphite'), bg: '#f4f4f5', accent: '#1e293b' },
    { id: 'emerald', label: t('themeEmerald'), bg: '#f2f7f6', accent: '#0f766e' },
    { id: 'amber', label: t('themeAmber'), bg: '#f7f5f2', accent: '#b45309' },
    { id: 'indigo', label: t('themeIndigo'), bg: '#f4f4fa', accent: '#4338ca' },
    { id: 'crimson', label: t('themeCrimson'), bg: '#faf4f4', accent: '#b91c1c' },
    { id: 'sage', label: t('themeSage'), bg: '#f5f7f2', accent: '#3f6212' },
  ];
  const darkThemeOptions = [
    { id: 'midnight', label: t('themeMidnight'), bg: '#0b1120', accent: '#38bdf8' },
    { id: 'obsidian', label: t('themeObsidian'), bg: '#0e0f12', accent: '#f59e0b' },
    { id: 'forest', label: t('themeForest'), bg: '#0a1412', accent: '#34d399' },
  ];
  const allThemeOptions = [...lightThemeOptions, ...darkThemeOptions];
  const activeThemeOpt =
    allThemeOptions.find((o) => o.id === theme) || lightThemeOptions[0];
  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0];
  const profileTypeLabel = (type) => {
    if (type === 'company') return t('profileTypeCompany');
    if (type === 'job') return t('profileTypeJob');
    return t('profileTypePersonal');
  };

  const submitNewProfile = () => {
    const trimmed = newProfileName.trim();
    if (!trimmed) return;
    onAddProfile?.({
      name: trimmed,
      type: newProfileType,
      org: newProfileOrg.trim(),
      owner: newProfileOwner.trim(),
    });
    setNewProfileName('');
    setNewProfileOrg('');
    setNewProfileOwner('');
    setAddingProfile(false);
  };

  return (
    <>
      <section className="card">
        <h2>{t('settingsTitle')}</h2>

        <label className="field-label">
          {t('languageLabel')}
          <select
            className="settings-select"
            value={lang}
            onChange={(e) => onChangeLang(e.target.value)}
          >
            {options.map(([code, nativeLabel]) => (
              <option key={code} value={code}>
                {nativeLabel}
              </option>
            ))}
          </select>
        </label>

        <label className="field-label" style={{ marginTop: 12 }}>
          {t('themeLabel')}
          <div className="theme-select-wrap">
            <span
              className="theme-dot-inline"
              style={{
                background: `linear-gradient(135deg, ${activeThemeOpt.bg} 50%, ${activeThemeOpt.accent} 50%)`,
              }}
              aria-hidden="true"
            />
            <select
              className="settings-select"
              value={theme}
              onChange={(e) => onSelectTheme?.(e.target.value)}
            >
              <optgroup label={t('themeGroupLight')}>
                {lightThemeOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('themeGroupDark')}>
                {darkThemeOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        </label>
        <p className="muted-line">{t('themeHint')}</p>

        <label
          className="field-label"
          style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14 }}
        >
          <input
            type="checkbox"
            checked={highContrast}
            onChange={(e) => onToggleHighContrast(e.target.checked)}
          />
          <span>{t('highContrastLabel')}</span>
        </label>
        <p className="muted-line">{t('highContrastHint')}</p>

        <label className="field-label" style={{ marginTop: 12 }}>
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

      <section className="card">
        <h3>{t('profilesTitle')}</h3>
        <p className="muted-line">{t('profilesHint')}</p>

        <label className="field-label" style={{ marginTop: 8 }}>
          {t('activeProfileLabel')}
          <select
            className="settings-select"
            value={activeProfile?.id || ''}
            onChange={(e) => onSelectProfile?.(e.target.value)}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({profileTypeLabel(p.type)})
              </option>
            ))}
          </select>
        </label>

        {activeProfile?.org && (
          <p className="muted-line" style={{ marginTop: 6 }}>
            {activeProfile.org}
          </p>
        )}

        {!addingProfile ? (
          <div className="row" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="secondary"
              onClick={() => setAddingProfile(true)}
            >
              + {t('addProfileBtn')}
            </button>
            <button
              type="button"
              className="danger"
              disabled={profiles.length <= 1}
              onClick={() => {
                if (!activeProfile) return;
                onRequestConfirm?.({
                  title: t('deleteProfileBtn'),
                  message: t('confirmDeleteProfile'),
                  confirmLabel: t('deleteProfileBtn'),
                  danger: true,
                  onConfirm: () => onDeleteProfile?.(activeProfile.id),
                });
              }}
            >
              {t('deleteProfileBtn')}
            </button>
          </div>
        ) : (
          <div className="profile-add-box">
            <label className="field-label">
              {t('profileNameLabel')}
              <input
                placeholder={t('profileNamePlaceholder')}
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
              />
            </label>
            <label className="field-label" style={{ marginTop: 10 }}>
              {t('profileTypeLabel')}
              <select
                className="settings-select"
                value={newProfileType}
                onChange={(e) => setNewProfileType(e.target.value)}
              >
                <option value="personal">{t('profileTypePersonal')}</option>
                <option value="company">{t('profileTypeCompany')}</option>
                <option value="job">{t('profileTypeJob')}</option>
              </select>
            </label>
            <label className="field-label" style={{ marginTop: 10 }}>
              {t('profileOrgLabel')}
              <input
                placeholder={t('profileOrgPlaceholder')}
                value={newProfileOrg}
                onChange={(e) => setNewProfileOrg(e.target.value)}
              />
            </label>
            <label className="field-label" style={{ marginTop: 10 }}>
              {t('defaultOwnerLabel')}
              <input
                placeholder={t('ownerPlaceholder')}
                value={newProfileOwner}
                onChange={(e) => setNewProfileOwner(e.target.value)}
              />
            </label>
            <div className="row" style={{ marginTop: 12 }}>
              <button
                type="button"
                disabled={!newProfileName.trim()}
                onClick={submitNewProfile}
              >
                {t('saveBtn')}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setAddingProfile(false)}
              >
                {t('cancelBtn')}
              </button>
            </div>
          </div>
        )}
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
              <div className="row" style={{ marginTop: 10 }}>
                <input
                  placeholder={t('ssoDomainPlaceholder')}
                  value={ssoDomain}
                  onChange={(e) => setSsoDomain(e.target.value)}
                />
                <button
                  type="button"
                  className="secondary"
                  disabled={!ssoDomain.trim() || authBusy}
                  onClick={() =>
                    signInWithCompanySSO(ssoDomain.trim()).catch((e) => setAuthError(e.message))
                  }
                >
                  {t('ssoSignInBtn')}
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

      {cloudConfigured && session && (
        <section className="card">
          <h3>{t('orgSectionTitle')}</h3>
          <label className="field-label">
            {t('activeWorkspaceLabel')}
            <select
              value={activeOrgId || ''}
              onChange={(e) => onSelectOrg?.(e.target.value || null)}
            >
              <option value="">{t('personalWorkspaceOption')}</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.role})
                </option>
              ))}
            </select>
          </label>

          <div className="row" style={{ marginTop: 8 }}>
            <input
              placeholder={t('newOrgPlaceholder')}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
            />
            <button
              type="button"
              className="secondary"
              disabled={!orgName.trim()}
              onClick={async () => {
                setOrgError('');
                try {
                  const created = await createOrganization(orgName);
                  setOrgs((prev) => [...prev, created]);
                  onSelectOrg?.(created.id);
                  setOrgName('');
                } catch (err) {
                  setOrgError(err.message);
                }
              }}
            >
              {t('createOrgBtn')}
            </button>
          </div>

          <div className="row" style={{ marginTop: 8 }}>
            <input
              placeholder={t('acceptInvitePlaceholder')}
              value={inviteToken}
              onChange={(e) => setInviteToken(e.target.value)}
            />
            <button
              type="button"
              className="secondary"
              disabled={!inviteToken.trim()}
              onClick={async () => {
                setOrgError('');
                try {
                  await acceptOrgInvite(inviteToken);
                  setOrgs(await listMyOrganizations());
                  setInviteToken('');
                } catch (err) {
                  setOrgError(err.message);
                }
              }}
            >
              {t('acceptInviteBtn')}
            </button>
          </div>

          {isOrgAdmin && (
            <>
              <h4 style={{ marginTop: 14 }}>{t('inviteMemberTitle')}</h4>
              <div className="row">
                <input
                  type="email"
                  placeholder={t('emailPlaceholder')}
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                />
                <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                  <option value="technician">technician</option>
                  <option value="supervisor">supervisor</option>
                  <option value="admin">admin</option>
                </select>
                <button
                  type="button"
                  className="secondary"
                  disabled={!inviteEmail.trim()}
                  onClick={async () => {
                    setOrgError('');
                    try {
                      const inv = await inviteOrgMember(activeOrgId, inviteEmail, inviteRole);
                      setCreatedInviteToken(inv.token);
                      setInviteEmail('');
                    } catch (err) {
                      setOrgError(err.message);
                    }
                  }}
                >
                  {t('inviteBtn')}
                </button>
              </div>
              {createdInviteToken && (
                <div className="secret-copy-box" role="status">
                  <code>{createdInviteToken}</code>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => navigator.clipboard?.writeText(createdInviteToken).catch(() => {})}
                  >
                    {t('copyNotion').split(' ')[0]}
                  </button>
                </div>
              )}

              <h4 style={{ marginTop: 14 }}>{t('apiKeysTitle')}</h4>
              <div className="inline-stack">
                <div className="inline-field-row">
                  <input
                    placeholder={t('apiKeyNamePlaceholder')}
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                  />
                  <button
                    type="button"
                    className="secondary"
                    disabled={!newKeyName.trim()}
                    onClick={async () => {
                      setOrgError('');
                      try {
                        const scopes = newKeyWriteScope
                          ? ['reports:read', 'jobs:read', 'jobs:write', 'entries:write']
                          : ['reports:read', 'jobs:read'];
                        const { record, plaintextKey } = await createApiKey(
                          activeOrgId,
                          newKeyName,
                          scopes
                        );
                        setApiKeys((prev) => [record, ...prev]);
                        setCreatedApiKey(plaintextKey);
                        setNewKeyName('');
                      } catch (err) {
                        setOrgError(err.message);
                      }
                    }}
                  >
                    {t('createApiKeyBtn')}
                  </button>
                </div>
                <label className="m3-switch-row">
                  <span className="m3-switch-copy">
                    <span className="m3-switch-title">{t('apiKeyWriteScopeLabel')}</span>
                    <span className="m3-switch-sub">{t('apiKeyWriteScopeHint')}</span>
                  </span>
                  <span className="m3-switch">
                    <input
                      type="checkbox"
                      checked={newKeyWriteScope}
                      onChange={(e) => setNewKeyWriteScope(e.target.checked)}
                    />
                    <span className="m3-switch-track" aria-hidden="true" />
                  </span>
                </label>
              </div>
              {createdApiKey && (
                <div className="secret-copy-box" role="status">
                  <div>
                    <div className="m3-list-tile-sub">{t('apiKeyOnceHint')}</div>
                    <code>{createdApiKey}</code>
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => navigator.clipboard?.writeText(createdApiKey).catch(() => {})}
                  >
                    {t('copyNotion').split(' ')[0]}
                  </button>
                </div>
              )}
              {apiKeys.map((k) => (
                <div key={k.id} className="m3-list-tile">
                  <div className="m3-list-tile-main">
                    <span className="m3-list-tile-title">{k.name}</span>
                    <span className="m3-list-tile-sub">
                      {k.key_prefix}…{k.revoked_at ? ` · ${t('revokedLabel')}` : ''}
                    </span>
                  </div>
                  {!k.revoked_at && (
                    <button
                      type="button"
                      className="danger"
                      onClick={async () => {
                        await revokeApiKey(k.id);
                        setApiKeys(await listApiKeys(activeOrgId));
                      }}
                    >
                      {t('revokeBtn')}
                    </button>
                  )}
                </div>
              ))}

              <h4 style={{ marginTop: 14 }}>{t('webhooksTitle')}</h4>
              <div className="inline-stack">
                <input
                  type="url"
                  placeholder="https://company.example/webhook"
                  value={newWebhookUrl}
                  onChange={(e) => setNewWebhookUrl(e.target.value)}
                />
                <div className="inline-field-row">
                  <select
                    value={newWebhookFormat}
                    onChange={(e) => setNewWebhookFormat(e.target.value)}
                  >
                    <option value="sitemark">SiteMark v1 (n8n / Make / Zapier)</option>
                    <option value="teams">Microsoft Teams</option>
                    <option value="slack">Slack</option>
                    <option value="feishu">Feishu / Lark (飞书)</option>
                    <option value="dingtalk">DingTalk (钉钉)</option>
                    <option value="wecom">WeCom (企业微信)</option>
                    <option value="sap_pm">SAP PM</option>
                    <option value="maximo">IBM Maximo</option>
                    <option value="servicenow">ServiceNow</option>
                    <option value="procore">Procore Daily Log</option>
                    <option value="smartsheet">Smartsheet</option>
                  </select>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!newWebhookUrl.trim()}
                    onClick={async () => {
                      setOrgError('');
                      setWebhookTestMsg('');
                      try {
                        const { record, secret } = await createWebhook(
                          activeOrgId,
                          newWebhookUrl,
                          newWebhookFormat,
                          newWebhookEvents,
                          newWebhookSecret
                        );
                        setWebhooks((prev) => [record, ...prev]);
                        setCreatedWebhookSecret(secret);
                        setNewWebhookUrl('');
                        setNewWebhookSecret('');
                      } catch (err) {
                        setOrgError(err.message);
                      }
                    }}
                  >
                    {t('addWebhookBtn')}
                  </button>
                </div>
                {(newWebhookFormat === 'feishu' || newWebhookFormat === 'dingtalk') && (
                  <input
                    placeholder={t('botSecretPlaceholder')}
                    value={newWebhookSecret}
                    onChange={(e) => setNewWebhookSecret(e.target.value)}
                  />
                )}
                <div className="chip-strip">
                  {SUPPORTED_WEBHOOK_EVENTS.map((ev) => {
                    const active = newWebhookEvents.includes(ev);
                    return (
                      <button
                        key={ev}
                        type="button"
                        className="assist-chip"
                        aria-pressed={active}
                        style={
                          active
                            ? {
                                background: 'var(--md-primary-container)',
                                borderColor: 'var(--md-primary)',
                              }
                            : undefined
                        }
                        onClick={() =>
                          setNewWebhookEvents((prev) =>
                            prev.includes(ev)
                              ? prev.length > 1
                                ? prev.filter((x) => x !== ev)
                                : prev
                              : [...prev, ev]
                          )
                        }
                      >
                        {active ? '✓ ' : '+ '}
                        {ev}
                      </button>
                    );
                  })}
                </div>
              </div>
              {webhookTestMsg && (
                <p className="confirmed" role="status">
                  {webhookTestMsg}
                </p>
              )}
              {createdWebhookSecret && (
                <div className="secret-copy-box" role="status">
                  <div>
                    <div className="m3-list-tile-sub">{t('webhookSecretLabel')}</div>
                    <code>{createdWebhookSecret}</code>
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      navigator.clipboard?.writeText(createdWebhookSecret).catch(() => {})
                    }
                  >
                    {t('copyNotion').split(' ')[0]}
                  </button>
                </div>
              )}
              {webhooks.map((wh) => (
                <div key={wh.id} className="m3-list-tile">
                  <div className="m3-list-tile-main">
                    <span className="m3-list-tile-title">{wh.url}</span>
                    <span className="m3-list-tile-sub">
                      {wh.format || 'sitemark'} · {(wh.events || ['report.confirmed']).join(', ')}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    disabled={testingWebhookId === wh.id}
                    onClick={async () => {
                      setOrgError('');
                      setWebhookTestMsg('');
                      setTestingWebhookId(wh.id);
                      try {
                        const res = await sendTestWebhook(wh.id);
                        if (res?.ok) {
                          setWebhookTestMsg(t('webhookTestOk', { status: res.http_status || 200 }));
                        } else {
                          setOrgError(res?.error || t('webhookTestFailed'));
                        }
                      } catch (err) {
                        setOrgError(err.message);
                      } finally {
                        setTestingWebhookId(null);
                      }
                    }}
                  >
                    {testingWebhookId === wh.id ? '…' : t('sendTestBtn')}
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={async () => {
                      await deleteWebhook(wh.id);
                      setWebhooks((prev) => prev.filter((x) => x.id !== wh.id));
                    }}
                  >
                    {t('deleteBtn')}
                  </button>
                </div>
              ))}
            </>
          )}

          {isOrgSupervisor && reviewReports.length > 0 && (
            <>
              <h4 style={{ marginTop: 14 }}>{t('reviewQueueTitle')}</h4>
              {reviewReports.map((rep) => (
                <div key={rep.id} className="need" style={{ marginTop: 6 }}>
                  <strong>
                    v{rep.version} · {rep.confirmed_by || t('unknownJob')} · {rep.review_status}
                  </strong>
                  {rep.review_status === 'pending' && (
                    <div className="row" style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        onClick={async () => {
                          await reviewOrgReport(rep.id, 'approved');
                          setReviewReports(await listOrgReportsForReview(activeOrgId));
                        }}
                      >
                        {t('approveBtn')}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={async () => {
                          await reviewOrgReport(rep.id, 'changes_requested');
                          setReviewReports(await listOrgReportsForReview(activeOrgId));
                        }}
                      >
                        {t('requestChangesBtn')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}

          {orgError && (
            <div className="error" role="alert">
              {orgError}
            </div>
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
