// Hard rule: an activity appears at most once in one day's allocation. Numbers are TEST FIXTURES only.
import { describe, expect, it } from 'vitest';
import { addDaysToDate, allocateDay } from '../../src/designer/allocation.js';

const ELEMS = ['selective', 'sustained', 'switching', 'inhibition', 'working_memory', 'processing_speed'];
const oneHot = (e) => Object.fromEntries(ELEMS.map((x) => [x, x === e ? 1 : 0]));
const MAIN = ELEMS.slice(0, 5);
const pool = ['noise', 'b', 'c', 'd', 'e', 'f'];
const links = { noise: oneHot('selective'), b: oneHot('sustained'), c: oneHot('switching'), d: oneHot('inhibition'), e: oneHot('working_memory'), f: oneHot('sustained') };
const scores = { selective: 0.1, sustained: 0.6, switching: 0.5, inhibition: 0.4, working_memory: 0.7 }; // selective is the lowest and has ONE supplier
const defaults = { activitiesPerDay: 3, minutes: () => 5 };
const D0 = '2026-12-01';
const settings = (over = {}) => ({ activitiesPerDay: 3, startupDays: 0, ...over });

describe('one activity at most once a day', () => {
  it('the only supplier of the lowest element is chosen once, never repeated to fill the exposure gap', () => {
    for (const count of [3, 5, 8]) {
      const history = [];
      for (let n = 1; n <= 20; n += 1) {
        const date = addDaysToDate(D0, n - 1);
        const r = allocateDay(settings({ activitiesPerDay: count }), links, scores, {}, history, date, { defaults, pool });
        expect(new Set(r.activities).size, `day ${n}`).toBe(r.activities.length);
        expect(r.activities.filter((a) => a === 'noise').length).toBeLessThanOrEqual(1);
        expect(r.activities.length).toBeLessThanOrEqual(pool.length);
        expect(new Set(r.snapshot.chosen.map((c) => c.id)).size).toBe(r.snapshot.chosen.length);
        history.push({ date, activities: r.activities });
      }
    }
  });
  it('a pool with a duplicated id still gives distinct activities', () => {
    const r = allocateDay(settings(), links, scores, {}, [], D0, { defaults, pool: ['noise', 'noise', 'b', 'c'] });
    expect(r.activities).toHaveLength(3); expect(new Set(r.activities).size).toBe(3);
  });
  it('rotation and schedule modes also never repeat', () => {
    const r = allocateDay(settings({ daySchedule: [{ fromDay: 1, toDay: 1, mode: 'rotation', count: 9 }] }), links, scores, {}, [], D0, { defaults, pool });
    expect(new Set(r.activities).size).toBe(r.activities.length);
  });
  it('the snapshot still shows target against actual exposure and the number of suppliers (the supply gap stays visible)', () => {
    const r = allocateDay(settings(), links, scores, {}, [], D0, { defaults, pool });
    expect(r.snapshot.mode).toBe('allocation');
    expect(Object.keys(r.snapshot.targetShares).sort()).toEqual([...MAIN].sort());
    expect(Object.keys(r.snapshot.actualShares).sort()).toEqual([...MAIN].sort());
    expect(r.snapshot.suppliers.selective).toBe(1); expect(r.snapshot.suppliers.sustained).toBe(2);
    const gap = r.snapshot.targetShares.selective - r.snapshot.actualShares.selective;
    expect(Number.isFinite(gap)).toBe(true);
  });
});
