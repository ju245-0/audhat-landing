// The hook in src/modes/personalization.js: allocation when the designer filled in personalization + links, otherwise the stub. NO real weights: fixtures only.
import { describe, expect, it } from 'vitest';
import { createAllocatingPersonalization, createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createEmptySettings } from '../../src/designer/model.js';
import { tagsOf } from '../../src/designer/dictionary.js';
import { newFlowRecord } from '../../src/flow/flowRecords.js';
import { session, flow } from '../counselor/data.test.js';

const POOL = ['song_word', 'dictation', 'voice_reaction', 'recall_answer', 'shape_direction_switch'];
const ELEMENT_OF = { song_word: 'sustained', dictation: 'working_memory', voice_reaction: 'selective', recall_answer: 'inhibition', shape_direction_switch: 'switching' };
const CORRECT = { song_word: 'HIT', dictation: 'COR', voice_reaction: 'HIT', recall_answer: 'COR', shape_direction_switch: 'COR' };
const ELEMS = ['selective', 'sustained', 'switching', 'inhibition', 'working_memory', 'processing_speed'];

/** A designer document in which each pool activity has one rate value (correct / trial count) feeding ONE element. */
function designerDoc(extra = {}) {
  const doc = { ...createEmptySettings(), settingsVersion: 4, activityElementLinks: {}, calcValueMaps: {}, elementMaps: {}, ...extra };
  for (const a of POOL) {
    const cols = [...tagsOf(a), 'trial_count'];
    doc.calcValueMaps[a] = { acc: { type: 'rate', num: Object.fromEntries(cols.map((c) => [c, c === CORRECT[a] ? 1 : 0])), den: Object.fromEntries(cols.map((c) => [c, c === 'trial_count' ? 1 : 0])) } };
    doc.elementMaps[a] = { [ELEMENT_OF[a]]: { num: { acc: 1 }, den: {} } };
    doc.activityElementLinks[a] = Object.fromEntries(ELEMS.map((e) => [e, e === ELEMENT_OF[a] ? 1 : 0]));
  }
  return doc;
}
const unit = (id, tag) => ({ id, tags: [tag], measures: {}, attrs: {} });
/** accuracy per activity: how many of 4 units are right */
const sessionOf = (act, right, day, id) => session({ id, activityId: act, sessionId: id, recordedAt: `${day}T03:00:00.000Z`, data: { units: Array.from({ length: 4 }, (_, i) => unit(`${id}:${i}`, i < right ? CORRECT[act] : 'OMI')) } });
const NOW = () => new Date(2026, 11, 10, 9, 0, 0); // local 2026-12-10

async function setup({ designer, flows = [], sessions = [] }) {
  const storage = createMemoryStorage();
  for (const r of [...flows, ...sessions]) await storage.saveRecord(r);
  const stub = createPersonalizationStub({ todaysActivities: ['voice_reaction', 'song_word', 'dictation'], count: 3 });
  // builtinSchedule: [] = these tests are about the designer-settings paths; the built-in day schedule has its own file (day1Schedule.test.js)
  return createAllocatingPersonalization({ stub, storage, getDesigner: () => designer, now: NOW, pool: POOL, defaults: { activitiesPerDay: 3, minutes: () => 5 }, builtinSchedule: [] });
}

