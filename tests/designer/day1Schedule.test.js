// Built-in day schedule (src/config/defaultDaySchedule.json): a fresh participant's day 1 = every activity, the day's total fixed at 25 minutes.
// Synthetic records only; no weight or connection-table number is involved.
import { describe, expect, it } from 'vitest';
import { createAllocatingPersonalization } from '../../src/modes/personalization.js';
import { builtinDaySchedule, personalizationStubActivities } from '../../src/modes/modes.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createEmptySettings } from '../../src/designer/model.js';
import { allocateDay, targetSecondsPerActivity, validatePersonalization } from '../../src/designer/allocation.js';
import { parseSettingsJson } from '../../src/designer/io.js';
import { defaultVolume } from '../../src/activities/defaultVolume.js';
import budget from '../../src/config/activityTimeBudget.json';
import preset from '../../src/config/designerPreset.json';
import { flow } from '../counselor/data.test.js';

const EIGHT = ['voice_reaction', 'instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'song_word', 'dictation', 'recall_answer', 'listening_in_noise'];
const NOW = () => new Date(2026, 11, 10, 9, 0, 0); // local 2026-12-10
const doneFlow = (day) => flow({ id: `F-${day}`, data: { day, plan: [{ order: 1, activityId: 'voice_reaction', name: 'v', status: 'completed' }] } });

async function make({ designer = null, flows = [] } = {}) {
  const storage = createMemoryStorage();
  for (const r of flows) await storage.saveRecord(r);
  return createAllocatingPersonalization({ storage, getDesigner: () => designer, now: NOW });
}

describe('the built-in schedule', () => {
  it('is day 1 = all, total 25 minutes, and nothing else', () => {
    expect(builtinDaySchedule()).toEqual([{ fromDay: 1, toDay: 1, mode: 'all', totalMinutes: 25 }]);
    expect(personalizationStubActivities()).toHaveLength(8);
  });
  it('contains no weight and no connection-table number', () => {
    const text = JSON.stringify(builtinDaySchedule());
    expect(text).not.toMatch(/activityElementLinks|weight|rankRatios/);
  });
});

describe('a fresh state (no settings anywhere, no records)', () => {
  it('day 1 returns all 8 activity ids, once each', async () => {
    const p = await make();
    const list = await p.getTodaysActivities('P001');
    expect(list).toHaveLength(8);
    expect(new Set(list).size).toBe(8);
    expect([...list].sort()).toEqual([...EIGHT].sort());
    expect(p.lastAllocation()).toMatchObject({ mode: 'all', reason: 'schedule', dayIndex: 1, settingsVersion: null, usesExample: false });
  });
  it('every activity gets 25 x 60 / 8 = 187.5 s, rounded to the nearest whole second = 188 s', async () => {
    const p = await make();
    await p.getTodaysActivities('P001');
    const chosen = p.lastAllocation().chosen;
    expect(chosen).toHaveLength(8);
    for (const c of chosen) { expect(c.targetSeconds).toBe(188); expect(c.minutes).toBeCloseTo(188 / 60, 9); }
  });
  it('the same list again on the same day (the participant opens the screen twice)', async () => {
    const p = await make();
    const a = await p.getTodaysActivities('P001');
    expect(await p.getTodaysActivities('P001')).toEqual(a);
  });
  it('settings that exist but are not usable (personalization values, connection table incomplete) do not discard day 1', async () => {
    const d = { ...createEmptySettings(), settingsVersion: 3, personalization: { activitiesPerDay: 2 }, activityElementLinks: {} };
    const p = await make({ designer: d });
    expect(await p.getTodaysActivities('P001')).toHaveLength(8);
  });
  it('day 1 still counts as day 1 later the same day, even with an unfinished (nothing completed) day record', async () => {
    const empty = flow({ id: 'F-today', data: { day: '2026-12-10', plan: [{ order: 1, activityId: 'voice_reaction', name: 'v', status: 'pending' }] } });
    const p = await make({ flows: [empty] });
    expect(await p.getTodaysActivities('P001')).toHaveLength(8);
  });
});

describe('day 2 and later keep the old 3-activity stub', () => {
  it('after a completed day 1, today is day 2: the first 3 of the stub list, no allocation snapshot', async () => {
    const p = await make({ flows: [doneFlow('2026-12-09')] });
    expect(await p.getTodaysActivities('P001')).toEqual(['voice_reaction', 'instruction_key', 'cheongbaek_flags']);
    expect(p.lastAllocation()).toBe(null);
  });
  it('a later day is also the stub', async () => {
    const p = await make({ flows: [doneFlow('2026-12-01')] });
    expect(await p.getTodaysActivities('P001')).toEqual(['voice_reaction', 'instruction_key', 'cheongbaek_flags']);
  });
});

describe('time target per activity (totalMinutes)', () => {
  it('rule: round(totalMinutes x 60 / number of activities) to the nearest whole second, .5 goes up', () => {
    expect(targetSecondsPerActivity(25, 8)).toBe(188); // 187.5
    expect(targetSecondsPerActivity(25, 7)).toBe(214); // 214.28
    expect(targetSecondsPerActivity(25, 3)).toBe(500);
    expect(targetSecondsPerActivity(25, 1)).toBe(1500);
    expect(targetSecondsPerActivity(24, 8)).toBe(180);
  });
  it('no usable totalMinutes = null (the old minutes-per-activity applies)', () => {
    for (const v of [undefined, null, 0, -5, '25', Number.NaN]) expect(targetSecondsPerActivity(v, 8)).toBe(null);
    expect(targetSecondsPerActivity(25, 0)).toBe(null);
  });
  it('a row WITHOUT totalMinutes keeps the minutes behavior and writes no targetSeconds', () => {
    const r = allocateDay({ daySchedule: [{ fromDay: 1, toDay: 1, mode: 'all', minutes: 2 }] }, null, {}, {}, [], '2026-12-10', { pool: EIGHT, defaults: { activitiesPerDay: 3, minutes: () => 5 } });
    for (const c of r.snapshot.chosen) { expect(c.minutes).toBe(2); expect('targetSeconds' in c).toBe(false); }
  });
  it('a rotation row with totalMinutes divides by the number of activities that day', () => {
    const r = allocateDay({ daySchedule: [{ fromDay: 1, toDay: 1, mode: 'rotation', count: 3, totalMinutes: 15 }] }, null, {}, {}, [], '2026-12-10', { pool: EIGHT, defaults: { activitiesPerDay: 3, minutes: () => 5 } });
    expect(r.activities).toHaveLength(3);
    for (const c of r.snapshot.chosen) expect(c.targetSeconds).toBe(300);
  });
  it('defaultVolume: a target replaces the fixed volume; without one the fixed volume is unchanged', () => {
    const fixed = defaultVolume(budget, 'cheongbaek_flags', { itemStimulusS: 4, capacity: 100 });
    expect(fixed).toEqual({ blocks: 4, itemsPerBlock: 15 });
    const fitted = defaultVolume(budget, 'cheongbaek_flags', { itemStimulusS: 4, capacity: 100, targetSeconds: 188 });
    expect(fitted.blocks * fitted.itemsPerBlock).toBeLessThan(60);
    expect(fitted.blocks).toBeGreaterThanOrEqual(1);
    expect(defaultVolume(budget, 'cheongbaek_flags', { itemStimulusS: 4, capacity: 100, targetSeconds: null })).toEqual(fixed);
  });
});

describe('settings files: the new field is optional and old versions still load', () => {
  const doc = (rows) => JSON.stringify({ ...createEmptySettings(), personalization: { daySchedule: rows } });
  it('an old saved version (rows without totalMinutes) parses with no error', () => {
    const r = parseSettingsJson(doc([{ fromDay: 1, toDay: 1, mode: 'all', count: 8, minutes: 2 }, { fromDay: 2, toDay: 6, mode: 'rotation', count: 3, minutes: 5 }]));
    expect(r.errors).toEqual([]);
    expect(r.settings.personalization.daySchedule[0]).toEqual({ fromDay: 1, toDay: 1, mode: 'all', count: 8, minutes: 2 });
  });
  it('a version with totalMinutes parses and keeps the field', () => {
    const r = parseSettingsJson(doc([{ fromDay: 1, toDay: 1, mode: 'all', totalMinutes: 25 }]));
    expect(r.errors).toEqual([]);
    expect(r.settings.personalization.daySchedule[0].totalMinutes).toBe(25);
  });
  it('null / empty totalMinutes is accepted (cleared in the designer screen); 0 and text are errors', () => {
    expect(validatePersonalization({ daySchedule: [{ fromDay: 1, toDay: 1, mode: 'all', totalMinutes: null }] }).errors).toEqual([]);
    expect(validatePersonalization({ daySchedule: [{ fromDay: 1, toDay: 1, mode: 'all', totalMinutes: 0 }] }).errors.join()).toContain('totalMinutes');
    expect(validatePersonalization({ daySchedule: [{ fromDay: 1, toDay: 1, mode: 'all', totalMinutes: 'x' }] }).errors.join()).toContain('totalMinutes');
  });
  it('designerPreset.json: day 1 = all + totalMinutes 25; the other rows are as before', () => {
    const rows = preset.personalization.daySchedule;
    expect(rows[0]).toEqual({ fromDay: 1, toDay: 1, mode: 'all', count: 8, totalMinutes: 25 });
    expect(rows.slice(1)).toEqual([
      { fromDay: 2, toDay: 6, mode: 'rotation', count: 3, minutes: 5 },
      { fromDay: 7, toDay: 13, mode: 'allocation', count: 3, minutes: 5 },
      { fromDay: 14, toDay: 14, mode: 'all', count: 8, minutes: 3 },
    ]);
    expect(validatePersonalization(preset.personalization).errors).toEqual([]);
  });
});
