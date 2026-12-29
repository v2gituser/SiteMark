/**
 * Repository over the v2 local DB. The UI and sync engine talk to this API
 * only; they never touch IndexedDB directly.
 *
 * Contract: every mutating method (put/softDelete) MUST, in the same
 * transaction, (1) stamp updated_at + device_id and (2) append an outbox op.
 * That guarantees no local change is ever lost from the sync queue.
 */
import {
  blobToDataUrl,
  dataUrlToBlob,
  migrateFromV1,
  openSiteMarkDB,
  STORES,
} from './schema.js';
import { loadState as loadLegacyState } from '../storage.js';
import { makeId } from '../format.js';

export const MAX_OUTBOX_ATTEMPTS = 8;
const MAX_BACKOFF_MS = 5 * 60_000;

function isOutboxOpReady(op, nowMs, maxAttempts = MAX_OUTBOX_ATTEMPTS) {
  if (op.quarantined || (op.attempts || 0) >= maxAttempts) return false;
  if (!op.attempts || !op.last_attempt_at) return true;
  const delay = Math.min(2000 * 2 ** (op.attempts - 1), MAX_BACKOFF_MS);
  return nowMs - Date.parse(op.last_attempt_at) >= delay;
}

function dataUrlSignature(dataUrl) {
  const s = String(dataUrl || '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${s.length}:${(h >>> 0).toString(16)}`;
}

function tx(db, stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let out;
    let fnDone = false;
    let txDone = false;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const maybeResolve = () => {
      if (settled || !fnDone || !txDone) return;
      settled = true;
      resolve(out);
    };
    Promise.resolve()
      .then(() => fn(t))
      .then((v) => {
        out = v;
        fnDone = true;
        maybeResolve();
      }, fail);
    t.oncomplete = () => {
      txDone = true;
      maybeResolve();
    };
    t.onerror = () => fail(t.error);
    t.onabort = () => fail(t.error || new Error('Transaction aborted'));
  });
}

