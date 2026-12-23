const LEGACY_KEY = 'fieldlog-mvp';
const DB_NAME = 'fieldlog-db';
const STORE_NAME = 'state';
const STATE_KEY = 'main';

export function emptyState() {
  return {
    jobs: [],
    records: [],
    trash: [],
    log: null,
    currentJobId: null,
    watermark: null,
  };
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB blocked by another tab'));
  });
}

export async function saveState(state) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(state, STATE_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB write failed'));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error || new Error('IndexedDB transaction aborted'));
    };
  });
}

export async function loadState() {
  const db = await openDB();
  const state = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(STATE_KEY);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
  });
  db.close();

  if (state) {
    return { state: { ...emptyState(), ...state }, migrated: false };
  }

  // One-time migration from legacy localStorage if present
  try {
    const raw = window.localStorage.getItem(LEGACY_KEY);
    if (raw) {
      const old = JSON.parse(raw);
      if (old && typeof old === 'object') {
        const merged = { ...emptyState(), ...old };
        await saveState(merged);
        window.localStorage.removeItem(LEGACY_KEY);
        return { state: merged, migrated: true };
      }
    }
  } catch (_) {
    // Keep legacy copy untouched if parsing or migration fails
  }

  return { state: emptyState(), migrated: false };
}
