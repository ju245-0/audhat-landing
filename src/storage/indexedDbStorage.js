// IndexedDB implementation of the storage interface (see interface.js). This is the ONLY file that talks to IndexedDB.
//
//   const storage = createIndexedDbStorage();                 // browser: uses the global indexedDB
//   const storage = createIndexedDbStorage({ indexedDB: new IDBFactory(), IDBKeyRange });   // tests: an in-memory fake
//
// Behaviour:
//   - one database ("audhat"), one object store "records" (keyPath "id"), indexes in migrations.js
//   - the database is opened lazily on first use; `close()` releases the connection (optional, used by tests)
//   - ids come from crypto.randomUUID() when a record has none; existing ids are kept; saving an existing id replaces that record
//   - records come back exactly as they were saved (plus the id and recordSchemaVersion, default 1); the two internal fields are removed
//   - every failure is a typed error (errors.js): unavailable, blocked, quota, version. Nothing fails silently.
//   - navigator.storage.persist() is requested once, best effort (the result is ignored)
import { StorageBlockedError, StorageUnavailableError, mapError } from './errors.js';
import { normalizeRecord, validateId } from './interface.js';
import {
  CURRENT_DB_VERSION, DEFAULT_DB_NAME, MIGRATIONS, RECORDS_STORE, runMigrations,
} from './migrations.js';
import { compareEntries, matchesQuery, validateQuery } from './query.js';

/** Random v4 id. Uses crypto.randomUUID() when present, else crypto.getRandomValues() (insecure pages have no randomUUID). */
export function generateId(cryptoObject = globalThis.crypto) {
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') return cryptoObject.randomUUID();
  if (cryptoObject && typeof cryptoObject.getRandomValues === 'function') {
    const b = cryptoObject.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; // version 4
    b[8] = (b[8] & 0x3f) | 0x80; // variant 10xx
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  throw new StorageUnavailableError('No secure random source is available to create record ids.');
}

/** Ask the browser not to evict the data. Best effort: failures and missing support are ignored. */
export async function requestPersistence(nav = globalThis.navigator) {
  try {
    if (nav && nav.storage && typeof nav.storage.persist === 'function') await nav.storage.persist();
  } catch {
    // ignored on purpose
  }
}

const promisify = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const finished = (transaction) => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onerror = (event) => reject(event?.target?.error ?? transaction.error);
  transaction.onabort = () => reject(transaction.error ?? new DOMException('The transaction was aborted.', 'AbortError'));
});

const stripInternal = (row) => {
  const { _recordedAtMs, _seq, ...record } = row; // eslint-disable-line no-unused-vars
  return record;
};

/**
 * @param {object} [options]
 * @param {string} [options.dbName]            database name (default "audhat")
 * @param {number} [options.version]           schema version to open (default CURRENT_DB_VERSION)
 * @param {object} [options.migrations]        migration steps (default MIGRATIONS); tests pass their own to try version 2
 * @param {IDBFactory} [options.indexedDB]     defaults to the global indexedDB
 * @param {object} [options.IDBKeyRange]       defaults to the global IDBKeyRange
 * @param {Function} [options.generateId]      id maker (default: generateId above)
 * @param {Function} [options.persist]         persistence request (default: requestPersistence)
 */