describe('getTodaysActivities', () => {
  it('without designer settings (or without personalization values) it is exactly the stub', async () => {
    for (const designer of [null, createEmptySettings(), designerDoc()]) {
      const p = await setup({ designer });
      expect(await p.getTodaysActivities('P001')).toEqual(['voice_reaction', 'song_word', 'dictation']);
      expect(p.lastAllocation()).toBe(null);
    }
  });
  it('with incomplete links it stays on the stub', async () => {
    const d = designerDoc({ personalization: { activitiesPerDay: 2 } });
    delete d.activityElementLinks.dictation;
    expect(await (await setup({ designer: d })).getTodaysActivities('P001')).toEqual(['voice_reaction', 'song_word', 'dictation']);
  });
  it('with personalization values and links but no data yet: rotation (scores missing), N from the settings', async () => {
    const p = await setup({ designer: designerDoc({ personalization: { activitiesPerDay: 2 } }) });
    const list = await p.getTodaysActivities('P001');
    expect(list.length).toBe(2);
    expect(p.lastAllocation()).toMatchObject({ mode: 'rotation', reason: 'scores_missing', settingsVersion: 4 });
  });
  it('with data it allocates by the lowest element score and returns a snapshot', async () => {
    const sessions = [
      sessionOf('song_word', 3, '2026-12-08', 's1'), sessionOf('dictation', 4, '2026-12-08', 's2'), sessionOf('voice_reaction', 2, '2026-12-08', 's3'),
      sessionOf('recall_answer', 1, '2026-12-08', 's4'), sessionOf('shape_direction_switch', 3, '2026-12-08', 's5'),
    ];
    const flows = [flow({ id: 'F1', data: { day: '2026-12-08', plan: POOL.map((a, i) => ({ order: i + 1, activityId: a, name: a, status: 'completed' })) } })];
    const p = await setup({ designer: designerDoc({ personalization: { activitiesPerDay: 2, rankRatios: [10, 1, 1, 1, 1] } }), flows, sessions });
    const list = await p.getTodaysActivities('P001');
    const snap = p.lastAllocation();
    expect(snap.mode).toBe('allocation');
    expect(snap.ranks).toMatchObject({ inhibition: 1, selective: 2, switching: 4, sustained: 3, working_memory: 5 });
    expect(snap.elementScores.inhibition.value).toBeCloseTo(0.25, 5);
    expect(snap.activityScores).toBeDefined();
    expect(list.length).toBe(2);
    expect(snap.chosen.map((c) => c.id)).toEqual(list);
    expect(snap.usesExample).toBe(false);
    expect((await p.getTodaysActivities('P001'))).toEqual(list); // deterministic
  });
  it('an example marker in the used tables sets usesExample on the snapshot', async () => {
    const d = designerDoc({ personalization: { activitiesPerDay: 2 }, exampleCells: { personalization: { activitiesPerDay: { value: true } } } });
    const p = await setup({ designer: d });
    await p.getTodaysActivities('P001');
    expect(p.lastAllocation().usesExample).toBe(true);
  });
});

describe('data.allocation on the day-session record', () => {
  const plan = [{ activityId: 'dictation', name: 'd', plannedBlocks: 1, plannedItemsPerBlock: 1 }];
  it('is stored when given and kept out of the preference object', () => {
    const rec = newFlowRecord({ id: 'F', userId: 'P', mode: 'regular', plan, preference: { todays: ['dictation'], chosen: 'dictation', allocation: { algorithmVersion: 'alloc-1', chosen: [{ id: 'dictation' }] } } });
    expect(rec.data.allocation.algorithmVersion).toBe('alloc-1');
    expect(rec.data.preference).toEqual({ todays: ['dictation'], chosen: 'dictation' });
  });
  it('old shape is unchanged (no allocation key, same preference)', () => {
    const rec = newFlowRecord({ id: 'F', userId: 'P', mode: 'regular', plan, preference: { todays: ['dictation'], chosen: null } });
    expect('allocation' in rec.data).toBe(false);
    expect(rec.data.preference).toEqual({ todays: ['dictation'], chosen: null });
    expect(newFlowRecord({ id: 'F', userId: 'P', mode: 'test', plan }).data.preference).toBe(null);
  });
  it('the storage accepts the snapshot (no derived-score key names)', async () => {
    const storage = createMemoryStorage();
    const rec = newFlowRecord({ id: 'F', userId: 'P', mode: 'regular', plan, preference: { todays: ['dictation'], chosen: null, allocation: { elementScores: { inhibition: { value: 0.2, type: 'rate', ranked: true } }, activityScores: { dictation: 80 }, chosen: [{ id: 'dictation', minutes: 5, gain: 0.1 }] } } });
    await expect(storage.saveRecord(rec)).resolves.toBeDefined();
  });
});

