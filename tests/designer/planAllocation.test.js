// 개별 선택이 배정에 들어가는 방식: 후보 풀만 줄이고 엔진은 그대로. 선택이 없으면 지금 동작 그대로. 첫날(모두 하는 날)은 선택을 무시. 불러오기·캐시.
import { describe, expect, it } from 'vitest';
import { createAllocatingPersonalization, createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createPlanLoader } from '../../src/storage/planLoader.js';
import { createEmptySettings } from '../../src/designer/model.js';
import { getActivePlan, setActivePlan } from '../../src/designer/activePlan.js';

const POOL = ['song_word', 'dictation', 'voice_reaction', 'recall_answer', 'shape_direction_switch'];
const ELEMENT_OF = { song_word: 'sustained', dictation: 'working_memory', voice_reaction: 'selective', recall_answer: 'inhibition', shape_direction_switch: 'switching' };
const ELEMS = ['selective', 'sustained', 'switching', 'inhibition', 'working_memory', 'processing_speed'];
const designer = (personalization) => ({ ...createEmptySettings(), settingsVersion: 4, personalization, activityElementLinks: Object.fromEntries(POOL.map((a) => [a, Object.fromEntries(ELEMS.map((e) => [e, e === ELEMENT_OF[a] ? 1 : 0]))])) });
const NOW = () => new Date(2026, 11, 10, 9, 0, 0);
async function make({ plan, personalization = { activitiesPerDay: 2, startupDays: 5 } }) {
  const stub = createPersonalizationStub({ todaysActivities: ['voice_reaction', 'song_word', 'dictation'], count: 3 });
  return createAllocatingPersonalization({ stub, storage: createMemoryStorage(), getDesigner: () => designer(personalization), getPlan: () => plan, now: NOW, pool: POOL, defaults: { activitiesPerDay: 2, minutes: () => 5 }, builtinSchedule: [] });
}

describe('plan and allocation', () => {
  it('no plan = exactly today\'s result, and no planUsed on the snapshot', async () => {
    const without = await (await make({ plan: null })).getTodaysActivities('P1');
    const all = await make({ plan: { version: 1, document: { schemaVersion: 1, activities: POOL, rule: 'none' } } }); // a plan that keeps every activity changes nothing either
    expect(await all.getTodaysActivities('P1')).toEqual(without);
    const none = await make({ plan: null }); await none.getTodaysActivities('P1'); expect(none.lastAllocation().planUsed).toBeUndefined();
  });
  it('a plan narrows the candidates: only its activities can be chosen; the snapshot says which plan version was used', async () => {
    const p = await make({ plan: { version: 3, document: { schemaVersion: 1, activities: ['dictation', 'recall_answer', 'voice_reaction'], rule: 'none' } } });
    const today = await p.getTodaysActivities('P1');
    expect(today).toHaveLength(2); expect(today.every((a) => ['dictation', 'recall_answer', 'voice_reaction'].includes(a))).toBe(true);
    expect(p.lastAllocation().planUsed).toEqual({ version: 3 });
  });
  it('a schedule day of mode "all" ignores the plan (everything on the first day)', async () => {
    const p = await make({ plan: { version: 1, document: { schemaVersion: 1, activities: ['dictation'], rule: 'none' } }, personalization: { activitiesPerDay: 2, daySchedule: [{ fromDay: 1, toDay: 1, mode: 'all' }] } });
    const today = await p.getTodaysActivities('P1');
    expect([...today].sort()).toEqual([...POOL].sort()); expect(p.lastAllocation().planUsed).toBeUndefined();
  });
});

describe('plan loader (participant side)', () => {
  const kvOf = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
  it('server value is applied and cached; offline uses the cache for the same user; nothing selected = null', async () => {
    const kv = kvOf(); const doc = { schemaVersion: 1, activities: ['dictation'], rule: 'none' };
    await createPlanLoader({ api: { get: async () => ({ ok: true, body: { version: 2, document: doc } }) }, kv, userCode: 'S-0001' }).load();
    expect(getActivePlan()).toEqual({ version: 2, document: doc });
    await createPlanLoader({ api: { get: async () => { throw new Error('offline'); } }, kv, userCode: 'S-0001' }).load();
    expect(getActivePlan().version).toBe(2); // from the cache
    await createPlanLoader({ api: { get: async () => { throw new Error('offline'); } }, kv, userCode: 'S-0002' }).load();
    expect(getActivePlan()).toBeNull(); // another user: no cache of theirs
    await createPlanLoader({ api: { get: async () => ({ ok: true, body: { version: null, document: null } }) }, kv, userCode: 'S-0001' }).load();
    expect(getActivePlan()).toBeNull(); setActivePlan(null);
  });
});
