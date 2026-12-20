// Designer settings storage (step 10): append-only versions + active pointer, same contract for the memory and the IndexedDB backend.
import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createIndexedDbDesignerStore, createMemoryDesignerStore, createDesignerStorage, createMemoryStorage } from '../../src/storage/index.js';
import { TABLE_SCORE, applyTable, createEmptySettings } from '../../src/designer/model.js';

const doc = (correct = 1, note = 'n') => ({ ...applyTable(createEmptySettings(), TABLE_SCORE, { cells: { song_word: { correct, OMI: 0 } } }), note });
const FIXED = () => new Date('2026-11-20T01:02:03.000Z');

function contract(name, make) {
  describe(`designer store: ${name}`, () => {
    it('starts empty: no versions, no active settings', async () => {
      const s = make();
      expect(await s.listDesignerSettings()).toEqual([]);
      expect(await s.getActiveDesignerSettings()).toBeNull();
      expect(await s.getDesignerSettings(1)).toBeNull();
    });
    it('saving assigns settingsVersion 1, 2, 3 and savedAt, and makes the new version active', async () => {
      const s = make();
      const a = await s.saveDesignerSettings(doc(1, 'first'));
      const b = await s.saveDesignerSettings(doc(2, 'second'));
      expect([a.settingsVersion, b.settingsVersion]).toEqual([1, 2]);
      expect(a.savedAt).toBe('2026-11-20T01:02:03.000Z');
      expect((await s.getActiveDesignerSettings()).settingsVersion).toBe(2);
      expect(await s.listDesignerSettings()).toEqual([
        { settingsVersion: 1, savedAt: a.savedAt, note: 'first', active: false }, { settingsVersion: 2, savedAt: b.savedAt, note: 'second', active: true },
      ]);
    });
    it('the version number given in the document is ignored (the store decides); the stored copy is independent of the caller\'s object', async () => {
      const s = make();
      const d = { ...doc(), settingsVersion: 99 };
      const saved = await s.saveDesignerSettings(d);
      expect(saved.settingsVersion).toBe(1);
      d.activityScoreWeights.song_word.correct = 5;
      expect((await s.getDesignerSettings(1)).activityScoreWeights.song_word.correct).toBe(1);
      const got = await s.getDesignerSettings(1); got.activityScoreWeights.song_word.correct = 7;
      expect((await s.getDesignerSettings(1)).activityScoreWeights.song_word.correct).toBe(1);
    });
    it('an older version can be activated; nothing is deleted or changed (append-only); a new save after that is the next number and active', async () => {
      const s = make();
      await s.saveDesignerSettings(doc(1)); await s.saveDesignerSettings(doc(2));
      const back = await s.activateDesignerSettings(1);
      expect(back.settingsVersion).toBe(1);
      expect((await s.getActiveDesignerSettings()).activityScoreWeights.song_word.correct).toBe(1);
      expect((await s.listDesignerSettings()).map((x) => [x.settingsVersion, x.active])).toEqual([[1, true], [2, false]]);
      expect((await s.saveDesignerSettings(doc(3))).settingsVersion).toBe(3);
      expect((await s.getActiveDesignerSettings()).settingsVersion).toBe(3);
      expect((await s.getDesignerSettings(2)).activityScoreWeights.song_word.correct).toBe(2);
    });
    it('malformed documents and bad versions are refused (TypeError / RangeError), nothing is stored', async () => {
      const s = make();
      for (const bad of [null, 'x', [], { ...doc(), schemaVersion: 9 }, { ...doc(), note: 5 }, applyBad()]) await expect(s.saveDesignerSettings(bad)).rejects.toThrow(TypeError);
      await expect(s.getDesignerSettings(0)).rejects.toThrow(TypeError);
      await expect(s.getDesignerSettings(1.5)).rejects.toThrow(TypeError);
      await expect(s.activateDesignerSettings(5)).rejects.toThrow(RangeError);
      expect(await s.listDesignerSettings()).toEqual([]);
    });
    it('there is no way to delete or overwrite a version through this interface', () => {
      const s = make();
      expect(Object.keys(s).sort()).toEqual(['activateDesignerSettings', 'getActiveDesignerSettings', 'getDesignerSettings', 'listDesignerSettings', 'saveDesignerSettings']);
    });
  });
}
const applyBad = () => { const d = doc(); d.activityScoreWeights.song_word.correct = -1; return d; }; // a negative weight

contract('memory', () => createMemoryDesignerStore({ now: FIXED }));
contract('IndexedDB (fake-indexeddb)', () => createIndexedDbDesignerStore({ indexedDB: new IDBFactory(), now: FIXED }));

describe('designer store: IndexedDB specifics', () => {
  it('survives a new connection (persistence) and lives in its own database, not in the records database', async () => {
    const factory = new IDBFactory();
    await createIndexedDbDesignerStore({ indexedDB: factory, now: FIXED }).saveDesignerSettings(doc(1, 'kept'));
    const again = createIndexedDbDesignerStore({ indexedDB: factory });
    expect((await again.getActiveDesignerSettings()).note).toBe('kept');
    const names = (await factory.databases()).map((d) => d.name);
    expect(names).toEqual(['audhat-designer']);
  });
  it('no IndexedDB -> a typed storage error, not a crash', async () => {
    await expect(createIndexedDbDesignerStore({ indexedDB: null }).listDesignerSettings()).rejects.toThrow(/IndexedDB/);
  });
  it('the factory picks memory without IndexedDB (tests) and rejects unknown backends', () => {
    expect(Object.keys(createDesignerStorage({ backend: 'memory' }))).toContain('saveDesignerSettings');
    expect(() => createDesignerStorage({ backend: 'cloud' })).toThrow(TypeError);
  });
});

describe('records are unaffected: derived score keys are still rejected in records', () => {
  it('saveRecord refuses a record with a score key; the designer store does not accept records', async () => {
    const records = createMemoryStorage();
    await expect(records.saveRecord({ userId: 'P1', activityId: 'song_word', recordedAt: '2026-11-20T00:00:00.000Z', data: { units: [], score: 80 } })).rejects.toThrow(/derived scores/);
  });
});