describe('inputs of the allocation', () => {
  const sessions = () => [
    sessionOf('song_word', 3, '2026-12-08', 's1'), sessionOf('song_word', 1, '2026-12-09', 's1b'), sessionOf('dictation', 4, '2026-12-08', 's2'), sessionOf('voice_reaction', 2, '2026-12-08', 's3'),
    sessionOf('recall_answer', 1, '2026-12-08', 's4'), sessionOf('shape_direction_switch', 3, '2026-12-08', 's5'),
  ];
  it('the element scores used for the ranking are IDENTICAL to the displayed ones (②→요소 maps + the same aggregation), not a link-weighted average', async () => {
    const { evaluateWithSettings } = await import('../../src/designer/evaluate.js');
    const { aggregateOverTime } = await import('../../src/scoring_v3/index.js');
    const { retagRecord } = await import('../../src/designer/retag.js');
    const { allocationInputs } = await import('../../src/designer/allocationInputs.js');
    // unequal link weights: a link-weighted mean would differ from the plain aggregation
    const designer = designerDoc();
    designer.activityElementLinks.song_word = { ...designer.activityElementLinks.song_word, sustained: 0.3 };
    const recs = sessions();
    const sessionResults = recs.map((r) => ({ activityId: r.activityId, sessionId: r.id, recordedAt: r.recordedAt, result: evaluateWithSettings(designer, r.activityId, retagRecord(r, designer).units) }));
    const shown = aggregateOverTime(sessionResults, { period: { from: '1970-01-01T00:00:00.000Z', to: '9999-12-31T00:00:00.000Z' } }).elements;
    const used = allocationInputs({ designer, sessionRecords: recs, beforeDate: '2026-12-10', date: '2026-12-10' }).elementScores;
    for (const e of ['selective', 'sustained', 'switching', 'inhibition', 'working_memory']) expect(used[e].value, e).toBe(shown[e].value);
    expect(used.sustained.value).toBeCloseTo(0.5, 5); // (0.75 + 0.25) / 2 sessions
  });
  it('ms-type or count-type element results never enter the ranking', async () => {
    const { allocationInputs } = await import('../../src/designer/allocationInputs.js');
    const designer = designerDoc();
    designer.calcValueMaps.song_word.acc.type = 'time_ms';
    const r = allocationInputs({ designer, sessionRecords: sessions(), beforeDate: '2026-12-10', date: '2026-12-10' });
    expect(r.elementScores.sustained.status).toBe('unset');
  });
  it('activity scores come only from the last activityScoreWindowDays days (day 7 before is in, day 8 before is out); no record -> no score', async () => {
    const { allocationInputs } = await import('../../src/designer/allocationInputs.js');
    const designer = designerDoc();
    const recs = [sessionOf('song_word', 4, '2026-12-03', 'in'), sessionOf('dictation', 4, '2026-12-02', 'out')];
    const r = allocationInputs({ designer, sessionRecords: recs, beforeDate: '2026-12-10', date: '2026-12-10', windowDays: 7 });
    expect(Object.keys(r.activityScores)).toEqual(['song_word']);
    expect(Object.keys(allocationInputs({ designer, sessionRecords: recs, beforeDate: '2026-12-10', date: '2026-12-10', windowDays: 8 }).activityScores).sort()).toEqual(['dictation', 'song_word']);
    expect(allocationInputs({ designer, sessionRecords: [], beforeDate: '2026-12-10', date: '2026-12-10' }).activityScores).toEqual({});
  });
  it('the hook uses the window and the policy "once": the ranking does not change from one day to the next', async () => {
    const mk = (day) => flow({ id: `F${day}`, data: { day, plan: POOL.map((a, i) => ({ order: i + 1, activityId: a, name: a, status: 'completed' })) } });
    const designer = designerDoc({ personalization: { activitiesPerDay: 2, minExposure: Object.fromEntries(POOL.map((a) => [a, 0])) } });
    const mkHook = async (now, extraSessions) => {
      const storage = createMemoryStorage();
      for (const r of [mk('2026-12-01'), mk('2026-12-02'), ...sessions(), ...extraSessions]) await storage.saveRecord(r);
      return createAllocatingPersonalization({ stub: createPersonalizationStub({ todaysActivities: POOL, count: 2 }), storage, getDesigner: () => designer, now, pool: POOL, defaults: { activitiesPerDay: 2, minutes: () => 5 } });
    };
    const h1 = await mkHook(() => new Date(2026, 11, 10, 9), []);
    await h1.getTodaysActivities('P001'); const first = h1.lastAllocation();
    // later data (worse inhibition scores) arrives AFTER the first allocation day: "once" keeps the ranking
    const h2 = await mkHook(() => new Date(2026, 11, 14, 9), [sessionOf('recall_answer', 4, '2026-12-11', 'late1'), sessionOf('voice_reaction', 0, '2026-12-12', 'late2')]);
    await h2.getTodaysActivities('P001'); const later = h2.lastAllocation();
    expect(first.recomputePolicy).toBe('once'); expect(first.activityScoreWindowDays).toBe(7);
    expect(later.ranks).toEqual(first.ranks);
    expect(later.elementScores).toEqual(first.elementScores);
  });
});

