import { createTranslator } from './i18n.js';

function dedupeById(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function sanitizeGps(gps) {
  if (!gps || typeof gps !== 'object') return null;
  const lat = Number(gps.lat);
  const lng = Number(gps.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { ...gps, lat, lng };
}

function normalizeRecord(rec) {
  return {
    ...rec,
    time: typeof rec.time === 'string' ? rec.time : '',
    text: typeof rec.text === 'string' ? rec.text : '',
    tags: Array.isArray(rec.tags) ? rec.tags.map(String) : [],
    gps: sanitizeGps(rec.gps),
  };
}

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
    if (
      !rec ||
      typeof rec !== 'object' ||
      typeof rec.id !== 'string' ||
      !rec.id ||
      (rec.job_id !== undefined && rec.job_id !== null && typeof rec.job_id !== 'string')
    ) {
      throw new Error(t('backupInvalidRecord'));
    }
  }
  const rawTrash = Array.isArray(parsed.trash) ? parsed.trash : [];
  for (const item of rawTrash) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id) {
      throw new Error(t('backupInvalidRecord'));
    }
  }
  const jobs = dedupeById(parsed.jobs);
  const records = dedupeById(parsed.records).map(normalizeRecord);
  const recordIds = new Set(records.map((r) => r.id));
  const trash = dedupeById(rawTrash)
    .filter((item) => !recordIds.has(item.id))
    .map(normalizeRecord);

  return {
    jobs,
    records,
    trash,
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
