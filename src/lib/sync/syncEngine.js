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

export function createSyncEngine({ repo, adapter, onStatus = () => {} }) {
  let running = false;
  let timer = null;

  async function pushOutbox() {
    const nowMs = Date.now();
    const batch = (await repo.peekOutbox(100)).filter((op) => isReadyForRetry(op, nowMs));
    if (!batch.length) return 0;

    for (const entity of ENTITIES) {
      const ops = batch.filter((o) => o.entity === entity);
      if (!ops.length) continue;
      const rows = (await Promise.all(ops.map((o) => repo.getRow(entity, o.entity_id)))).filter(
        Boolean
      );
      try {
        if (rows.length) await adapter.pushRows(entity, rows);
        await repo.ackOutbox(ops.map((o) => o.seq));
      } catch (err) {
        await repo.bumpOutboxAttempts?.(ops.map((o) => o.seq));
        throw err;
      }
    }

    // Upload queued media blobs
    const mediaOps = batch.filter((o) => o.entity === 'media');
    for (const op of mediaOps) {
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
        await repo.bumpOutboxAttempts?.([op.seq]);
        throw err;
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
      if (!adapter.uploadReport) {
        continue;
      }
      try {
        await adapter.uploadReport(reportRow);
        await repo.ackOutbox([op.seq]);
      } catch (err) {
        await repo.bumpOutboxAttempts?.([op.seq]);
        throw err;
      }
    }

    return batch.length;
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
      await pushOutbox();
      const pulled = await pullAll();
      const pending = (await repo.countOutbox?.()) ?? (await repo.peekOutbox(1)).length;
      onStatus({ state: 'idle', pending, pulled, lastSyncedAt: new Date().toISOString() });
    } catch (err) {
      const pending = (await repo.countOutbox?.()) ?? 0;
      onStatus({ state: 'error', pending, error: err.message });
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
