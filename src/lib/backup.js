import { createTranslator } from './i18n.js';

export function validateBackup(parsed, lang = 'en') {
  const t = createTranslator(lang);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(t('backupInvalidFormat'));
  }
  if (!Array.isArray(parsed.jobs) || !Array.isArray(parsed.records)) {
    throw new Error(t('backupMissingLists'));
  }
  for (const job of parsed.jobs) {
    if (!job || typeof job !== 'object' || typeof job.id !== 'string' || !job.id) {
      throw new Error(t('backupInvalidJob'));
    }
  }
  for (const rec of parsed.records) {
    if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || !rec.id) {
      throw new Error(t('backupInvalidRecord'));
    }
  }
  return {
    jobs: parsed.jobs,
    records: parsed.records,
    trash: Array.isArray(parsed.trash) ? parsed.trash : [],
    log: parsed.log && typeof parsed.log === 'object' ? parsed.log : null,
    settings:
      parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
  };
}

export function mergeBackup(currentState, backup) {
  const existingJobIds = new Set(currentState.jobs.map((j) => j.id));
  const existingRecordIds = new Set(currentState.records.map((r) => r.id));

  const newJobs = backup.jobs.filter((j) => !existingJobIds.has(j.id));
  const newRecords = backup.records.filter((r) => !existingRecordIds.has(r.id));

  const existingTrashIds = new Set((currentState.trash || []).map((r) => r.id));
  const newTrash = (backup.trash || []).filter(
    (r) => !existingTrashIds.has(r.id) && !existingRecordIds.has(r.id)
  );

  const jobs = [...currentState.jobs, ...newJobs];
  const records = [...currentState.records, ...newRecords];
  const trash = [...(currentState.trash || []), ...newTrash];
  const currentJobId = currentState.currentJobId || jobs[0]?.id || null;

  return {
    state: {
      ...currentState,
      jobs,
      records,
      trash,
      currentJobId,
      watermark: currentState.watermark || backup.settings.watermark || null,
    },
    addedJobs: newJobs.length,
    addedRecords: newRecords.length,
    skippedJobs: backup.jobs.length - newJobs.length,
    skippedRecords: backup.records.length - newRecords.length,
  };
}

export function replaceWithBackup(backup) {
  const currentJobId =
    backup.settings.currentJobId &&
    backup.jobs.some((j) => j.id === backup.settings.currentJobId)
      ? backup.settings.currentJobId
      : backup.jobs[0]?.id || null;

  return {
    state: {
      jobs: backup.jobs,
      records: backup.records,
      trash: backup.trash || [],
      log: backup.log,
      currentJobId,
      watermark: backup.settings.watermark || null,
    },
    addedJobs: backup.jobs.length,
    addedRecords: backup.records.length,
    skippedJobs: 0,
    skippedRecords: 0,
  };
}
