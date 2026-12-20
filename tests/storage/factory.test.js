import { describe, it, expect, vi, afterEach } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { BACKENDS, StorageUnavailableError, assertStorage, createStorage, defaultBackend } from '../../src/storage/index.js';

const rec = (over = {}) => ({ userId: 'test-user-1', activityId: 'song_word', recordedAt: '2026-11-18T09:00:00.000Z', data: {}, ...over });

afterEach(() => vi.unstubAllGlobals());

describe('createStorage', () => {
  it('in tests (no window) the default is the in-memory backend', async () => {
    expect(defaultBackend({})).toBe('memory');
    const s = createStorage();
    assertStorage(s);
    expect(await s.saveRecord(rec())).toMatch(/^mem-/);
  });

  it('in a browser (a window exists) the default is IndexedDB', () => {
    expect(defaultBackend({ window: {} })).toBe('indexeddb');
  });

  it("backend: 'memory' and backend: 'indexeddb' both give the same interface", async () => {
    for (const options of [{ backend: 'memory' }, { backend: 'indexeddb', indexedDB: new IDBFactory(), IDBKeyRange, persist: async () => {} }]) {
      const s = createStorage(options);
      assertStorage(s);
      const id = await s.saveRecord(rec());
      expect(await s.getRecords({ ids: [id] })).toEqual([{ ...rec(), id, recordSchemaVersion: 1 }]);
      await s.close?.();
    }
  });

  it('options for IndexedDB are passed through (database name)', async () => {
    const indexedDB = new IDBFactory();
    const a = createStorage({ backend: 'indexeddb', indexedDB, IDBKeyRange, dbName: 'one', persist: async () => {} });
    const b = createStorage({ backend: 'indexeddb', indexedDB, IDBKeyRange, dbName: 'two', persist: async () => {} });
    await a.saveRecord(rec());
    expect(await b.getRecords({})).toEqual([]);
    await a.close();
    await b.close();
  });

  it('an unknown backend is a TypeError that names the choices', () => {
    expect(() => createStorage({ backend: 'cloud' })).toThrow(TypeError);
    expect(() => createStorage({ backend: 'cloud' })).toThrow(/indexeddb or memory/);
    expect([...BACKENDS]).toEqual(['indexeddb', 'memory']);
  });

  it('in a browser WITHOUT IndexedDB the default does not fall back to memory silently: calls fail with StorageUnavailableError', async () => {
    vi.stubGlobal('window', {}); // pretend to be a browser; Node has no global indexedDB
    const s = createStorage();
    const error = await s.saveRecord(rec()).catch((e) => e);
    expect(error).toBeInstanceOf(StorageUnavailableError);
  });

  it('the app code can use the storage knowing only the interface (no backend name needed)', async () => {
    const storage = createStorage(); // memory here, IndexedDB in a browser
    for (const method of ['saveRecord', 'getRecords', 'listRecords', 'deleteRecord']) expect(typeof storage[method]).toBe('function');
  });
});
