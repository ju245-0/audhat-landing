import { describe, it, expect, vi } from 'vitest';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import {
  EXPORT_FORMAT, EXPORT_SCHEMA_VERSION, StorageError, StorageFormatError, createIndexedDbStorage, createMemoryStorage,
  downloadJson, exportFilename, exportRecords, exportToJson, importRecords, parseExport, readTextFile,
} from '../../src/storage/index.js';

const backends = {
  memory: () => createMemoryStorage(),
  indexeddb: () => createIndexedDbStorage({ indexedDB: new IDBFactory(), IDBKeyRange, persist: async () => {} }),
};
const rec = (over = {}) => ({
  id: 'r1', userId: 'test-user-1', activityId: 'song_word', sessionId: 'S1', kind: 'session',
  recordedAt: '2026-11-18T09:00:00.000Z', data: { units: [{ id: 'u1', tags: ['HIT'], measures: { rt_ms: 500 } }] }, ...over,
});
const fixedNow = () => new Date('2026-11-18T12:34:56.000Z');
const docOf = (records, over = {}) => ({ format: EXPORT_FORMAT, schemaVersion: EXPORT_SCHEMA_VERSION, exportedAt: '2026-11-18T12:00:00.000Z', records, ...over });

describe.each(Object.entries(backends))('export / import with %s storage', (name, make) => {
  it('export: one JSON document with format, schemaVersion, exportedAt and the records', async () => {
    const s = make();
    await s.saveRecord(rec({ id: 'a' }));
    await s.saveRecord(rec({ id: 'b', recordedAt: '2026-11-18T10:00:00.000Z' }));
    const doc = await exportRecords(s, {}, { now: fixedNow });
    expect(doc).toEqual({ format: 'audhat-records', schemaVersion: 1, exportedAt: '2026-11-18T12:34:56.000Z', records: await s.getRecords({}) });
    expect(doc.records.map((r) => r.id)).toEqual(['a', 'b']);
    expect(JSON.parse(exportToJson(doc))).toEqual(doc); // survives being written to a file
  });

  it('export can be limited with the same filter as getRecords', async () => {
    const s = make();
    await s.saveRecord(rec({ id: 'a', userId: 'test-user-1' }));
    await s.saveRecord(rec({ id: 'b', userId: 'test-user-2' }));
    expect((await exportRecords(s, { userId: 'test-user-2' })).records.map((r) => r.id)).toEqual(['b']);
  });

  it('round trip: export -> import into a fresh storage -> identical records', async () => {
    const source = make();
    await source.saveRecord(rec({ id: 'a', recordedAt: '2026-11-17T10:00:00.000Z' }));
    await source.saveRecord(rec({ id: 'b', sessionId: 'S2', data: { units: [{ id: 'u9', tags: ['WRG', 'LAT'], measures: { rt_ms: 1200 }, attrs: { cue: 'switch' } }], note: '한글 메모' } }));
    await source.saveRecord({ id: 'c', userId: 'test-user-2', activityId: 'recall_answer', recordedAt: '2026-11-18T09:00:00.000Z', data: {} }); // no sessionId, no kind
    const text = exportToJson(await exportRecords(source));
    const target = make();
    const report = await importRecords(target, text);
    expect(report).toEqual({ added: 3, overwritten: 0, skipped: 0, rejected: [] });
    expect(await target.getRecords({})).toEqual(await source.getRecords({}));
    expect(await target.listRecords({})).toEqual(await source.listRecords({}));
  });

  it("default mode 'skip-existing': an existing id is NEVER overwritten", async () => {
    const s = make();
    await s.saveRecord(rec({ id: 'a', data: { original: true } }));
    const report = await importRecords(s, docOf([rec({ id: 'a', data: { replaced: true } }), rec({ id: 'b' })]));
    expect(report).toEqual({ added: 1, overwritten: 0, skipped: 1, rejected: [] });
    expect((await s.getRecords({ ids: ['a'] }))[0].data).toEqual({ original: true });
    expect((await s.getRecords({})).map((r) => r.id).sort()).toEqual(['a', 'b']);
  });

  it("importing the same file twice adds nothing the second time", async () => {
    const s = make();
    const doc = docOf([rec({ id: 'a' }), rec({ id: 'b' })]);
    expect(await importRecords(s, doc)).toMatchObject({ added: 2, skipped: 0 });
    expect(await importRecords(s, doc)).toMatchObject({ added: 0, skipped: 2 });
    expect(await s.getRecords({})).toHaveLength(2);
  });

  it("mode 'overwrite' (asked for explicitly) replaces existing ids", async () => {
    const s = make();
    await s.saveRecord(rec({ id: 'a', data: { original: true } }));
    const report = await importRecords(s, docOf([rec({ id: 'a', data: { replaced: true } }), rec({ id: 'b' })]), { mode: 'overwrite' });
    expect(report).toEqual({ added: 1, overwritten: 1, skipped: 0, rejected: [] });
    expect((await s.getRecords({ ids: ['a'] }))[0].data).toEqual({ replaced: true });
  });

  it('the same id twice in one file: skip-existing keeps the first, overwrite keeps the last', async () => {
    const twice = docOf([rec({ id: 'a', data: { n: 1 } }), rec({ id: 'a', data: { n: 2 } })]);
    const keepFirst = make();
    expect(await importRecords(keepFirst, twice)).toMatchObject({ added: 1, skipped: 1 });
    expect((await keepFirst.getRecords({}))[0].data).toEqual({ n: 1 });
    const keepLast = make();
    expect(await importRecords(keepLast, twice, { mode: 'overwrite' })).toMatchObject({ added: 1, overwritten: 1 });
    expect((await keepLast.getRecords({}))[0].data).toEqual({ n: 2 });
  });

  it('records that break the rules are rejected with their index and a reason; the good ones are still imported', async () => {
    const s = make();
    const good = rec({ id: 'good' });
    const bad = [
      { ...rec({ id: 'x1' }), userId: undefined },
      { ...rec({ id: 'x2' }), activityId: '' },
      { ...rec({ id: 'x3' }), recordedAt: undefined },
      rec({ id: 'x4', recordedAt: 'yesterday' }),
      (({ id, ...withoutId }) => withoutId)(rec()), // the id key is missing (as in a real JSON file)
      rec({ id: 'x6', data: 'not an object' }),
      'just text', null, 42,
    ];
    const doc = docOf([bad[0], bad[1], bad[2], bad[3], good, bad[4], bad[5], bad[6], bad[7], bad[8]]);
    const report = await importRecords(s, doc);
    expect(report.added).toBe(1);
    expect(report.rejected.map((r) => r.index)).toEqual([0, 1, 2, 3, 5, 6, 7, 8, 9]);
    expect(report.rejected[0].reason).toMatch(/userId/);
    expect(report.rejected[1].reason).toMatch(/activityId/);
    expect(report.rejected[2].reason).toMatch(/recordedAt/);
    expect(report.rejected[3].reason).toMatch(/recordedAt/);
    expect(report.rejected[4].reason).toMatch(/id is required/);
    expect(report.rejected[5].reason).toMatch(/data/);
    expect(report.rejected.every((r) => typeof r.reason === 'string' && r.reason.length > 0)).toBe(true);
    expect((await s.getRecords({})).map((r) => r.id)).toEqual(['good']);
  });

  it('accepts JSON text as well as an object', async () => {
    const s = make();
    expect(await importRecords(s, JSON.stringify(docOf([rec({ id: 'a' })])))).toMatchObject({ added: 1 });
  });

  it('an empty export imports as 0 added', async () => {
    expect(await importRecords(make(), docOf([]))).toEqual({ added: 0, overwritten: 0, skipped: 0, rejected: [] });
  });

  it('keeps the file order for records with the same time', async () => {
    const s = make();
    await importRecords(s, docOf([rec({ id: 'z' }), rec({ id: 'a' }), rec({ id: 'm' })]));
    expect((await s.getRecords({})).map((r) => r.id)).toEqual(['z', 'a', 'm']);
  });

  it('a deleted record is not in a later export, and importing that export does not bring it back', async () => {
    const s = make();
    await s.saveRecord(rec({ id: 'a' }));
    await s.saveRecord(rec({ id: 'b' }));
    await s.deleteRecord('a');
    const doc = await exportRecords(s);
    expect(doc.records.map((r) => r.id)).toEqual(['b']);
    const target = make();
    await importRecords(target, doc);
    expect((await target.getRecords({})).map((r) => r.id)).toEqual(['b']);
  });

  it('recordSchemaVersion survives export -> import (default 1 and an explicit 2)', async () => {
    const source = make();
    await source.saveRecord(rec({ id: 'a' }));
    await source.saveRecord(rec({ id: 'b', recordSchemaVersion: 2 }));
    const target = make();
    await importRecords(target, exportToJson(await exportRecords(source)));
    expect((await target.getRecords({})).map((r) => [r.id, r.recordSchemaVersion])).toEqual([['a', 1], ['b', 2]]);
  });

  it('stimulusSetVersion survives export -> import, and records without it stay without it', async () => {
    const source = make();
    await source.saveRecord(rec({ id: 'a', stimulusSetVersion: 'legacy-v0' }));
    await source.saveRecord(rec({ id: 'b' }));
    const target = make();
    const report = await importRecords(target, exportToJson(await exportRecords(source)));
    expect(report.rejected).toEqual([]);
    const [a, b] = await target.getRecords({});
    expect(a.stimulusSetVersion).toBe('legacy-v0');
    expect('stimulusSetVersion' in b).toBe(false);
    const bad = await importRecords(make(), docOf([rec({ id: 'x', stimulusSetVersion: '' })]));
    expect(bad.rejected).toHaveLength(1);
  });

  it('an imported record without recordSchemaVersion gets 1; bad versions, derived scores and bad userIds are rejected with a reason', async () => {
    const s = make();
    const report = await importRecords(s, docOf([
      rec({ id: 'ok' }),
      rec({ id: 'v', recordSchemaVersion: 1.5 }),
      rec({ id: 'sc', data: { units: [], activityScore: 80 } }),
      rec({ id: 'u', userId: '   ' }),
    ]));
    expect(report.added).toBe(1);
    expect(report.rejected.map((r) => r.index)).toEqual([1, 2, 3]);
    expect(report.rejected[1].reason).toMatch(/derived scores must not be stored/);
    expect((await s.getRecords({}))[0].recordSchemaVersion).toBe(1);
  });

  it('handles more records than one id lookup chunk (500)', async () => {
    const s = make();
    const n = name === 'memory' ? 1100 : 520;
    const records = Array.from({ length: n }, (_, i) => rec({ id: `id-${i}`, recordedAt: new Date(Date.UTC(2026, 10, 18, 0, 0, 0, i)).toISOString() }));
    expect(await importRecords(s, docOf(records))).toMatchObject({ added: n, skipped: 0 });
    expect(await importRecords(s, docOf(records))).toMatchObject({ added: 0, skipped: n });
  });
});