export function createIndexedDbStorage({
  dbName = DEFAULT_DB_NAME,
  version = CURRENT_DB_VERSION,
  migrations = MIGRATIONS,
  indexedDB: factory = globalThis.indexedDB,
  IDBKeyRange: keyRange = globalThis.IDBKeyRange,
  generateId: makeId = generateId,
  persist = requestPersistence,
} = {}) {
  let dbPromise = null;
  let persistAsked = false;

  function openDatabase() {
    if (!factory) {
      return Promise.reject(new StorageUnavailableError('IndexedDB is not available in this browser, or it is turned off (for example in private mode).'));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (error) => { if (!settled) { settled = true; reject(error); } };
      let request;
      try {
        request = factory.open(dbName, version);
      } catch (error) {
        fail(mapError(error, 'open the database'));
        return;
      }
      request.onupgradeneeded = (event) => {
        try {
          runMigrations(request.result, request.transaction, event.oldVersion, version, migrations);
        } catch (error) {
          fail(mapError(error, 'upgrade the database'));
          try { request.transaction.abort(); } catch { /* already finished */ }
        }
      };
      request.onblocked = () => fail(new StorageBlockedError('The database upgrade is waiting for other AUDHAT tabs to close. Close the other tabs and try again.'));
      request.onerror = () => fail(mapError(request.error, 'open the database'));
      request.onsuccess = () => {
        const db = request.result;
        if (settled) { db.close(); return; } // a late success after we already reported an error: do not leak the connection
        settled = true;
        db.onversionchange = () => { db.close(); dbPromise = null; }; // let another tab upgrade; the next call reopens
        resolve(db);
      };
    });
  }

  function getDatabase() {
    if (!dbPromise) {
      dbPromise = openDatabase().then((db) => {
        if (!persistAsked) { persistAsked = true; Promise.resolve().then(() => persist()).catch(() => {}); }
        return db;
      }, (error) => { dbPromise = null; throw error; });
    }
    return dbPromise;
  }

  /** Run `work(store)` in one transaction and wait until it is committed. */
  async function run(mode, action, work) {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt++) { // one retry when the connection was closed by a version change in between
      const db = await getDatabase().catch((e) => { throw mapError(e, action); });
      let transaction;
      try {
        transaction = db.transaction(RECORDS_STORE, mode);
      } catch (error) {
        lastError = error;
        if (error?.name === 'InvalidStateError') { dbPromise = null; continue; }
        throw mapError(error, action);
      }
      const done = finished(transaction);
      done.catch(() => {}); // the real result is awaited below; this only avoids an "unhandled rejection" when work() fails first
      try {
        const result = await work(transaction.objectStore(RECORDS_STORE));
        await done;
        return result;
      } catch (error) {
        try { transaction.abort(); } catch { /* already finished */ }
        throw mapError(error, action);
      }
    }
    throw mapError(lastError, action);
  }

  /** Rows that might match, using the most selective index; the exact filtering is done by matchesQuery afterwards. */
  async function candidates(store, query) {
    if (query.ids) return (await Promise.all(query.ids.map((id) => promisify(store.get(id))))).filter(Boolean);
    for (const field of ['sessionId', 'userId', 'activityId']) {
      if (query[field] !== undefined) return promisify(store.index(field).getAll(query[field]));
    }
    if ((query.from !== undefined || query.to !== undefined) && keyRange) {
      const lower = query.from === undefined ? undefined : Date.parse(query.from);
      const upper = query.to === undefined ? undefined : Date.parse(query.to);
      if (lower !== undefined && upper !== undefined && lower > upper) return [];
      let range;
      if (lower !== undefined && upper !== undefined) range = keyRange.bound(lower, upper);
      else if (lower !== undefined) range = keyRange.lowerBound(lower);
      else range = keyRange.upperBound(upper);
      return promisify(store.index('recordedAt').getAll(range));
    }
    return promisify(store.getAll());
  }

  async function select(query, action) {
    validateQuery(query);
    const rows = await run('readonly', action, (store) => candidates(store, query));
    return rows
      .map((row) => ({ record: stripInternal(row), order: row._seq }))
      .filter(({ record }) => matchesQuery(record, query))
      .sort(compareEntries)
      .map(({ record }) => record);
  }

  return {
    async saveRecord(record) {
      const stored = normalizeRecord(record);
      if (stored.id === undefined) stored.id = makeId();
      await run('readwrite', 'save the record', async (store) => {
        const existing = await promisify(store.get(stored.id));
        let seq = existing?._seq;
        if (seq === undefined) { // a new record goes after every record saved so far
          const last = await promisify(store.index('seq').openCursor(null, 'prev'));
          seq = last ? last.value._seq + 1 : 1;
        }
        store.put({ ...stored, _recordedAtMs: Date.parse(stored.recordedAt), _seq: seq });
      });
      return stored.id;
    },

    async deleteRecord(id) {
      validateId(id);
      return run('readwrite', 'delete the record', async (store) => {
        const existed = (await promisify(store.getKey(id))) !== undefined;
        if (existed) store.delete(id);
        return existed;
      });
    },

    async getRecords(query = {}) {
      return select(query, 'read records');
    },

    async listRecords(query = {}) {
      return (await select(query, 'list records')).map(({ data, ...summary }) => summary); // eslint-disable-line no-unused-vars
    },

    /** Optional: release the connection (a later call opens it again). */
    async close() {
      const pending = dbPromise;
      dbPromise = null;
      if (pending) {
        try { (await pending).close(); } catch { /* it never opened */ }
      }
    },
  };
}