describe('choosing the preferred activity', () => {
  it('accepts every activity the allocation showed, even ones the stub list does not contain; rejects others', async () => {
    const hook = await setup({ designer: designerDoc({ personalization: { activitiesPerDay: 5 } }) });
    const shown = await hook.getTodaysActivities('u1');
    expect(shown.length).toBeGreaterThan(0);
    for (const id of shown) await expect(hook.onPreferenceSelected('u1', id)).resolves.not.toThrow();
    const outside = POOL.find((id) => !shown.includes(id));
    if (outside) await expect(hook.onPreferenceSelected('u1', outside)).rejects.toThrow(RangeError);
  });
  it('the stub path still checks against the stub list', async () => {
    const hook = await setup({ designer: null });
    const shown = await hook.getTodaysActivities('u1');
    await expect(hook.onPreferenceSelected('u1', shown[0])).resolves.not.toThrow();
    await expect(hook.onPreferenceSelected('u1', 'recall_answer')).rejects.toThrow(RangeError);
  });
});

describe('the shown list and the choice check never disagree (the example preset, as the dev accounts use it)', () => {
  const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const presetDoc = async () => ({ ...(await import('../../src/config/designerPreset.json')).default, settingsVersion: 1 });
  for (const days of [0, 1, 5]) {
    it(`with ${days} past day(s): every activity of the list is accepted when the list is passed, and also by the hook alone; nothing else is`, async () => {
      const designer = await presetDoc();
      const storage = createMemoryStorage();
      for (let back = days; back >= 1; back -= 1) {
        const d = new Date(NOW().getTime() - back * 86400000);
        await storage.saveRecord(flow({ id: `F${back}`, recordedAt: d.toISOString(), data: { status: 'completed', day: dayOf(d), plan: [{ activityId: 'song_word', status: 'completed' }] } }));
      }
      const hook = createAllocatingPersonalization({ storage, getDesigner: () => designer, now: NOW });
      const shown = await hook.getTodaysActivities('u1');
      expect(shown.length).toBeGreaterThan(0);
      for (const id of shown) {
        await expect(hook.onPreferenceSelected('u1', id, shown)).resolves.not.toThrow();
        await expect(hook.onPreferenceSelected('u1', id)).resolves.not.toThrow();
      }
      await expect(hook.onPreferenceSelected('u1', 'not_an_activity', shown)).rejects.toThrow(RangeError);
    });
  }
});
