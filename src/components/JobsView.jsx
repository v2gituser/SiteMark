import { equipmentLabel } from '../lib/format.js';
import { createTranslator } from '../lib/i18n.js';
import { BrandMark } from './BrandMark.jsx';

export default function JobsView({
  jobs,
  records,
  currentJobId,
  lang = 'en',
  onSelectJob,
  onNewJob,
  onStartWorkLog,
  onLoadSample,
  onSwitchLang,
}) {
  const t = createTranslator(lang);

  // First-launch / empty state: ultra-clear, zero-instruction landing page
  if (jobs.length === 0) {
    return (
      <section className="card landing-hero">
        <div className="landing-top">
          <div className="landing-brand">
            <BrandMark size={48} className="landing-logo" />
            <div>
              <div className="landing-badge">
                <span className="landing-badge-dot" aria-hidden="true" />
                <span>{t('landingOfflineBadge')}</span>
              </div>
            </div>
          </div>
          {onSwitchLang && (
            <button
              type="button"
              className="landing-lang-btn"
              onClick={onSwitchLang}
            >
              {t('landingSwitchLang')}
            </button>
          )}
        </div>

        <h2 className="landing-title">{t('landingTitle')}</h2>
        <p className="landing-subtitle">{t('landingSubtitle')}</p>

        <ol className="landing-steps">
          <li className="landing-step">
            <span className="landing-step-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                <path d="M12 11v6M9 14h6" />
              </svg>
            </span>
            <div className="landing-step-body">
              <span className="landing-step-title">
                <span className="landing-step-num">1</span>
                {t('landingStep1Title')}
              </span>
              <span className="landing-step-desc">{t('landingStep1Desc')}</span>
            </div>
          </li>

          <li className="landing-step">
            <span className="landing-step-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </span>
            <div className="landing-step-body">
              <span className="landing-step-title">
                <span className="landing-step-num">2</span>
                {t('landingStep2Title')}
              </span>
              <span className="landing-step-desc">{t('landingStep2Desc')}</span>
            </div>
          </li>

          <li className="landing-step">
            <span className="landing-step-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6M9 15l2 2 4-4" />
              </svg>
            </span>
            <div className="landing-step-body">
              <span className="landing-step-title">
                <span className="landing-step-num">3</span>
                {t('landingStep3Title')}
              </span>
              <span className="landing-step-desc">{t('landingStep3Desc')}</span>
            </div>
          </li>
        </ol>

        <div className="landing-actions">
          <button type="button" className="big" onClick={onNewJob}>
            + {t('landingStartFirstBtn')}
          </button>
          <button type="button" className="big secondary" onClick={onLoadSample}>
            {t('landingTrySampleBtn')}
          </button>
        </div>
      </section>
    );
  }

  // Returning user state: action-first home with instant resume + clean job list
  const activeJob = jobs.find((j) => j.id === currentJobId) || jobs[0];
  const activeTitle =
    [activeJob?.date, activeJob?.customer, activeJob?.site, equipmentLabel(activeJob?.equipment)]
      .filter(Boolean)
      .join(' · ') || activeJob?.date;
  const activeCount = activeJob
    ? records.filter((r) => r.job_id === activeJob.id).length
    : 0;

  return (
    <>
      <section className="card home-quick-card">
        <div className="home-quick-label">{t('landingContinueTitle')}</div>
        <div
          role="button"
          tabIndex={0}
          className="record job-item current-job"
          onClick={onStartWorkLog}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onStartWorkLog();
            }
          }}
        >
          <div className="entry-head">
            <b>{activeTitle}</b>
            <span className="entry-chevron" aria-hidden="true">›</span>
          </div>
          <p className="muted-line" style={{ margin: '4px 0 0' }}>
            {t('entriesCount', { count: activeCount })}
          </p>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="big" onClick={onNewJob}>
            + {t('newJobBtn')}
          </button>
          <button type="button" className="big secondary" onClick={onStartWorkLog}>
            {t('openWorkLogBtn')}
          </button>
        </div>
      </section>

      <section className="card">
        <div className="home-list-head">
          <h2>{t('landingRecentJobs')}</h2>
          <button type="button" className="home-sample-link" onClick={onLoadSample}>
            {t('loadSampleBtn')}
          </button>
        </div>

        <div>
          {jobs.map((job) => {
            const count = records.filter((r) => r.job_id === job.id).length;
            const title = [job.date, job.customer, job.site, equipmentLabel(job.equipment)]
              .filter(Boolean)
              .join(' · ');
            const isCurrent = job.id === currentJobId;
            return (
              <div
                key={job.id}
                role="button"
                tabIndex={0}
                className={`record job-item${isCurrent ? ' current-job' : ''}`}
                onClick={() => onSelectJob(job.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectJob(job.id);
                  }
                }}
              >
                <div className="entry-head">
                  <b>{title || job.date}</b>
                  <span className="entry-chevron" aria-hidden="true">›</span>
                </div>
                <p className="muted-line" style={{ margin: '4px 0 0' }}>
                  {t('entriesCount', { count })}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
