/**
 * Local-first sync engine (Phase 1).
 *
 *   UI -> repo.saveSnapshot()  ──(same tx)──> outbox
 *   syncOnce():  push outbox (jobs, records, media) -> adapter
 *                pull server changes since cursor -> repo.applyRemote
 *
 * Rules:
 *  - Local IndexedDB is always the source of truth for the UI.
 *  - Sync never blocks capture; failures increment attempts and retry with backoff.
 *  - Outbox rows are deleted only after the server acknowledges them.
 */

const ENTITIES = ['jobs', 'records']; // order matters: jobs before records (FK)
const RETRY_MS = 30_000;
const MAX_BACKOFF_MS = 5 * 60_000;

/**
 * Last-writer-wins per row; ties broken by device_id for determinism.
 * Tombstones (deleted_at) are just rows, so deletes sync the same way.
 */
export function resolveConflict(local, remote) {
  const l = local.updated_at || '';
  const r = remote.updated_at || '';
  if (r > l) return remote;
  if (r < l) return local;
  return (remote.device_id || '') > (local.device_id || '') ? remote : local;
}

function isReadyForRetry(op, nowMs) {
  if (!op.attempts || !op.last_attempt_at) return true;
  const delay = Math.min(2000 * 2 ** (op.attempts - 1), MAX_BACKOFF_MS);
  return nowMs - Date.parse(op.last_attempt_at) >= delay;
}