describe('import across backends', () => {
  it('memory -> IndexedDB and IndexedDB -> memory give the same records', async () => {
    const mem = createMemoryStorage();
    await mem.saveRecord(rec({ id: 'a' }));
    await mem.saveRecord(rec({ id: 'b', recordedAt: '2026-11-18T08:00:00.000Z' }));
    const idb = backends.indexeddb();
    await importRecords(idb, await exportRecords(mem));
    expect(await idb.getRecords({})).toEqual(await mem.getRecords({}));
    const back = createMemoryStorage();
    await importRecords(back, exportToJson(await exportRecords(idb)));
    expect(await back.getRecords({})).toEqual(await mem.getRecords({}));
  });
});

describe('document checks (typed StorageFormatError)', () => {
  const reject = (input, pattern) => {
    expect(() => parseExport(input)).toThrow(StorageFormatError);
    expect(() => parseExport(input)).toThrow(pattern);
  };

  it('rejects text that is not JSON, and values that are not documents', () => {
    reject('{not json', /not valid JSON/);
    reject('"just a string"', /not an AUDHAT/);
    reject('[1, 2]', /not an AUDHAT/);
    reject('null', /not an AUDHAT/);
    reject(42, /not an AUDHAT/);
  });

  it('rejects a wrong or missing format', () => {
    reject(docOf([], { format: 'something-else' }), /format/);
    reject(docOf([], { format: undefined }), /format/);
  });

  it('rejects a missing, invalid, or NEWER schemaVersion', () => {
    reject(docOf([], { schemaVersion: undefined }), /schemaVersion/);
    reject(docOf([], { schemaVersion: 0 }), /schemaVersion/);
    reject(docOf([], { schemaVersion: 1.5 }), /schemaVersion/);
    reject(docOf([], { schemaVersion: '1' }), /schemaVersion/);
    reject(docOf([], { schemaVersion: EXPORT_SCHEMA_VERSION + 1 }), /newer version/);
    expect(() => parseExport(docOf([], { schemaVersion: EXPORT_SCHEMA_VERSION }))).not.toThrow();
  });

  it('rejects a document without a records list', () => {
    reject(docOf(undefined), /records/);
    reject(docOf('x'), /records/);
  });

  it('importRecords stops before touching the storage when the document is not valid', async () => {
    const s = createMemoryStorage();
    await s.saveRecord(rec({ id: 'keep' }));
    await expect(importRecords(s, docOf([rec({ id: 'new' })], { schemaVersion: 99 }))).rejects.toBeInstanceOf(StorageFormatError);
    expect((await s.getRecords({})).map((r) => r.id)).toEqual(['keep']);
    await expect(importRecords(s, docOf([]), { mode: 'merge' })).rejects.toBeInstanceOf(TypeError);
  });

  it('a StorageFormatError is a StorageError with code "format"', () => {
    try { parseExport('x'); } catch (error) {
      expect(error).toBeInstanceOf(StorageError);
      expect(error.code).toBe('format');
    }
  });
});

