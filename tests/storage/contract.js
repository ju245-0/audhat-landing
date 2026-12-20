// Reusable contract tests for any storage implementation (in-memory now, IndexedDB or server storage later).
// A future implementation passes `createStorage` (a function returning a FRESH, empty storage) to runStorageContract.
import { describe, it, expect } from 'vitest';
import { MAX_USER_ID_LENGTH, assertStorage } from '../../src/storage/index.js';

const rec = (over = {}) => ({
  userId: 'test-user-1',
  activityId: 'song_word',
  sessionId: 'S1',
  kind: 'trial',
  recordedAt: '2026-11-18T09:00:00.000Z',
  data: { tag: 'HIT', rt_ms: 640 },
  ...over,
});

export function runStorageContract(label, createStorage) {
  describe(`storage contract: ${label}`, () => {
    it('has exactly the four interface methods', () => {
      assertStorage(createStorage());
      expect(() => assertStorage({ saveRecord() {} })).toThrow(TypeError);
    });

    it('saves a record and returns an id; getRecords returns it unchanged plus the id', async () => {
      const s = createStorage();
      const id = await s.saveRecord(rec());
      expect(typeof id).toBe('string');
      expect(await s.getRecords({})).toEqual([{ ...rec(), id, recordSchemaVersion: 1 }]);
    });

    it('keeps a caller-supplied id, and saving the same id again replaces the record (upsert)', async () => {
      const s = createStorage();
      expect(await s.saveRecord(rec({ id: 'r1' }))).toBe('r1');
      await s.saveRecord(rec({ id: 'r1', data: { tag: 'OMI' } }));
      const all = await s.getRecords({});
      expect(all).toHaveLength(1);
      expect(all[0].data).toEqual({ tag: 'OMI' });
    });

    it('returns copies: changing a returned record, or the object that was saved, does not change what is stored', async () => {
      const s = createStorage();
      const input = rec({ id: 'r1' });
      await s.saveRecord(input);
      input.data.tag = 'CHANGED';
      const first = await s.getRecords({});
      first[0].data.tag = 'CHANGED_TOO';
      expect((await s.getRecords({}))[0].data.tag).toBe('HIT');
    });

    it('listRecords returns the same matches without the data payload', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'r1' }));
      const list = await s.listRecords({});
      expect(list).toEqual([{ id: 'r1', userId: 'test-user-1', activityId: 'song_word', sessionId: 'S1', kind: 'trial', recordSchemaVersion: 1, recordedAt: '2026-11-18T09:00:00.000Z' }]);
      expect('data' in list[0]).toBe(false);
    });

    it('filters by userId, activityId, sessionId, kind, ids, and the inclusive from/to range', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'a', recordedAt: '2026-11-16T10:00:00.000Z' }));
      await s.saveRecord(rec({ id: 'b', recordedAt: '2026-11-17T10:00:00.000Z', userId: 'test-user-2' }));
      await s.saveRecord(rec({ id: 'c', recordedAt: '2026-11-18T10:00:00.000Z', activityId: 'cheongbaek_flags', sessionId: 'S2', kind: 'session' }));
      const ids = async (q) => (await s.getRecords(q)).map((r) => r.id);
      expect(await ids({ userId: 'test-user-2' })).toEqual(['b']);
      expect(await ids({ activityId: 'cheongbaek_flags' })).toEqual(['c']);
      expect(await ids({ sessionId: 'S2' })).toEqual(['c']);
      expect(await ids({ kind: 'trial' })).toEqual(['a', 'b']);
      expect(await ids({ ids: ['b', 'zzz'] })).toEqual(['b']);
      expect(await ids({ from: '2026-11-17T10:00:00.000Z' })).toEqual(['b', 'c']); // from is inclusive
      expect(await ids({ to: '2026-11-17T10:00:00.000Z' })).toEqual(['a', 'b']); // to is inclusive
      expect(await ids({ from: '2026-11-17T00:00:00.000Z', to: '2026-11-17T23:59:59.999Z', userId: 'test-user-2' })).toEqual(['b']);
      expect(await ids({ userId: 'nobody' })).toEqual([]);
      expect(await ids({})).toEqual(['a', 'b', 'c']);
    });

    it('returns records oldest recordedAt first, and in save order when the time is equal', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'late', recordedAt: '2026-11-18T12:00:00.000Z' }));
      await s.saveRecord(rec({ id: 'early', recordedAt: '2026-11-18T08:00:00.000Z' }));
      await s.saveRecord(rec({ id: 'tie1', recordedAt: '2026-11-18T10:00:00.000Z' }));
      await s.saveRecord(rec({ id: 'tie2', recordedAt: '2026-11-18T10:00:00.000Z' }));
      expect((await s.getRecords({})).map((r) => r.id)).toEqual(['early', 'tie1', 'tie2', 'late']);
    });

    it('compares and orders recordedAt as instants even when the text precision differs', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'x', recordedAt: '2026-11-18T09:00:00Z' }));
      await s.saveRecord(rec({ id: 'y', recordedAt: '2026-11-18T08:59:59.999Z' }));
      expect((await s.getRecords({})).map((r) => r.id)).toEqual(['y', 'x']);
      expect((await s.getRecords({ from: '2026-11-18T09:00:00.000Z', to: '2026-11-18T09:00:00.000Z' })).map((r) => r.id)).toEqual(['x']);
    });

    it('rejects a malformed query with TypeError (unknown field, wrong type, bad date)', async () => {
      const s = createStorage();
      await s.saveRecord(rec());
      for (const bad of [{ nope: 1 }, { userId: 5 }, { userId: '' }, { ids: 'a' }, { ids: [1] }, { from: 'yesterday' }, { to: 5 }, null, []]) {
        await expect(s.getRecords(bad), JSON.stringify(bad)).rejects.toThrow(TypeError);
        await expect(s.listRecords(bad), JSON.stringify(bad)).rejects.toThrow(TypeError);
      }
    });

    it('an empty ids list matches nothing; from later than to matches nothing', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'a' }));
      expect(await s.getRecords({ ids: [] })).toEqual([]);
      expect(await s.getRecords({ from: '2026-11-19T00:00:00.000Z', to: '2026-11-18T00:00:00.000Z' })).toEqual([]);
    });

    it('keeps many records and many saves at once consistent', async () => {
      const s = createStorage();
      const ids = await Promise.all(Array.from({ length: 40 }, (_, i) => s.saveRecord(rec({ recordedAt: `2026-11-18T09:00:${String(i % 60).padStart(2, '0')}.000Z`, data: { i } }))));
      expect(new Set(ids).size).toBe(40);
      const all = await s.getRecords({});
      expect(all).toHaveLength(40);
      expect(all.map((r) => r.data.i)).toEqual(Array.from({ length: 40 }, (_, i) => i)); // time order, which here equals save order
    });

    it('works with no query argument', async () => {
      const s = createStorage();
      await s.saveRecord(rec());
      expect(await s.getRecords()).toHaveLength(1);
      expect(await s.listRecords()).toHaveLength(1);
    });

    it('rejects records that do not follow the envelope or cannot be stored as JSON', async () => {
      const s = createStorage();
      const bad = [
        null, 'text', [],
        rec({ userId: '' }), rec({ userId: undefined }), { ...rec(), activityId: 5 },
        rec({ recordedAt: '2026-11-18' }), rec({ recordedAt: 'yesterday' }),
        rec({ data: undefined }), rec({ data: [] }), rec({ data: 'x' }),
        rec({ id: 5 }), rec({ sessionId: '' }),
        rec({ data: { x: undefined } }), rec({ data: { x: NaN } }), rec({ data: { x: Infinity } }),
        rec({ data: { x: () => 1 } }), rec({ data: { x: new Date() } }), rec({ data: { x: new Map() } }),
        rec({ data: { nested: [1, { y: undefined }] } }),
      ];
      for (const record of bad) await expect(s.saveRecord(record), JSON.stringify(record)).rejects.toThrow(TypeError);
      expect(await s.getRecords({})).toEqual([]); // nothing was stored
    });

    it('accepts nested JSON data (arrays, objects, null, booleans, numbers, strings)', async () => {
      const s = createStorage();
      const data = { trials: [{ tag: 'COR', rt_ms: 512.5, flags: [true, false, null] }], note: '한글 메모' };
      const id = await s.saveRecord(rec({ data }));
      expect((await s.getRecords({ ids: [id] }))[0].data).toEqual(data);
    });

    it('userId is a participant code: any characters allowed, but not empty, not only whitespace, not too long', async () => {
      const s = createStorage();
      for (const userId of ['P-0042', '참가자 7', 'a b/c.d', 'x'.repeat(MAX_USER_ID_LENGTH)]) {
        await expect(s.saveRecord(rec({ userId })), userId).resolves.toEqual(expect.any(String));
      }
      for (const userId of [' ', '\t\n', 'x'.repeat(MAX_USER_ID_LENGTH + 1)]) {
        await expect(s.saveRecord(rec({ userId })), JSON.stringify(userId)).rejects.toThrow(TypeError);
      }
      expect(await s.getRecords({})).toHaveLength(4);
    });

    it('recordSchemaVersion defaults to 1, keeps a given integer, and rejects anything else', async () => {
      const s = createStorage();
      const a = await s.saveRecord(rec());
      const b = await s.saveRecord(rec({ recordSchemaVersion: 3 }));
      const byId = Object.fromEntries((await s.getRecords({})).map((r) => [r.id, r.recordSchemaVersion]));
      expect(byId).toEqual({ [a]: 1, [b]: 3 });
      for (const bad of [0, -1, 1.5, '1', null, NaN]) {
        await expect(s.saveRecord(rec({ recordSchemaVersion: bad })), String(bad)).rejects.toThrow(TypeError);
      }
      expect(await s.getRecords({})).toHaveLength(2);
    });

    it('rejects derived-score keys inside data at any depth (raw data only), with a clear message', async () => {
      const s = createStorage();
      const bad = [
        { score: 80 }, { activityScore: 1 }, { elementScore: 1 }, { indicatorScore: 1 },
        { units: [{ tags: ['HIT'], elementScore: 3 }] }, { a: { b: { c: [{ score: 1 }] } } },
        { activity_score: 1 }, { ActivityScore: 1 }, { 'indicator-score': 1 },
        { points: 12 }, { grade: 'B' }, { rating: 4 }, { units: [{ Grade: 'A' }] }, { a: [{ RATING: 1 }] },
      ];
      for (const data of bad) {
        const error = await s.saveRecord(rec({ data })).catch((e) => e);
        expect(error, JSON.stringify(data)).toBeInstanceOf(TypeError);
        expect(error.message).toMatch(/derived scores must not be stored/);
      }
      expect(await s.getRecords({})).toEqual([]);
      // names that merely contain the word, and raw measures, are fine
      await s.saveRecord(rec({ data: { scoreboard: 1, pointsSource: 1, gradeLevel: 2, rt_ms: 500, tags: ['HIT'], units: [{ tag: 'FA', measures: { rt_ms: 400 } }] } }));
      expect(await s.getRecords({})).toHaveLength(1);
    });

    it('stimulusSetVersion is optional: kept as given, never filled in, and bad values are rejected', async () => {
      const s = createStorage();
      const a = await s.saveRecord(rec({ stimulusSetVersion: 'legacy-v0' }));
      const b = await s.saveRecord(rec());
      const c = await s.saveRecord(rec({ stimulusSetVersion: 'x'.repeat(64) }));
      const all = Object.fromEntries((await s.getRecords({})).map((r) => [r.id, r]));
      expect(all[a].stimulusSetVersion).toBe('legacy-v0');
      expect('stimulusSetVersion' in all[b]).toBe(false);
      expect(all[c].stimulusSetVersion).toHaveLength(64);
      expect((await s.listRecords({ ids: [a] }))[0].stimulusSetVersion).toBe('legacy-v0');
      for (const bad of ['', '   ', 5, null, ['legacy-v0'], 'x'.repeat(65)]) {
        await expect(s.saveRecord(rec({ stimulusSetVersion: bad })), JSON.stringify(bad)).rejects.toThrow(TypeError);
      }
      expect(await s.getRecords({})).toHaveLength(3);
    });

    it('mode, partial and completedTrials are optional, validated, kept, never filled in; mode is a query filter', async () => {
      const s = createStorage();
      const a = await s.saveRecord(rec({ mode: 'regular' }));
      const b = await s.saveRecord(rec({ mode: 'test', partial: true, completedTrials: 3 }));
      const c = await s.saveRecord(rec()); // an older record without them
      const all = Object.fromEntries((await s.getRecords({})).map((r) => [r.id, r]));
      expect(all[b]).toMatchObject({ mode: 'test', partial: true, completedTrials: 3 });
      expect(['mode', 'partial', 'completedTrials'].some((k) => k in all[c])).toBe(false);
      expect((await s.getRecords({ mode: 'test' })).map((r) => r.id)).toEqual([b]);
      expect((await s.listRecords({ mode: 'regular' })).map((r) => r.id)).toEqual([a]);
      expect((await s.listRecords({ mode: 'regular' }))[0].mode).toBe('regular');
      expect(await s.getRecords({ mode: 'demo' })).toEqual([]);
      for (const bad of [{ mode: 'Regular' }, { mode: '' }, { mode: 5 }, { mode: null }, { partial: 'yes' }, { partial: 1 }, { completedTrials: -1 }, { completedTrials: 1.5 }, { completedTrials: '3' }]) {
        await expect(s.saveRecord(rec(bad)), JSON.stringify(bad)).rejects.toThrow(TypeError);
      }
      await expect(s.getRecords({ mode: 'weird' })).resolves.toEqual([]); // [ASSUMPTION] an unknown mode in a query just matches nothing
      await expect(s.getRecords({ mode: '' })).rejects.toThrow(TypeError);
      expect(await s.getRecords({})).toHaveLength(3);
    });

    it('deleteRecord removes one record by id and says whether it existed', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'a' }));
      await s.saveRecord(rec({ id: 'b' }));
      expect(await s.deleteRecord('a')).toBe(true);
      expect((await s.getRecords({})).map((r) => r.id)).toEqual(['b']);
      expect((await s.listRecords({})).map((r) => r.id)).toEqual(['b']);
      expect(await s.getRecords({ ids: ['a'] })).toEqual([]);
      expect(await s.getRecords({ userId: 'test-user-1', activityId: 'song_word' })).toHaveLength(1);
    });

    it('deleting a missing id (or the same id twice) is not an error and returns false', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'a' }));
      expect(await s.deleteRecord('nope')).toBe(false);
      expect(await s.deleteRecord('a')).toBe(true);
      expect(await s.deleteRecord('a')).toBe(false);
      expect(await s.getRecords({})).toEqual([]);
    });

    it('deleteRecord rejects a bad id with TypeError and deletes nothing', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'a' }));
      for (const bad of ['', 5, null, undefined, {}, ['a']]) await expect(s.deleteRecord(bad), String(bad)).rejects.toThrow(TypeError);
      expect(await s.getRecords({})).toHaveLength(1);
    });

    it('a deleted id can be saved again, and goes after the records saved meanwhile', async () => {
      const s = createStorage();
      await s.saveRecord(rec({ id: 'a' }));
      await s.saveRecord(rec({ id: 'b' }));
      await s.deleteRecord('a');
      await s.saveRecord(rec({ id: 'a', data: { tag: 'NEW' } }));
      expect((await s.getRecords({})).map((r) => r.id)).toEqual(['b', 'a']); // equal recordedAt: save order
    });

    it('storages created separately do not share records', async () => {
      const a = createStorage();
      const b = createStorage();
      await a.saveRecord(rec());
      expect(await b.getRecords({})).toEqual([]);
    });
  });
}
