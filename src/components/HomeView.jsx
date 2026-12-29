import { useEffect, useMemo, useRef, useState } from 'react';
import { generateWorkLog } from '../lib/extraction.js';
import { equipmentLabel } from '../lib/format.js';
import { createTranslator } from '../lib/i18n.js';
import { BrandLockup } from './BrandMark.jsx';

function formatJobLabel(job) {
  if (!job) return '';
  return (
    [job.customer, job.site, equipmentLabel(job.equipment)]
      .filter(Boolean)
      .join(' • ') || job.date
  );
}

export default function HomeView({
  jobs,
  records,
  log = null,
  currentJobId,
  profiles = [],
  activeProfile = null,
  lang = 'en',
  isOnline = true,
  syncLabel = null,
  onOpenMenu,
  onSelectProfile,
  onSwitchJob,
  onNewJob,
  onNewEntry,
  onStartWorkLog,
  onOpenJobs,
  onOpenGallery,
  onOpenExport,
  onOpenSettings,
  onLoadSample,
  onSwitchLang,
}) {
  const t = createTranslator(lang);
  const photoInputRef = useRef(null);
  const contextRef = useRef(null);
  const [openMenu, setOpenMenu] = useState(null); // 'profile' | 'workspace' | null

  const hasJobs = jobs.length > 0;
  const activeJob = hasJobs
    ? jobs.find((j) => j.id === currentJobId) || jobs[0]
    : null;
  const activeWorkspaceLabel = activeJob
    ? formatJobLabel(activeJob)
    : t('launcherTodayNewWorkspace');

  const activeRecords = useMemo(
    () => (activeJob ? records.filter((r) => r.job_id === activeJob.id) : []),
    [activeJob, records]
  );

  const totalPhotosCount = useMemo(
    () => records.filter((r) => Boolean(r.image)).length,
    [records]
  );

  const needsConfirmCount = useMemo(() => {
    if (!activeRecords.length) return 0;
    const generated = generateWorkLog(activeRecords);
    return (generated.needs_confirmation || []).length;
  }, [activeRecords]);

  const isConfirmed = Boolean(log?.confirmed && log?.job_id === activeJob?.id);

  const exportSubText = !activeRecords.length
    ? t('launcherTileExportSub')
    : isConfirmed
      ? t('homeStatusConfirmed')
      : needsConfirmCount > 0
        ? t('homeStatusConfirm', { count: needsConfirmCount })
        : t('launcherTileExportSub');

  const exportSubTone = !activeRecords.length
    ? 'neutral'
    : isConfirmed
      ? 'ok'
      : needsConfirmCount > 0
        ? 'warn'
        : 'neutral';

  const workLogSubText = t('landingEntryCount', {
    count: activeRecords.length,
    unit: t(activeRecords.length === 1 ? 'unitEntryOne' : 'unitEntryMany'),
  });

  useEffect(() => {
    if (!openMenu) return undefined;
    const handlePointerDown = (e) => {
      if (contextRef.current && !contextRef.current.contains(e.target)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const handlePhotoPicked = (e) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (file && onNewEntry) {
      onNewEntry({ mode: 'photo', photoFile: file });
    }
  };

  const pillStatusText = syncLabel || (isOnline ? t('offlineReadyPill') : t('offline'));

  return (
    <div className="fn-shell">
      <header className="fn-header">
        <div className="fn-header-left">
          <button
            type="button"
            className="fn-menu-btn"
            aria-label={t('menuLabel')}
            onClick={onOpenMenu}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7h16M4 12h12M4 17h16" />
            </svg>
          </button>

          <div
            className={`fn-ready-pill${isOnline ? '' : ' is-offline'}`}
            role="status"
          >
            <span className="fn-ready-dot" aria-hidden="true" />
            <span>{pillStatusText}</span>
          </div>

          {onSwitchLang && (
            <button
              type="button"
              className="fn-lang-btn"
              onClick={onSwitchLang}
            >
              {t('landingSwitchLang')}
            </button>
          )}
        </div>

        <div className="fn-header-right">
          <BrandLockup size={28} compact />
        </div>
      </header>

      <div className="fn-launcher-main">
        {/* Centered Context Pills: Work Profile + Active Workspace */}
        <div className="fn-context-stack" ref={contextRef}>
          {activeProfile && (
            <div className="fn-dropdown-anchor">
              <button
                type="button"
                className="fn-profile-pill"
                aria-expanded={openMenu === 'profile'}
                onClick={() =>
                  setOpenMenu((prev) => (prev === 'profile' ? null : 'profile'))
                }
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" className="fn-pill-icon">
                  <path d="M12 2a4 4 0 0 1 4 4v2a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4z" />
                  <path d="M4 20c0-4 3.6-6 8-6s8 2 8 6" />
                </svg>
                <span className="fn-pill-text">
                  {activeProfile.name}
                  {activeProfile.org ? ` — ${activeProfile.org}` : ''}
                </span>
                <svg viewBox="0 0 20 20" aria-hidden="true" className="fn-pill-chev">
                  <path d="M6 8l4 4 4-4" />
                </svg>
              </button>

              {openMenu === 'profile' && (
                <div className="fn-dropdown" role="menu">
                  <div className="fn-dropdown-head">
                    <span>{t('launcherProfileMenuTitle')}</span>
                    <button
                      type="button"
                      className="fn-dropdown-manage"
                      onClick={() => {
                        setOpenMenu(null);
                        onOpenSettings?.();
                      }}
                    >
                      {t('launcherManageBtn')}
                    </button>
                  </div>
                  <div className="fn-dropdown-list">
                    {profiles.map((p) => {
                      const isActive = p.id === activeProfile.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          role="menuitem"
                          className={`fn-dropdown-item${isActive ? ' is-active-accent' : ''}`}
                          onClick={() => {
                            setOpenMenu(null);
                            if (!isActive) onSelectProfile?.(p.id);
                          }}
                        >
                          <span className="fn-dropdown-item-label">
                            {p.name}
                            {p.org ? ` — ${p.org}` : ''}
                          </span>
                          {isActive && <span className="fn-active-dot-accent" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="fn-dropdown-anchor">
            <button
              type="button"
              className="fn-workspace-pill"
              aria-expanded={openMenu === 'workspace'}
              onClick={() =>
                setOpenMenu((prev) => (prev === 'workspace' ? null : 'workspace'))
              }
            >
              <span className="fn-workspace-dot" aria-hidden="true" />
              <span className="fn-pill-text">{activeWorkspaceLabel}</span>
              <svg viewBox="0 0 20 20" aria-hidden="true" className="fn-pill-chev">
                <path d="M6 8l4 4 4-4" />
              </svg>
            </button>

            {openMenu === 'workspace' && (
              <div className="fn-dropdown" role="menu">
                <div className="fn-dropdown-head">
                  <span>{t('launcherWorkspaceMenuTitle')}</span>
                  <button
                    type="button"
                    className="fn-dropdown-manage"
                    onClick={() => {
                      setOpenMenu(null);
                      onNewJob?.();
                    }}
                  >
                    + {t('landingNewJobShort')}
                  </button>
                </div>

                {hasJobs ? (
                  <div className="fn-dropdown-list">
                    {jobs.slice(0, 6).map((j) => {
                      const isActive = activeJob && j.id === activeJob.id;
                      const count = records.filter((r) => r.job_id === j.id).length;
                      return (
                        <button
                          key={j.id}
                          type="button"
                          role="menuitem"
                          className={`fn-dropdown-item${isActive ? ' is-active' : ''}`}
                          onClick={() => {
                            setOpenMenu(null);
                            if (!isActive) onSwitchJob?.(j.id);
                          }}
                        >
                          <span className="fn-dropdown-item-label">
                            {formatJobLabel(j)}
                          </span>
                          <span className={`fn-dropdown-code${isActive ? ' is-active' : ''}`}>
                            {j.job_number || count}
                          </span>
                        </button>
                      );
                    })}
                    <hr className="fn-dropdown-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="fn-dropdown-footer-btn"
                      onClick={() => {
                        setOpenMenu(null);
                        onOpenJobs?.();
                      }}
                    >
                      {t('launcherAllJobsLink', { count: jobs.length })}
                    </button>
                  </div>
                ) : (
                  <div className="fn-dropdown-list">
                    <button
                      type="button"
                      role="menuitem"
                      className="fn-dropdown-item"
                      onClick={() => {
                        setOpenMenu(null);
                        onNewJob?.();
                      }}
                    >
                      <span className="fn-dropdown-item-label">
                        + {t('landingStartFirstBtn')}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="fn-dropdown-item"
                      onClick={() => {
                        setOpenMenu(null);
                        onLoadSample?.();
                      }}
                    >
                      <span className="fn-dropdown-item-label">
                        {t('landingTrySampleBtn')}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="fn-hidden-file"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handlePhotoPicked}
        />

        {/* Spacious 2×2 Glove-Friendly Square Launcher Grid */}
        <div className="fn-grid">
          {/* 1. Snap Photo */}
          <button
            type="button"
            className="fn-tile"
            onClick={() => photoInputRef.current?.click()}
          >
            <span className="fn-tile-icon fn-icon-accent" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </span>
            <div className="fn-tile-copy">
              <span className="fn-tile-title">{t('homeCapturePhoto')}</span>
              <span className="fn-tile-sub">{t('launcherTilePhotoSub')}</span>
            </div>
          </button>

          {/* 2. Voice Note */}
          <button
            type="button"
            className="fn-tile"
            onClick={() => onNewEntry?.('voice')}
          >
            <span className="fn-tile-icon fn-icon-accent" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <rect x="9" y="2" width="6" height="11" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" />
              </svg>
            </span>
            <div className="fn-tile-copy">
              <span className="fn-tile-title">{t('launcherTileVoice')}</span>
              <span className="fn-tile-sub">{t('launcherTileVoiceSub')}</span>
            </div>
          </button>

          {/* 3. Work Log (Dashboard) */}
          <button
            type="button"
            className="fn-tile"
            onClick={hasJobs ? onStartWorkLog : onOpenJobs}
          >
            <span className="fn-tile-icon fn-icon-accent" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <rect x="3" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="3" y="14" width="7" height="7" rx="1.5" />
                <rect x="14" y="14" width="7" height="7" rx="1.5" />
              </svg>
            </span>
            <div className="fn-tile-copy">
              <span className="fn-tile-title">{t('tabWorkLog')}</span>
              <span className="fn-tile-sub">{workLogSubText}</span>
            </div>
          </button>

          {/* 4. Export & Report */}
          <button
            type="button"
            className="fn-tile"
            onClick={onOpenExport}
          >
            <span className="fn-tile-icon fn-icon-accent" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
            </span>
            <div className="fn-tile-copy">
              <span className="fn-tile-title">{t('tabExportShort')}</span>
              <span className={`fn-tile-sub tone-${exportSubTone}`}>
                {exportSubTone === 'warn' && (
                  <svg viewBox="0 0 24 24" className="fn-warn-icon" aria-hidden="true">
                    <circle cx="12" cy="12" r="9.5" />
                    <path d="M12 7.5v5.5M12 16.5h.01" />
                  </svg>
                )}
                <span>{exportSubText}</span>
              </span>
            </div>
          </button>
        </div>

        {/* Subtle Bottom Utility Links */}
        <div className="fn-footer">
          <div className="fn-footer-pills">
            <button
              type="button"
              className="fn-quick-note-pill"
              onClick={() => onNewEntry?.('note')}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
              <span>{t('launcherWriteNoteLink')}</span>
            </button>

            {onOpenGallery && (
              <button
                type="button"
                className="fn-quick-note-pill"
                onClick={onOpenGallery}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <polyline points="21 15 16 10 5 21" />
                </svg>
                <span>{t('launcherGalleryPill', { count: totalPhotosCount })}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            className="fn-bottom-link"
            onClick={hasJobs ? onOpenSettings : onLoadSample}
          >
            {hasJobs ? t('launcherConfigProfilesLink') : `${t('landingTrySampleBtn')} →`}
          </button>
        </div>
      </div>
    </div>
  );
}