describe('storage failing half way', () => {
  it('the error carries importReport with what was done so far; nothing is lost silently', async () => {
    const base = createMemoryStorage();
    let calls = 0;
    const flaky = {
      listRecords: (q) => base.listRecords(q),
      saveRecord: async (r) => { calls += 1; if (calls === 3) throw new StorageError('disk full', { code: 'quota' }); return base.saveRecord(r); },
    };
    const error = await importRecords(flaky, docOf([rec({ id: 'a' }), rec({ id: 'b' }), rec({ id: 'c' }), rec({ id: 'd' })])).catch((e) => e);
    expect(error.message).toBe('disk full');
    expect(error.importReport).toMatchObject({ added: 2, skipped: 0 });
    expect((await base.getRecords({})).map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('browser file helpers (small stubs, no real browser)', () => {
  const makeEnv = () => {
    const link = { click: vi.fn(), remove: vi.fn() };
    const body = { appendChild: vi.fn() };
    const created = [];
    const env = {
      document: { createElement: vi.fn(() => link), body },
      URL: { createObjectURL: vi.fn((blob) => { created.push(blob); return 'blob:fake-1'; }), revokeObjectURL: vi.fn() },
      Blob,
      setTimeout: (fn) => fn(),
    };
    return { env, link, body, created };
  };

  it('downloadJson makes a JSON Blob, clicks a temporary link, then frees the address', async () => {
    const { env, link, body, created } = makeEnv();
    const text = exportToJson(docOf([rec()]));
    const used = downloadJson(text, 'my-file.json', env);
    expect(used).toBe('my-file.json');
    expect(env.document.createElement).toHaveBeenCalledWith('a');
    expect(link.href).toBe('blob:fake-1');
    expect(link.download).toBe('my-file.json');
    expect(body.appendChild).toHaveBeenCalledWith(link);
    expect(link.click).toHaveBeenCalledTimes(1);
    expect(link.remove).toHaveBeenCalledTimes(1);
    expect(env.URL.revokeObjectURL).toHaveBeenCalledWith('blob:fake-1');
    expect(created[0].type).toBe('application/json');
    expect(await created[0].text()).toBe(text);
  });

  it('downloadJson without a browser explains what is missing', () => {
    expect(() => downloadJson('{}', 'x.json', { document: null, URL: null, Blob: null })).toThrow(/browser/);
  });

  it('exportFilename: audhat-records-<date>.json', () => {
    expect(exportFilename(new Date('2026-11-18T23:59:59.000Z'))).toBe('audhat-records-2026-11-18.json');
  });

  it('readTextFile reads a File and its text can be imported', async () => {
    const s = createMemoryStorage();
    const file = new File([exportToJson(docOf([rec({ id: 'from-file' })]))], 'records.json', { type: 'application/json' });
    expect(await importRecords(s, await readTextFile(file))).toMatchObject({ added: 1 });
    await expect(readTextFile(null)).rejects.toBeInstanceOf(TypeError);
    await expect(readTextFile({})).rejects.toBeInstanceOf(TypeError);
  });
});
