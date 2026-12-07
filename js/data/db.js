// Thin IndexedDB helpers. Schema v1: students, attendance (+ studentId/date indexes), settings.
// Schema v2 (sync): outbox (keyPath `key`: one row per changed synced record) and meta (keyPath `key`: sync state,
// hybrid clock, settings stamps). Upgrading only adds stores; every v1 record is kept.

const DB_VERSION = 2;

/**
 * Open (and create/upgrade to DB_VERSION) the app database: stores `students`, `attendance` (indexes
 * `studentId`, `date`), `settings`, `outbox` and `meta`. Another tab's upgrade/delete closes this connection instead of blocking,
 * then calls `onVersionChange` (the caller drops its handle and tells the user to reload).
 * @param {string} name database name
 * @param {{onVersionChange?: () => void}} [opts]
 * @returns {Promise<IDBDatabase>}
 */
export function openDb(name, { onVersionChange } = {}) {
  return new Promise((resolve, reject) => {
    const q = indexedDB.open(name, DB_VERSION);
    q.onupgradeneeded = () => {
      const db = q.result;
      if (!db.objectStoreNames.contains('students')) db.createObjectStore('students', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('attendance')) {
        const att = db.createObjectStore('attendance', { keyPath: 'id' });
        att.createIndex('studentId', 'studentId');
        att.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    q.onsuccess = () => {
      const db = q.result;
      // Let other tabs / deleteDatabase upgrade or delete instead of blocking forever.
      db.onversionchange = () => {
        db.close();
        if (onVersionChange) onVersionChange();
      };
      resolve(db);
    };
    q.onerror = () => reject(q.error);
    q.onblocked = () => reject(new Error('قاعدة البيانات مفتوحة في نافذة أخرى'));
  });
}

/**
 * Promise for a single IDBRequest. Awaiting it keeps the transaction active.
 * @template T
 * @param {IDBRequest<T>} r
 * @returns {Promise<T>}
 */
export function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/**
 * Run `fn(tx)` inside one transaction and resolve with its result only after the transaction has
 * COMMITTED. If `fn` throws, the transaction is aborted (nothing written). `fn` must only await IDB requests
 * of this transaction (any other await lets it auto-commit).
 * @template T
 * @param {IDBDatabase} db
 * @param {string[]} stores
 * @param {IDBTransactionMode} mode
 * @param {(tx: IDBTransaction) => Promise<T>|T} fn
 * @returns {Promise<T>}
 */
export async function withTx(db, stores, mode, fn) {
  const tx = db.transaction(stores, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // A failed request aborts the transaction (no preventDefault anywhere), so errors land here.
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
  let result;
  try {
    result = await fn(tx);
  } catch (err) {
    try { tx.abort(); } catch (_) { /* already finished */ }
    await done.catch(() => {});
    throw err;
  }
  await done;
  return result;
}
