// The IndexedDB implementation, tested with fake-indexeddb (an in-memory IndexedDB; devDependency only).
// 1) it must pass the SAME contract tests as the in-memory implementation
// 2) tests for what is specific to IndexedDB: ids, upgrade path, typed errors, persistence across connections
import { describe, it, expect, vi } from 'vitest';
import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import {
  StorageBlockedError, StorageError, StorageQuotaError, StorageUnavailableError, StorageVersionError, createIndexedDbStorage, mapError,
} from '../../src/storage/index.js';
import { generateId, requestPersistence } from '../../src/storage/indexedDbStorage.js';
import { CURRENT_DB_VERSION, INDEXES, MIGRATIONS, RECORDS_STORE, runMigrations } from '../../src/storage/migrations.js';
import { runStorageContract } from './contract.js';

const fresh = (over = {}) => ({ indexedDB: new IDBFactory(), IDBKeyRange, persist: async () => {}, ...over });
const rec = (over = {}) => ({ userId: 'test-user-1', activityId: 'song_word', recordedAt: '2026-11-18T09:00:00.000Z', data: { tag: 'HIT', rt_ms: 640 }, ...over });

runStorageContract('IndexedDB (fake-indexeddb)', () => createIndexedDbStorage(fresh()));

/** Open the raw database to look inside (tests only). */
function rawOpen(factory, name = 'audhat', version) {
  return new Promise((resolve, reject) => {
    const request = version === undefined ? factory.open(name) : factory.open(name, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const rawGetAll = (db) => new Promise((resolve, reject) => {
  const request = db.transaction(RECORDS_STORE).objectStore(RECORDS_STORE).getAll();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

describe('schema (version 1)', () => {
  it('creates database "audhat" with store "records" (keyPath id) and indexes on userId, activityId, sessionId, recordedAt', async () => {
    const opts = fresh();
    const s = createIndexedDbStorage(opts);
    await s.saveRecord(rec());
    const db = await rawOpen(opts.indexedDB);
    expect(db.version).toBe(CURRENT_DB_VERSION);
    const store = db.transaction(RECORDS_STORE).objectStore(RECORDS_STORE);
    expect(store.keyPath).toBe('id');
    for (const name of ['userId', 'activityId', 'sessionId', 'recordedAt']) expect([...store.indexNames], name).toContain(name);
    expect(store.index('recordedAt').keyPath).toBe(INDEXES.recordedAt);
    db.close();
    await s.close();
  });

  it('stores only the record (raw tags and measured values) plus two internal fields: no derived scores', async () => {
    const opts = fresh();
    const s = createIndexedDbStorage(opts);
    await s.saveRecord(rec({ id: 'r1', sessionId: 'S1', kind: 'session', data: { units: [{ id: 'u1', tags: ['HIT'], measures: { rt_ms: 500 } }] } }));
    const db = await rawOpen(opts.indexedDB);
    const [row] = await rawGetAll(db);
    expect(Object.keys(row).sort()).toEqual(['_recordedAtMs', '_seq', 'activityId', 'data', 'id', 'kind', 'recordSchemaVersion', 'recordedAt', 'sessionId', 'userId']);
    expect(row._recordedAtMs).toBe(Date.parse('2026-11-18T09:00:00.000Z'));
    db.close();
    await s.close();
  });

  it('what comes back never contains the internal fields', async () => {
    const s = createIndexedDbStorage(fresh());
    await s.saveRecord(rec({ id: 'r1' }));
    const [r] = await s.getRecords({});
    expect(Object.keys(r).some((k) => k.startsWith('_'))).toBe(false);
    expect(Object.keys((await s.listRecords({}))[0]).some((k) => k.startsWith('_'))).toBe(false);
  });
});

describe('ids', () => {
  it('creates a UUID when the record has no id, and keeps an existing id', async () => {
    const s = createIndexedDbStorage(fresh());
    const generated = await s.saveRecord(rec());
    expect(generated).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await s.saveRecord(rec({ id: 'mine-1' }))).toBe('mine-1');
    expect((await s.getRecords({ ids: ['mine-1'] }))[0].id).toBe('mine-1');
  });

  it('uses the given id maker when one is passed (for predictable ids)', async () => {
    let n = 0;
    const s = createIndexedDbStorage(fresh({ generateId: () => `fixed-${++n}` }));
    expect(await s.saveRecord(rec())).toBe('fixed-1');
    expect(await s.saveRecord(rec())).toBe('fixed-2');
  });

  it('generateId: randomUUID when present, getRandomValues as a fallback, a clear error when there is neither', () => {
    expect(generateId({ randomUUID: () => 'uuid-from-crypto' })).toBe('uuid-from-crypto');
    const viaBytes = generateId({ getRandomValues: (bytes) => { bytes.fill(0xab); return bytes; } });
    expect(viaBytes).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(() => generateId({})).toThrow(StorageUnavailableError);
    expect(generateId()).toMatch(/^[0-9a-f-]{36}$/); // the real crypto of this environment
  });

  it('generated ids are unique', async () => {
    const s = createIndexedDbStorage(fresh());
    const ids = await Promise.all(Array.from({ length: 30 }, () => s.saveRecord(rec())));
    expect(new Set(ids).size).toBe(30);
  });
});

describe('persistence across re-opened connections', () => {
  it('records survive close() and a brand-new storage object on the same database', async () => {
    const opts = fresh();
    const a = createIndexedDbStorage(opts);
    await a.saveRecord(rec({ id: 'keep-1', data: { tag: 'OMI' } }));
    await a.close();
    const b = createIndexedDbStorage(opts);
    expect(await b.getRecords({})).toEqual([{ ...rec({ id: 'keep-1', data: { tag: 'OMI' } }), recordSchemaVersion: 1 }]);
    await b.close();
  });

  it('save order of equal times is kept after reopening, and new records go after the old ones', async () => {
    const opts = fresh();
    const a = createIndexedDbStorage(opts);
    await a.saveRecord(rec({ id: 'first' }));
    await a.saveRecord(rec({ id: 'second' }));
    await a.close();
    const b = createIndexedDbStorage(opts);
    await b.saveRecord(rec({ id: 'third' }));
    await b.saveRecord(rec({ id: 'first', data: { replaced: true } })); // replacing keeps its place
    expect((await b.getRecords({})).map((r) => r.id)).toEqual(['first', 'second', 'third']);
    await b.close();
  });

  it('two storage objects open on the same database see each other\'s records', async () => {
    const opts = fresh();
    const a = createIndexedDbStorage(opts);
    const b = createIndexedDbStorage(opts);
    await a.saveRecord(rec({ id: 'x' }));
    expect((await b.getRecords({})).map((r) => r.id)).toEqual(['x']);
    await a.close();
    await b.close();
  });

  it('a different database name is a different store', async () => {
    const opts = fresh();
    const a = createIndexedDbStorage({ ...opts, dbName: 'one' });
    const b = createIndexedDbStorage({ ...opts, dbName: 'two' });
    await a.saveRecord(rec());
    expect(await b.getRecords({})).toEqual([]);
    await a.close();
    await b.close();
  });
});

describe('upgrade scaffolding', () => {
  it('runMigrations runs every missing step in order, from the old version up to the new one', () => {
    const calls = [];
    const steps = { 1: () => calls.push(1), 2: () => calls.push(2), 3: () => calls.push(3) };
    runMigrations({}, {}, 0, 3, steps);
    expect(calls).toEqual([1, 2, 3]);
    calls.length = 0;
    runMigrations({}, {}, 1, 3, steps);
    expect(calls).toEqual([2, 3]);
    calls.length = 0;
    runMigrations({}, {}, 3, 3, steps);
    expect(calls).toEqual([]);
  });

  it('a missing migration step is a StorageVersionError', () => {
    expect(() => runMigrations({}, {}, 0, 2, { 1() {} })).toThrow(StorageVersionError);
    expect(() => runMigrations({}, {}, 0, 2, { 1() {} })).toThrow(/version 2/);
  });

  it('the real MIGRATIONS has step 1 only for now', () => {
    expect(Object.keys(MIGRATIONS)).toEqual(['1']);
    expect(CURRENT_DB_VERSION).toBe(1);
  });

  it('upgrading from version 1 to a version 2 keeps the data and runs the new step once', async () => {
    const opts = fresh();
    const v1 = createIndexedDbStorage(opts);
    await v1.saveRecord(rec({ id: 'old-1', kind: 'trial' }));
    await v1.close();

    let ran = 0;
    const migrations = { ...MIGRATIONS, 2(db, transaction) { ran += 1; transaction.objectStore(RECORDS_STORE).createIndex('kind', 'kind', { unique: false }); } };
    const v2 = createIndexedDbStorage({ ...opts, version: 2, migrations });
    expect((await v2.getRecords({})).map((r) => r.id)).toEqual(['old-1']); // data survived the upgrade
    await v2.saveRecord(rec({ id: 'new-1', kind: 'session' }));
    await v2.close();
    expect(ran).toBe(1);

    const db = await rawOpen(opts.indexedDB);
    expect(db.version).toBe(2);
    expect([...db.transaction(RECORDS_STORE).objectStore(RECORDS_STORE).indexNames]).toContain('kind');
    db.close();

    const again = createIndexedDbStorage({ ...opts, version: 2, migrations }); // reopening at the same version does not migrate again
    await again.getRecords({});
    await again.close();
    expect(ran).toBe(1);
  });

  it('a database created directly at version 2 runs steps 1 and 2', async () => {
    const opts = fresh();
    const seen = [];
    const migrations = { 1: (db, tx) => { seen.push(1); MIGRATIONS[1](db, tx); }, 2: () => seen.push(2) };
    const s = createIndexedDbStorage({ ...opts, version: 2, migrations });
    await s.getRecords({});
    await s.close();
    expect(seen).toEqual([1, 2]);
  });

  it('opening an older code version on a newer database is a StorageVersionError (no silent downgrade)', async () => {
    const opts = fresh();
    const v2 = createIndexedDbStorage({ ...opts, version: 2, migrations: { ...MIGRATIONS, 2() {} } });
    await v2.getRecords({});
    await v2.close();
    const v1 = createIndexedDbStorage(opts);
    await expect(v1.getRecords({})).rejects.toBeInstanceOf(StorageVersionError);
  });

  it('a migration step that throws aborts the upgrade and reports the error (the old data stays)', async () => {
    const opts = fresh();
    const v1 = createIndexedDbStorage(opts);
    await v1.saveRecord(rec({ id: 'safe' }));
    await v1.close();
    const broken = createIndexedDbStorage({ ...opts, version: 2, migrations: { ...MIGRATIONS, 2() { throw new Error('step 2 exploded'); } } });
    await expect(broken.getRecords({})).rejects.toThrow(StorageError);
    const back = createIndexedDbStorage(opts); // still at version 1 with its data
    expect((await back.getRecords({})).map((r) => r.id)).toEqual(['safe']);
    await back.close();
  });
});

describe('typed errors', () => {
  it('no IndexedDB at all -> StorageUnavailableError with a clear message, on every call', async () => {
    const s = createIndexedDbStorage({ indexedDB: undefined });
    for (const call of [() => s.saveRecord(rec()), () => s.getRecords({}), () => s.listRecords({})]) {
      const error = await call().catch((e) => e);
      expect(error).toBeInstanceOf(StorageUnavailableError);
      expect(error).toBeInstanceOf(StorageError);
      expect(error.code).toBe('unavailable');
      expect(error.message).toMatch(/not available/);
    }
  });

  it('opening throws (e.g. a security setting) -> StorageUnavailableError', async () => {
    const factory = { open() { throw new DOMException('denied', 'SecurityError'); } };
    await expect(createIndexedDbStorage({ indexedDB: factory }).getRecords({})).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it('opening fails asynchronously with InvalidStateError (private mode in some browsers) -> StorageUnavailableError', async () => {
    const factory = {
      open() {
        const request = {};
        queueMicrotask(() => { request.error = new DOMException('no private mode', 'InvalidStateError'); request.onerror?.(); });
        return request;
      },
    };
    await expect(createIndexedDbStorage({ indexedDB: factory }).saveRecord(rec())).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it('a blocked upgrade (another connection stays open) -> StorageBlockedError, and the late connection is not leaked', async () => {
    const opts = fresh();
    const old = createIndexedDbStorage(opts); // keeps a version 1 connection open and ignores version changes below
    await old.saveRecord(rec());
    const holder = await rawOpen(opts.indexedDB); // a second v1 connection that never closes on versionchange
    const upgrading = createIndexedDbStorage({ ...opts, version: 2, migrations: { ...MIGRATIONS, 2() {} } });
    const error = await upgrading.getRecords({}).catch((e) => e);
    expect(error).toBeInstanceOf(StorageBlockedError);
    expect(error.code).toBe('blocked');
    expect(error.message).toMatch(/other .*tabs/);
    holder.close(); // now the upgrade can finish; the late success must close its own connection
    await old.close();
  });

  it('mapError turns browser error names into typed errors and keeps the cause', () => {
    const quota = mapError(new DOMException('full', 'QuotaExceededError'), 'save the record');
    expect(quota).toBeInstanceOf(StorageQuotaError);
    expect(quota.code).toBe('quota');
    expect(quota.message).toMatch(/no more room/);
    expect(quota.cause).toBeInstanceOf(DOMException);
    expect(mapError(new DOMException('v', 'VersionError'))).toBeInstanceOf(StorageVersionError);
    expect(mapError(new DOMException('s', 'SecurityError'))).toBeInstanceOf(StorageUnavailableError);
    const other = mapError(new Error('boom'), 'read records');
    expect(other).toBeInstanceOf(StorageError);
    expect(other.code).toBe('storage');
    expect(other.message).toMatch(/boom/);
    const typed = new StorageBlockedError('x');
    expect(mapError(typed)).toBe(typed);
  });

  it('quota exceeded while writing -> StorageQuotaError and nothing is stored', async () => {
    const s = createIndexedDbStorage(fresh());
    await s.saveRecord(rec({ id: 'before' }));
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function put() { throw new DOMException('quota', 'QuotaExceededError'); };
    try {
      const error = await s.saveRecord(rec({ id: 'too-much' })).catch((e) => e);
      expect(error).toBeInstanceOf(StorageQuotaError);
    } finally {
      IDBObjectStore.prototype.put = original;
    }
    expect((await s.getRecords({})).map((r) => r.id)).toEqual(['before']);
    expect(await s.saveRecord(rec({ id: 'after' }))).toBe('after'); // storage still works afterwards
  });

  it('a record that breaks the envelope stays a plain TypeError (a caller bug, not a storage failure)', async () => {
    const s = createIndexedDbStorage(fresh());
    const error = await s.saveRecord({ userId: 'u' }).catch((e) => e);
    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(StorageError);
  });

  it('after a failed open the next call tries again (no permanently broken storage)', async () => {
    let attempts = 0;
    const real = new IDBFactory();
    const flaky = { open(...args) { attempts += 1; if (attempts === 1) throw new DOMException('not yet', 'SecurityError'); return real.open(...args); } };
    const s = createIndexedDbStorage({ indexedDB: flaky, IDBKeyRange, persist: async () => {} });
    await expect(s.getRecords({})).rejects.toBeInstanceOf(StorageUnavailableError);
    expect(await s.getRecords({})).toEqual([]);
    await s.close();
  });
});

describe('persistent storage request (best effort)', () => {
  it('is requested once after the first open', async () => {
    const persist = vi.fn(async () => true);
    const s = createIndexedDbStorage(fresh({ persist }));
    await s.saveRecord(rec());
    await s.getRecords({});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(persist).toHaveBeenCalledTimes(1);
    await s.close();
    await s.getRecords({}); // the connection is opened again, but the browser is not asked a second time
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(persist).toHaveBeenCalledTimes(1);
    await s.close();
  });

  it('a failing or missing persist() never breaks storage', async () => {
    const s = createIndexedDbStorage(fresh({ persist: () => { throw new Error('nope'); } }));
    expect(await s.saveRecord(rec({ id: 'ok' }))).toBe('ok');
    await requestPersistence(undefined); // no navigator
    await requestPersistence({}); // no navigator.storage
    await requestPersistence({ storage: { persist: () => Promise.reject(new Error('denied')) } }); // rejected
    const persist = vi.fn(async () => false);
    await requestPersistence({ storage: { persist } });
    expect(persist).toHaveBeenCalledTimes(1);
    await s.close();
  });
});

describe('queries use the data correctly', () => {
  it('filters by time range with real instants (indexed path) and combines filters', async () => {
    const s = createIndexedDbStorage(fresh());
    await s.saveRecord(rec({ id: 'a', recordedAt: '2026-11-17T10:00:00Z' }));
    await s.saveRecord(rec({ id: 'b', recordedAt: '2026-11-18T10:00:00.000Z', userId: 'test-user-2' }));
    await s.saveRecord(rec({ id: 'c', recordedAt: '2026-11-19T10:00:00.500Z' }));
    const ids = async (q) => (await s.getRecords(q)).map((r) => r.id);
    expect(await ids({ from: '2026-11-18T00:00:00Z' })).toEqual(['b', 'c']);
    expect(await ids({ to: '2026-11-18T10:00:00Z' })).toEqual(['a', 'b']);
    expect(await ids({ from: '2026-11-17T10:00:00.000Z', to: '2026-11-17T10:00:00.000Z' })).toEqual(['a']);
    expect(await ids({ from: '2026-11-17T00:00:00Z', userId: 'test-user-2' })).toEqual(['b']);
    expect(await ids({ activityId: 'song_word', userId: 'test-user-1' })).toEqual(['a', 'c']);
    await s.close();
  });

  it('works without IDBKeyRange (falls back to a full read and filters in code)', async () => {
    const s = createIndexedDbStorage({ indexedDB: new IDBFactory(), IDBKeyRange: undefined, persist: async () => {} });
    await s.saveRecord(rec({ id: 'a', recordedAt: '2026-11-17T10:00:00.000Z' }));
    await s.saveRecord(rec({ id: 'b', recordedAt: '2026-11-19T10:00:00.000Z' }));
    expect((await s.getRecords({ from: '2026-11-18T00:00:00.000Z' })).map((r) => r.id)).toEqual(['b']);
    await s.close();
  });
});
