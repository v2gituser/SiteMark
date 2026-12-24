/**
 * SiteMark local database v2 (Phase 0).
 *
 * Replaces the single-blob `fieldlog-db/state/main` layout with normalized
 * object stores so records can be synced individually. A separate DB name is
 * used on purpose so v1 (`src/lib/storage.js`) keeps working until the switch.
 *
 * Every syncable row carries:
 *   id, updated_at (ISO, client clock), deleted_at (ISO|null, tombstone),
 *   device_id, owner_id (null until signed in), org_id (null = personal)
 */

export const DB_NAME = 'sitemark-db';
export const DB_VERSION = 1;
export const LEGACY_DB_NAME = 'fieldlog-db';

export const STORES = {
  jobs: 'jobs',
  records: 'records', // includes soft-deleted rows (deleted_at != null) = recycle bin
  media: 'media', // { id, record_id, kind: 'image'|'audio', blob, mime, remote_path, uploaded_at }
  reports: 'reports', // immutable confirmed report versions { id, job_id, version, log, pdf_blob, sha256 }
  outbox: 'outbox', // pending sync ops { seq (auto), entity, entity_id, op, queued_at, attempts }
  meta: 'meta', // key/value: device_id, pull_cursor, schema_migrated_at, settings
};

export function openSiteMarkDB() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.jobs)) {
        const s = db.createObjectStore(STORES.jobs, { keyPath: 'id' });
        s.createIndex('updated_at', 'updated_at');
      }
      if (!db.objectStoreNames.contains(STORES.records)) {
        const s = db.createObjectStore(STORES.records, { keyPath: 'id' });
        s.createIndex('job_id', 'job_id');
        s.createIndex('updated_at', 'updated_at');
        s.createIndex('deleted_at', 'deleted_at');
      }
      if (!db.objectStoreNames.contains(STORES.media)) {
        const s = db.createObjectStore(STORES.media, { keyPath: 'id' });
        s.createIndex('record_id', 'record_id');
        s.createIndex('uploaded_at', 'uploaded_at');
      }
      if (!db.objectStoreNames.contains(STORES.reports)) {
        const s = db.createObjectStore(STORES.reports, { keyPath: 'id' });
        s.createIndex('job_id', 'job_id');
      }
      if (!db.objectStoreNames.contains(STORES.outbox)) {
        db.createObjectStore(STORES.outbox, { keyPath: 'seq', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(STORES.meta)) {
        db.createObjectStore(STORES.meta);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB blocked by another tab'));
  });
}

/** Convert a base64 data URL (v1 photo/audio storage) into a Blob. */
export function dataUrlToBlob(dataUrl) {
  const [header, b64] = String(dataUrl).split(',');
  const mime = header.match(/data:([^;]+)/)?.[1] || 'application/octet-stream';
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Convert a Blob back to a data URL for UI previews and legacy backup export. */
export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Blob read failed'));
    reader.readAsDataURL(blob);
  });
}

/**
 * One-time migration from the v1 single-blob state (`fieldlog-db/state/main`).
 * All writes happen inside ONE readwrite transaction so a failure never
 * half-migrates; the legacy DB is left untouched as a fallback.
 */
export function migrateFromV1(db, legacyState, deviceId) {
  const now = new Date().toISOString();
  const state = legacyState && typeof legacyState === 'object' ? legacyState : {};
  const jobs = Array.isArray(state.jobs) ? state.jobs : [];
  const records = Array.isArray(state.records) ? state.records : [];
  const trash = Array.isArray(state.trash) ? state.trash : [];

  return new Promise((resolve, reject) => {
    const storeNames = [
      STORES.jobs,
      STORES.records,
      STORES.media,
      STORES.outbox,
      STORES.meta,
    ];
    const tx = db.transaction(storeNames, 'readwrite');
    const jobsStore = tx.objectStore(STORES.jobs);
    const recordsStore = tx.objectStore(STORES.records);
    const mediaStore = tx.objectStore(STORES.media);
    const outboxStore = tx.objectStore(STORES.outbox);
    const metaStore = tx.objectStore(STORES.meta);

    for (const job of jobs) {
      if (!job?.id) continue;
      const stamped = {
        ...job,
        updated_at: job.updated_at || job.created || now,
        deleted_at: job.deleted_at ?? null,
        device_id: job.device_id || deviceId,
      };
      jobsStore.put(stamped);
      outboxStore.add({
        entity: STORES.jobs,
        entity_id: stamped.id,
        op: 'upsert',
        queued_at: now,
        attempts: 0,
      });
    }

    const migrateRecord = (rec, deletedAt) => {
      if (!rec?.id) return;
      const mediaRefs = Array.isArray(rec.media) ? [...rec.media] : [];

      if (typeof rec.image === 'string' && rec.image.startsWith('data:')) {
        try {
          const blob = dataUrlToBlob(rec.image);
          const mediaId = `med-img-${rec.id}`;
          mediaStore.put({
            id: mediaId,
            record_id: rec.id,
            kind: 'image',
            blob,
            mime: blob.type,
            remote_path: null,
            uploaded_at: null,
          });
          if (!mediaRefs.some((m) => m.id === mediaId)) {
            mediaRefs.push({ id: mediaId, kind: 'image', path: null });
          }
          outboxStore.add({
            entity: STORES.media,
            entity_id: mediaId,
            op: 'upload',
            queued_at: now,
            attempts: 0,
          });
        } catch (_) {
          // Keep record text even if legacy data URL was corrupted
        }
      }

      if (typeof rec.audio === 'string' && rec.audio.startsWith('data:')) {
        try {
          const blob = dataUrlToBlob(rec.audio);
          const mediaId = `med-aud-${rec.id}`;
          mediaStore.put({
            id: mediaId,
            record_id: rec.id,
            kind: 'audio',
            blob,
            mime: blob.type,
            remote_path: null,
            uploaded_at: null,
          });
          if (!mediaRefs.some((m) => m.id === mediaId)) {
            mediaRefs.push({ id: mediaId, kind: 'audio', path: null });
          }
          outboxStore.add({
            entity: STORES.media,
            entity_id: mediaId,
            op: 'upload',
            queued_at: now,
            attempts: 0,
          });
        } catch (_) {
          // ignore corrupted audio data URL
        }
      }

      const { image: _img, audio: _aud, ...rest } = rec;
      const stamped = {
        ...rest,
        media: mediaRefs,
        updated_at: rec.updated_at || rec.time || now,
        deleted_at: deletedAt ?? null,
        device_id: rec.device_id || deviceId,
      };
      recordsStore.put(stamped);
      outboxStore.add({
        entity: STORES.records,
        entity_id: stamped.id,
        op: 'upsert',
        queued_at: now,
        attempts: 0,
      });
    };

    for (const rec of records) {
      migrateRecord(rec, null);
    }
    for (const item of trash) {
      migrateRecord(item, item.deleted_at || now);
    }

    metaStore.put(
      {
        currentJobId: state.currentJobId || null,
        watermark: state.watermark || null,
      },
      'settings'
    );
    metaStore.put(state.log || null, 'active_log');
    metaStore.put(now, 'schema_migrated_at');

    tx.oncomplete = () => resolve({ migratedJobs: jobs.length, migratedRecords: records.length + trash.length });
    tx.onerror = () => reject(tx.error || new Error('V1 migration failed'));
    tx.onabort = () => reject(tx.error || new Error('V1 migration aborted'));
  });
}