export function createSyncEngine({ repo, adapter, onStatus = () => {}, onRetryPendingPdf = null }) {
  let running = false;
  let timer = null;

  async function pushOutbox() {
    const nowMs = Date.now();
    const batch = repo.peekReadyOutbox
      ? await repo.peekReadyOutbox(100, nowMs)
      : (await repo.peekOutbox(100)).filter((op) => isReadyForRetry(op, nowMs));
    let firstError = null;

    for (const entity of ENTITIES) {
      const ops = batch.filter((o) => o.entity === entity);
      if (!ops.length) continue;
      const rowsBySeq = new Map();
      const rows = [];
      const missingSeqs = [];
      for (const op of ops) {
        const row = await repo.getRow(entity, op.entity_id);
        if (row) {
          rowsBySeq.set(op.seq, row);
          rows.push(row);
        } else {
          missingSeqs.push(op.seq);
        }
      }
      if (missingSeqs.length) {
        await repo.ackOutbox(missingSeqs);
      }
      const liveOps = ops.filter((op) => rowsBySeq.has(op.seq));
      if (!liveOps.length) continue;

      try {
        await adapter.pushRows(entity, rows);
        await repo.ackOutbox(liveOps.map((o) => o.seq));
      } catch (batchErr) {
        if (liveOps.length === 1) {
          await repo.bumpOutboxAttempts?.([liveOps[0].seq], batchErr?.message);
          firstError ||= batchErr;
        } else {
          // Isolate poisoned rows so healthy rows still sync
          for (const op of liveOps) {
            try {
              await adapter.pushRows(entity, [rowsBySeq.get(op.seq)]);
              await repo.ackOutbox([op.seq]);
            } catch (rowErr) {
              await repo.bumpOutboxAttempts?.([op.seq], rowErr?.message);
              firstError ||= rowErr;
            }
          }
        }
      }
    }

    // Upload or delete queued media blobs (per-item isolation)
    const mediaOps = batch.filter((o) => o.entity === 'media');
    for (const op of mediaOps) {
      if (op.op === 'delete_media') {
        if (!op.remote_path || !adapter.deleteMedia) {
          await repo.ackOutbox([op.seq]);
          continue;
        }
        try {
          await adapter.deleteMedia(op.remote_path);
          await repo.ackOutbox([op.seq]);
        } catch (err) {
          await repo.bumpOutboxAttempts?.([op.seq], err?.message);
          firstError ||= err;
        }
        continue;
      }

      const mediaRow = await repo.getMedia?.(op.entity_id);
      if (!mediaRow || !mediaRow.blob || mediaRow.uploaded_at) {
        await repo.ackOutbox([op.seq]);
        continue;
      }
      try {
        const remotePath = await adapter.uploadMedia(mediaRow, mediaRow.blob);
        await repo.markMediaUploaded?.(mediaRow.id, remotePath);
        await repo.ackOutbox([op.seq]);
      } catch (err) {
        await repo.bumpOutboxAttempts?.([op.seq], err?.message);
        firstError ||= err;
      }
    }

    // Attempt to regenerate any confirmed reports whose PDF previously failed offline
    if (onRetryPendingPdf && repo.listPendingPdfReports) {
      try {
        await onRetryPendingPdf();
      } catch (_) {
        // retry on next sync tick
      }
    }

    // Upload queued confirmed report versions (log + PDF + sha256)
    const reportOps = batch.filter((o) => o.entity === 'reports');
    for (const op of reportOps) {
      const reportRow = await repo.getRow?.('reports', op.entity_id);
      if (!reportRow) {
        await repo.ackOutbox([op.seq]);
        continue;
      }
      if (reportRow.pdf_pending) continue;
      if (!adapter.uploadReport) continue;
      try {
        await adapter.uploadReport(reportRow);
        await repo.ackOutbox([op.seq]);
      } catch (err) {
        await repo.bumpOutboxAttempts?.([op.seq], err?.message);
        firstError ||= err;
      }
    }

    return { processed: batch.length, error: firstError };
  }

  async function pullAll() {
    let pulled = 0;
    for (const entity of ENTITIES) {
      const cursorKey = `pull_cursor:${entity}`;
      let cursor = (await repo.getMeta(cursorKey)) || null;
      for (;;) {
        const { rows, cursor: next } = await adapter.pullRows(entity, cursor);
        if (!rows.length) break;
        await repo.applyRemote(entity, rows, resolveConflict);
        if (entity === 'records' && adapter.downloadMedia && repo.saveDownloadedMedia) {
          for (const rec of rows) {
            if (rec.deleted_at || !Array.isArray(rec.media)) continue;
            for (const ref of rec.media) {
              if (!ref?.id || !ref?.path) continue;
              const existing = await repo.getMedia?.(ref.id);
              if (existing?.blob) continue;
              try {
                const blob = await adapter.downloadMedia(ref.path);
                if (blob) await repo.saveDownloadedMedia(rec.id, ref, blob);
              } catch (_) {
                // ignore single-blob failure so record sync continues
              }
            }
          }
        }
        pulled += rows.length;
        cursor = next;
        await repo.setMeta(cursorKey, cursor);
      }
    }
    return pulled;
  }

  async function syncOnce() {
    if (running) return;
    if (!navigator.onLine) return onStatus({ state: 'offline' });
    if (!(await adapter.isReady())) return onStatus({ state: 'signed_out' });
    running = true;
    onStatus({ state: 'syncing' });
    try {
      const pushRes = await pushOutbox();
      const pulled = await pullAll();
      const pending = (await repo.countOutbox?.()) ?? (await repo.peekOutbox(1)).length;
      const quarantined = (await repo.countQuarantined?.()) ?? 0;
      if (pushRes.error) {
        onStatus({
          state: 'error',
          pending,
          quarantined,
          pulled,
          error: pushRes.error.message,
        });
      } else {
        onStatus({
          state: 'idle',
          pending,
          quarantined,
          pulled,
          lastSyncedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      const pending = (await repo.countOutbox?.()) ?? 0;
      const quarantined = (await repo.countQuarantined?.()) ?? 0;
      onStatus({ state: 'error', pending, quarantined, error: err.message });
    } finally {
      running = false;
    }
  }

  const onOnline = () => syncOnce();
  const onVisible = () => document.visibilityState === 'visible' && syncOnce();

  return {
    syncOnce,
    start() {
      window.addEventListener('online', onOnline);
      document.addEventListener('visibilitychange', onVisible);
      timer = setInterval(syncOnce, RETRY_MS);
      syncOnce();
    },
    stop() {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    },
  };
}