function reqP(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function createRepo() {
  const db = await openSiteMarkDB();

  async function getDeviceId() {
    let id = await tx(db, [STORES.meta], 'readonly', (t) =>
      reqP(t.objectStore(STORES.meta).get('device_id'))
    );
    if (!id) {
      id = `dev-${makeId()}`;
      await tx(db, [STORES.meta], 'readwrite', (t) =>
        t.objectStore(STORES.meta).put(id, 'device_id')
      );
    }
    return id;
  }

  const deviceId = await getDeviceId();

  // One-time v1 -> v2 migration if not yet migrated
  const migratedAt = await tx(db, [STORES.meta], 'readonly', (t) =>
    reqP(t.objectStore(STORES.meta).get('schema_migrated_at'))
  );
  if (!migratedAt) {
    let legacyState = null;
    try {
      const loaded = await loadLegacyState();
      legacyState = loaded?.state || null;
    } catch (_) {
      legacyState = null;
    }
    await migrateFromV1(db, legacyState, deviceId);
  }

  /** Upsert a syncable row and enqueue it, atomically. */
  async function put(entity, row) {
    const stamped = {
      ...row,
      updated_at: new Date().toISOString(),
      device_id: deviceId,
      deleted_at: row.deleted_at ?? null,
    };
    await tx(db, [entity, STORES.outbox], 'readwrite', (t) => {
      t.objectStore(entity).put(stamped);
      t.objectStore(STORES.outbox).add({
        entity,
        entity_id: stamped.id,
        op: 'upsert',
        queued_at: stamped.updated_at,
        attempts: 0,
      });
    });
    return stamped;
  }

  async function putMedia(recordId, kind, blob, id = `med-${kind === 'audio' ? 'aud' : 'img'}-${makeId()}`) {
    const now = new Date().toISOString();
    const row = {
      id,
      record_id: recordId,
      kind,
      blob,
      mime: blob.type || 'application/octet-stream',
      remote_path: null,
      uploaded_at: null,
    };
    await tx(db, [STORES.media, STORES.outbox], 'readwrite', (t) => {
      t.objectStore(STORES.media).put(row);
      t.objectStore(STORES.outbox).add({
        entity: STORES.media,
        entity_id: id,
        op: 'upload',
        queued_at: now,
        attempts: 0,
      });
    });
    return row;
  }

  async function markMediaUploaded(mediaId, remotePath) {
    const now = new Date().toISOString();
    await tx(db, [STORES.media, STORES.records, STORES.outbox], 'readwrite', async (t) => {
      const mediaStore = t.objectStore(STORES.media);
      const recordsStore = t.objectStore(STORES.records);
      const outboxStore = t.objectStore(STORES.outbox);

      const existing = await reqP(mediaStore.get(mediaId));
      if (!existing) return;
      mediaStore.put({
        ...existing,
        remote_path: remotePath,
        uploaded_at: now,
      });

      const parent = await reqP(recordsStore.get(existing.record_id));
      if (!parent || parent.purged) return;
      const refs = Array.isArray(parent.media) ? [...parent.media] : [];
      const idx = refs.findIndex((r) => r.id === mediaId);
      if (idx >= 0) {
        if (refs[idx].path === remotePath) return;
        refs[idx] = { ...refs[idx], path: remotePath };
      } else {
        refs.push({ id: mediaId, kind: existing.kind, path: remotePath });
      }
      recordsStore.put({
        ...parent,
        media: refs,
        updated_at: now,
        device_id: deviceId,
      });
      outboxStore.add({
        entity: STORES.records,
        entity_id: parent.id,
        op: 'upsert',
        queued_at: now,
        attempts: 0,
      });
    });
  }

  async function saveDownloadedMedia(recordId, ref, blob) {
    const row = {
      id: ref.id,
      record_id: recordId,
      kind: ref.kind || 'image',
      blob,
      mime: blob.type || 'application/octet-stream',
      remote_path: ref.path,
      uploaded_at: new Date().toISOString(),
    };
    await tx(db, [STORES.media], 'readwrite', (t) => {
      t.objectStore(STORES.media).put(row);
    });
    return row;
  }

  async function saveReportVersion({
    job_id,
    org_id = null,
    log,
    pdf_blob = null,
    sha256 = null,
    deferSync = false,
    pdf_pending = false,
    lang = 'en',
    watermark = null,
    filename = '',
    job_title = '',
  }) {
    const existing = await tx(db, [STORES.reports], 'readonly', (t) =>
      reqP(t.objectStore(STORES.reports).index('job_id').getAll(job_id))
    );
    const confirmedOnly = existing.filter((r) => !r.local_only);
    const version =
      confirmedOnly.reduce((max, r) => Math.max(max, Number(r.version) || 0), 0) + 1;
    const now = new Date().toISOString();
    const slug = String(log?.job?.date || 'report').replace(/[^\w-]+/g, '-');
    const reportRow = {
      id: `rep-${makeId()}`,
      job_id,
      org_id,
      version,
      kind: 'confirmed',
      local_only: false,
      filename: filename || `sitemark-${slug}-v${version}.pdf`,
      job_title:
        job_title ||
        [log?.job?.date, log?.job?.customer, log?.job?.site].filter(Boolean).join(' · ') ||
        slug,
      size_bytes: pdf_blob?.size || 0,
      log,
      confirmed_at: log?.confirmed_at || now,
      confirmed_by: log?.confirmed_by || '',
      pdf_blob,
      pdf_sha256: sha256,
      pdf_pending: Boolean(pdf_pending),
      lang,
      watermark,
      created_at: now,
      device_id: deviceId,
    };
    await tx(db, [STORES.reports, STORES.outbox], 'readwrite', (t) => {
      t.objectStore(STORES.reports).put(reportRow);
      if (!deferSync) {
        t.objectStore(STORES.outbox).add({
          entity: STORES.reports,
          entity_id: reportRow.id,
          op: 'insert',
          queued_at: now,
          attempts: 0,
        });
      }
    });
    return reportRow;
  }

  async function attachReportPdf(reportId, pdfBlob, sha256) {
    const now = new Date().toISOString();
    await tx(db, [STORES.reports, STORES.outbox], 'readwrite', async (t) => {
      const store = t.objectStore(STORES.reports);
      const existing = await reqP(store.get(reportId));
      if (!existing) return;
      store.put({
        ...existing,
        pdf_blob: pdfBlob,
        size_bytes: pdfBlob?.size || existing.size_bytes || 0,
        pdf_sha256: sha256,
        pdf_pending: false,
      });
      t.objectStore(STORES.outbox).add({
        entity: STORES.reports,
        entity_id: reportId,
        op: 'insert',
        queued_at: now,
        attempts: 0,
      });
    });
  }

  async function listPendingPdfReports() {
    const all = await tx(db, [STORES.reports], 'readonly', (t) =>
      reqP(t.objectStore(STORES.reports).getAll())
    );
    return all.filter((r) => r.pdf_pending === true && !r.local_only);
  }

  async function saveLocalPdfLog({
    job_id = null,
    job_title = '',
    filename = 'sitemark-worklog.pdf',
    pdf_blob = null,
    entry_count = 0,
  }) {
    const now = new Date().toISOString();
    const row = {
      id: `pdf-${makeId()}`,
      job_id: job_id || 'unassigned',
      version: null,
      kind: 'worklog',
      local_only: true,
      filename,
      job_title: job_title || filename,
      entry_count,
      size_bytes: pdf_blob?.size || 0,
      pdf_blob,
      pdf_pending: false,
      created_at: now,
      device_id: deviceId,
    };
    await tx(db, [STORES.reports], 'readwrite', async (t) => {
      const store = t.objectStore(STORES.reports);
      store.put(row);
      const all = await reqP(store.getAll());
      const localDrafts = all
        .filter((r) => r.local_only)
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      for (const stale of localDrafts.slice(25)) {
        store.delete(stale.id);
      }
    });
    return row;
  }

  async function deleteLocalPdfLog(reportId) {
    await tx(db, [STORES.reports], 'readwrite', async (t) => {
      const store = t.objectStore(STORES.reports);
      const existing = await reqP(store.get(reportId));
      if (existing && existing.local_only) {
        store.delete(reportId);
      }
    });
  }

  /**
   * Load the full UI snapshot from normalized v2 stores (hydrating media Blobs
   * into data URLs so existing React components render photos/audio directly).
   */
  async function loadSnapshot() {
    const [jobs, allRecords, allMedia, settings, activeLog] = await tx(
      db,
      [STORES.jobs, STORES.records, STORES.media, STORES.meta],
      'readonly',
      async (t) => {
        const [j, r, m, s, l] = await Promise.all([
          reqP(t.objectStore(STORES.jobs).getAll()),
          reqP(t.objectStore(STORES.records).getAll()),
          reqP(t.objectStore(STORES.media).getAll()),
          reqP(t.objectStore(STORES.meta).get('settings')),
          reqP(t.objectStore(STORES.meta).get('active_log')),
        ]);
        return [j, r, m, s, l];
      }
    );

    const mediaById = new Map(allMedia.map((m) => [m.id, m]));
    const mediaByRecord = new Map();
    for (const m of allMedia) {
      const list = mediaByRecord.get(m.record_id) || [];
      list.push(m);
      mediaByRecord.set(m.record_id, list);
    }

    const activeRecords = [];
    const trashRecords = [];

    for (const rec of allRecords) {
      if (rec.purged) continue;
      const hydrated = { ...rec, image: rec.image || null, audio: rec.audio || null };
      // Strictly hydrate media IDs referenced by rec.media so deleted media never resurrects.
      const attached = Array.isArray(rec.media)
        ? rec.media.map((ref) => mediaById.get(ref.id)).filter(Boolean)
        : mediaByRecord.get(rec.id) || [];
      for (const m of attached) {
        if (!m.blob) continue;
        try {
          const dataUrl = await blobToDataUrl(m.blob);
          if (m.kind === 'image' && !hydrated.image) hydrated.image = dataUrl;
          if (m.kind === 'audio' && !hydrated.audio) hydrated.audio = dataUrl;
        } catch (_) {
          // ignore unreadable blob
        }
      }
      if (hydrated.deleted_at) {
        trashRecords.push(hydrated);
      } else {
        activeRecords.push(hydrated);
      }
    }

    return {
      jobs: jobs.filter((j) => !j.deleted_at),
      records: activeRecords,
      trash: trashRecords.sort((a, b) =>
        (b.deleted_at || '').localeCompare(a.deleted_at || '')
      ),
      log: activeLog || null,
      currentJobId: settings?.currentJobId || null,
      watermark: settings?.watermark || null,
    };
  }

  /**
   * Persist a UI state snapshot into normalized v2 stores + atomic outbox ops.
   * Only changed/added/deleted jobs and records are written and queued.
   */
  async function saveSnapshot(nextState) {
    const now = new Date().toISOString();

    // Prepare media blobs outside the IndexedDB transaction (synchronous decoding)
    const allIncomingRecords = [
      ...(nextState.records || []).map((r) => ({ ...r, deleted_at: null })),
      ...(nextState.trash || []).map((r) => ({
        ...r,
        deleted_at: r.deleted_at || now,
      })),
    ];

    const preparedMedia = [];
    const preparedRecords = allIncomingRecords.map((rec) => {
      let mediaRefs = Array.isArray(rec.media) ? [...rec.media] : [];
      if (typeof rec.image === 'string' && rec.image.startsWith('data:')) {
        const mediaId = `med-img-${rec.id}`;
        const blob = dataUrlToBlob(rec.image);
        preparedMedia.push({
          id: mediaId,
          record_id: rec.id,
          kind: 'image',
          blob,
          mime: blob.type,
          byte_sig: dataUrlSignature(rec.image),
        });
        if (!mediaRefs.some((m) => m.id === mediaId)) {
          mediaRefs.push({ id: mediaId, kind: 'image', path: null });
        }
      } else if (rec.image === null) {
        mediaRefs = mediaRefs.filter((m) => m.kind !== 'image');
      }
      if (typeof rec.audio === 'string' && rec.audio.startsWith('data:')) {
        const mediaId = `med-aud-${rec.id}`;
        const blob = dataUrlToBlob(rec.audio);
        preparedMedia.push({
          id: mediaId,
          record_id: rec.id,
          kind: 'audio',
          blob,
          mime: blob.type,
          byte_sig: dataUrlSignature(rec.audio),
        });
        if (!mediaRefs.some((m) => m.id === mediaId)) {
          mediaRefs.push({ id: mediaId, kind: 'audio', path: null });
        }
      } else if (rec.audio === null) {
        mediaRefs = mediaRefs.filter((m) => m.kind !== 'audio');
      }
      const { image: _img, audio: _aud, ...clean } = rec;
      return { ...clean, media: mediaRefs };
    });

    await tx(
      db,
      [STORES.jobs, STORES.records, STORES.media, STORES.outbox, STORES.meta],
      'readwrite',
      async (t) => {
        const jobsStore = t.objectStore(STORES.jobs);
        const recordsStore = t.objectStore(STORES.records);
        const mediaStore = t.objectStore(STORES.media);
        const outboxStore = t.objectStore(STORES.outbox);
        const metaStore = t.objectStore(STORES.meta);

        const [existingJobs, existingRecords, existingMedia] = await Promise.all([
          reqP(jobsStore.getAll()),
          reqP(recordsStore.getAll()),
          reqP(mediaStore.getAll()),
        ]);

        const prevJobMap = new Map(existingJobs.map((j) => [j.id, j]));
        const nextJobIds = new Set((nextState.jobs || []).map((j) => j.id));

        for (const job of nextState.jobs || []) {
          const prev = prevJobMap.get(job.id);
          const candidate = {
            ...job,
            deleted_at: null,
            device_id: job.device_id || deviceId,
          };
          const changed =
            !prev ||
            prev.deleted_at !== null ||
            (prev.org_id || null) !== (candidate.org_id || null) ||
            (prev.external_id || null) !== (candidate.external_id || null) ||
            (prev.assigned_to || null) !== (candidate.assigned_to || null) ||
            prev.date !== candidate.date ||
            prev.customer !== candidate.customer ||
            prev.site !== candidate.site ||
            prev.job_number !== candidate.job_number ||
            JSON.stringify(prev.equipment) !== JSON.stringify(candidate.equipment);
          if (changed) {
            const stamped = { ...candidate, updated_at: now, device_id: deviceId };
            jobsStore.put(stamped);
            outboxStore.add({
              entity: STORES.jobs,
              entity_id: stamped.id,
              op: 'upsert',
              queued_at: now,
              attempts: 0,
            });
          }
        }

        // Tombstone jobs removed from UI
        for (const prev of existingJobs) {
          if (!prev.deleted_at && !nextJobIds.has(prev.id)) {
            const tombstoned = {
              ...prev,
              deleted_at: now,
              updated_at: now,
              device_id: deviceId,
            };
            jobsStore.put(tombstoned);
            outboxStore.add({
              entity: STORES.jobs,
              entity_id: tombstoned.id,
              op: 'upsert',
              queued_at: now,
              attempts: 0,
            });
          }
        }

        const prevRecMap = new Map(existingRecords.map((r) => [r.id, r]));
        const nextRecIds = new Set(preparedRecords.map((r) => r.id));

        for (const rec of preparedRecords) {
          const prev = prevRecMap.get(rec.id);
          const changed =
            !prev ||
            prev.job_id !== rec.job_id ||
            (prev.org_id || null) !== (rec.org_id || null) ||
            prev.time !== rec.time ||
            prev.text !== rec.text ||
            prev.deleted_at !== rec.deleted_at ||
            (prev.equipment_id || '') !== (rec.equipment_id || '') ||
            prev.ai_refined_text !== rec.ai_refined_text ||
            prev.ai_status !== rec.ai_status ||
            prev.watermark_enabled !== rec.watermark_enabled ||
            prev.watermark_text !== rec.watermark_text ||
            JSON.stringify(prev.gps || null) !== JSON.stringify(rec.gps || null) ||
            JSON.stringify(prev.tags || []) !== JSON.stringify(rec.tags || []) ||
            JSON.stringify(prev.media || []) !== JSON.stringify(rec.media || []);
          if (changed) {
            const stamped = { ...rec, updated_at: now, device_id: deviceId };
            recordsStore.put(stamped);
            outboxStore.add({
              entity: STORES.records,
              entity_id: stamped.id,
              op: 'upsert',
              queued_at: now,
              attempts: 0,
            });
          }
        }

        // Hard-deleted from recycle bin / clear data -> tombstone for sync (stays hidden locally)
        for (const prev of existingRecords) {
          if (!nextRecIds.has(prev.id) && !prev.purged) {
            const tombstoned = {
              ...prev,
              deleted_at: prev.deleted_at || now,
              purged: true,
              media: [],
              updated_at: now,
              device_id: deviceId,
            };
            recordsStore.put(tombstoned);
            outboxStore.add({
              entity: STORES.records,
              entity_id: tombstoned.id,
              op: 'upsert',
              queued_at: now,
              attempts: 0,
            });
          }
        }

        const referencedMediaIds = new Set();
        for (const rec of preparedRecords) {
          for (const ref of rec.media || []) {
            if (ref?.id) referencedMediaIds.add(ref.id);
          }
        }

        // Remove unreferenced or orphaned media blobs (and queue remote Storage delete)
        for (const prev of existingMedia) {
          if (!referencedMediaIds.has(prev.id)) {
            mediaStore.delete(prev.id);
            if (prev.remote_path) {
              outboxStore.add({
                entity: STORES.media,
                entity_id: prev.id,
                op: 'delete_media',
                remote_path: prev.remote_path,
                queued_at: now,
                attempts: 0,
              });
            }
          }
        }

        const prevMediaMap = new Map(existingMedia.map((m) => [m.id, m]));
        for (const m of preparedMedia) {
          const prev = prevMediaMap.get(m.id);
          const mediaChanged =
            !prev ||
            (m.byte_sig && prev.byte_sig !== m.byte_sig) ||
            prev.blob?.size !== m.blob.size;
          if (mediaChanged) {
            mediaStore.put({
              ...m,
              remote_path: null,
              uploaded_at: null,
            });
            outboxStore.add({
              entity: STORES.media,
              entity_id: m.id,
              op: 'upload',
              queued_at: now,
              attempts: 0,
            });
          }
        }

        metaStore.put(
          {
            currentJobId: nextState.currentJobId || null,
            watermark: nextState.watermark || null,
          },
          'settings'
        );
        metaStore.put(nextState.log || null, 'active_log');
      }
    );
  }

  return {
    deviceId,

    getMeta: (key) =>
      tx(db, [STORES.meta], 'readonly', (t) => reqP(t.objectStore(STORES.meta).get(key))),
    setMeta: (key, value) =>
      tx(db, [STORES.meta], 'readwrite', (t) => t.objectStore(STORES.meta).put(value, key)),

    listJobs: () =>
      tx(db, [STORES.jobs], 'readonly', (t) => reqP(t.objectStore(STORES.jobs).getAll())).then(
        (rows) => rows.filter((j) => !j.deleted_at)
      ),
    listRecords: (jobId) =>
      tx(db, [STORES.records], 'readonly', (t) =>
        reqP(t.objectStore(STORES.records).index('job_id').getAll(jobId))
      ).then((rows) => rows.filter((r) => !r.deleted_at && !r.purged)),
    listTrash: () =>
      tx(db, [STORES.records], 'readonly', (t) =>
        reqP(t.objectStore(STORES.records).getAll())
      ).then((rows) => rows.filter((r) => Boolean(r.deleted_at) && !r.purged)),

    putJob: (job) => put(STORES.jobs, job),
    putRecord: (record) => put(STORES.records, record),
    softDelete: async (entity, row) => put(entity, { ...row, deleted_at: new Date().toISOString() }),
    restore: async (record) => put(STORES.records, { ...record, deleted_at: null }),

    putMedia,
    getMedia: (id) =>
      tx(db, [STORES.media], 'readonly', (t) => reqP(t.objectStore(STORES.media).get(id))),
    markMediaUploaded,
    saveDownloadedMedia,

    saveReportVersion,
    attachReportPdf,
    listPendingPdfReports,
    saveLocalPdfLog,
    deleteLocalPdfLog,
    listReports: (jobId) =>
      tx(db, [STORES.reports], 'readonly', (t) =>
        jobId
          ? reqP(t.objectStore(STORES.reports).index('job_id').getAll(jobId))
          : reqP(t.objectStore(STORES.reports).getAll())
      ).then((rows) =>
        rows
          .slice()
          .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      ),

    loadSnapshot,
    saveSnapshot,

    // ---- Sync engine hooks ----
    peekOutbox: (limit = 50) =>
      tx(db, [STORES.outbox], 'readonly', (t) =>
        reqP(t.objectStore(STORES.outbox).getAll(undefined, limit))
      ),
    peekReadyOutbox: async (limit = 100, nowMs = Date.now(), maxAttempts = MAX_OUTBOX_ATTEMPTS) => {
      const all = await tx(db, [STORES.outbox], 'readonly', (t) =>
        reqP(t.objectStore(STORES.outbox).getAll())
      );
      const ready = [];
      for (const op of all) {
        if (isOutboxOpReady(op, nowMs, maxAttempts)) {
          ready.push(op);
          if (ready.length >= limit) break;
        }
      }
      return ready;
    },
    countOutbox: async () => {
      const all = await tx(db, [STORES.outbox], 'readonly', (t) =>
        reqP(t.objectStore(STORES.outbox).getAll())
      );
      return all.filter((op) => !op.quarantined).length;
    },
    countQuarantined: async () => {
      const all = await tx(db, [STORES.outbox], 'readonly', (t) =>
        reqP(t.objectStore(STORES.outbox).getAll())
      );
      return all.filter((op) => Boolean(op.quarantined)).length;
    },
    ackOutbox: (seqs) =>
      tx(db, [STORES.outbox], 'readwrite', (t) => {
        for (const s of seqs) t.objectStore(STORES.outbox).delete(s);
      }),
    bumpOutboxAttempts: (seqs, lastError = null, maxAttempts = MAX_OUTBOX_ATTEMPTS) =>
      tx(db, [STORES.outbox], 'readwrite', async (t) => {
        const store = t.objectStore(STORES.outbox);
        const now = new Date().toISOString();
        for (const s of seqs) {
          const item = await reqP(store.get(s));
          if (item) {
            const nextAttempts = (item.attempts || 0) + 1;
            store.put({
              ...item,
              attempts: nextAttempts,
              last_attempt_at: now,
              last_error: lastError ? String(lastError) : item.last_error || null,
              quarantined: nextAttempts >= maxAttempts,
            });
          }
        }
      }),
    getRow: (entity, id) =>
      tx(db, [entity], 'readonly', (t) => reqP(t.objectStore(entity).get(id))),

    /**
     * Apply rows pulled from the server WITHOUT enqueuing them again.
     * Skips overwriting any row whose local copy has a newer pending outbox op,
     * and preserves local `purged` tombstones against stale/equal remote rows.
     */
    applyRemote: async (entity, rows, resolve) => {
      await tx(db, [entity, STORES.outbox], 'readwrite', async (t) => {
        const store = t.objectStore(entity);
        const outbox = await reqP(t.objectStore(STORES.outbox).getAll());
        const pendingById = new Map();
        for (const op of outbox) {
          if (op.entity === entity && !op.quarantined) {
            const prev = pendingById.get(op.entity_id);
            if (!prev || op.queued_at > prev) pendingById.set(op.entity_id, op.queued_at);
          }
        }
        for (const remote of rows) {
          const pendingAt = pendingById.get(remote.id);
          if (pendingAt && pendingAt > (remote.updated_at || '')) continue;
          const local = await reqP(store.get(remote.id));
          if (local?.purged && (remote.updated_at || '') <= (local.updated_at || '')) continue;
          const winner = local ? resolve(local, remote) : remote;
          if (winner === remote) {
            store.put(remote);
          }
        }
      });
    },
  };
}
