/**
 * Sync adapter contract. The sync engine depends only on this shape so the
 * backend (Supabase today) can be swapped without touching UI or repo code.
 *
 * @typedef {'jobs'|'records'|'media'|'reports'} Entity
 *
 * @typedef {Object} SyncAdapter
 * @property {() => Promise<boolean>} isReady
 *   True when signed in and the backend is reachable.
 * @property {(entity: Entity, rows: object[]) => Promise<void>} pushRows
 *   Idempotent upsert by id. Must not overwrite a newer server row (LWW).
 * @property {(mediaRow: object, blob: Blob) => Promise<string>} uploadMedia
 *   Uploads a photo/audio blob, returns the remote storage path.
 * @property {(entity: Entity, cursor: string|null) => Promise<{rows: object[], cursor: string|null}>} pullRows
 *   Returns rows changed on the server after `cursor` (server_updated_at).
 */

/** Used when cloud sync is not configured / signed out. */
export const noopAdapter = {
  async isReady() {
    return false;
  },
  async pushRows() {},
  async uploadMedia() {
    throw new Error('Cloud sync disabled');
  },
  async pullRows() {
    return { rows: [], cursor: null };
  },
};
