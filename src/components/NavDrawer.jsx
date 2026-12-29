import { useEffect } from 'react';
import { createTranslator } from '../lib/i18n.js';
import { BrandLockup } from './BrandMark.jsx';

export default function NavDrawer({
  open,
  activeView,
  tabs,
  trashCount = 0,
  lang = 'en',
  onSelectView,
  onClose,
}) {
  const t = createTranslator(lang);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleSelect = (view) => {
    onSelectView(view);
    onClose();
  };

  return (
    <>
      <div
        className={`drawer-scrim${open ? ' open' : ''}`}
        aria-hidden="true"
        onClick={onClose}
      />
      <aside
        className={`nav-drawer${open ? ' open' : ''}`}
        aria-label={t('menuLabel')}
        aria-hidden={!open}
      >
        <div className="drawer-header">
          <BrandLockup
            size={32}
            subtitle={lang === 'zh' ? '现场日志 · v0.1.0' : 'Field Log · v0.1.0'}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label={t('closeMenu')}
            onClick={onClose}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <nav className="drawer-list">
          <button
            type="button"
            className={`drawer-item${activeView === 'home' ? ' active' : ''}`}
            aria-current={activeView === 'home' ? 'page' : undefined}
            onClick={() => handleSelect('home')}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 9.5 12 3l9 6.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
            </svg>
            <span>{t('navHome')}</span>
          </button>

          {tabs.map(([key, label, icon]) => (
            <button
              key={key}
              type="button"
              className={`drawer-item${activeView === key ? ' active' : ''}`}
              aria-current={activeView === key ? 'page' : undefined}
              onClick={() => handleSelect(key)}
            >
              {icon}
              <span>{label}</span>
            </button>
          ))}

          <hr className="drawer-divider" />

          <button
            type="button"
            className={`drawer-item${activeView === 'trash' ? ' active' : ''}`}
            aria-current={activeView === 'trash' ? 'page' : undefined}
            onClick={() => handleSelect('trash')}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 11v6M14 11v6" />
            </svg>
            <span>
              {t('recycleBinTitle')}
              {trashCount > 0 ? ` (${trashCount})` : ''}
            </span>
          </button>

          <button
            type="button"
            className={`drawer-item${activeView === 'settings' ? ' active' : ''}`}
            aria-current={activeView === 'settings' ? 'page' : undefined}
            onClick={() => handleSelect('settings')}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.41 1.1H21a2 2 0 1 1 0 4h-.09c-.64.08-1.15.5-1.41 1.1z" />
            </svg>
            <span>{t('settingsTitle')}</span>
          </button>
        </nav>
      </aside>
    </>
  );
}
