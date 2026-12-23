import { equipmentLabel } from '../lib/format.js';
import { createTranslator } from '../lib/i18n.js';

export default function JobsView({
  jobs,
  records,
  currentJobId,
  lang = 'en',
  onSelectJob,
  onNewJob,
  onStartWorkLog,
  onLoadSample,
}) {
  const t = createTranslator(lang);

  return (
    <section className="card">
      <h2>{t('jobsTitle')}</h2>
      <div>
        {jobs.length === 0 && <p className="muted-line">{t('noJobs')}</p>}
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

      <div className="row" style={{ marginTop: 14 }}>
        <button type="button" className="big" onClick={onNewJob}>
          {t('newJobBtn')}
        </button>
        {jobs.length > 0 && (
          <button type="button" className="big secondary" onClick={onStartWorkLog}>
            {t('openWorkLogBtn')}
          </button>
        )}
      </div>
      <div className="row">
        <button type="button" className="secondary" onClick={onLoadSample}>
          {t('loadSampleBtn')}
        </button>
      </div>
    </section>
  );
}
