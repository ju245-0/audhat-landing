import { describe, expect, it } from 'vitest';
import { allocateDay, validatePersonalization } from '../../src/designer/allocation.js';
import { buildDemoSchedule, createDemoNow } from '../../src/demo/demoMode.js';

const POOL = ['listening_in_noise', 'recall_answer', 'song_word', 'shape_direction_switch', 'cheongbaek_flags', 'instruction_key', 'dictation', 'voice_reaction'];
const run = (day) => allocateDay({ daySchedule: buildDemoSchedule() }, null, {}, {}, day === 1 ? [] : [{ date: '2026-12-01', activities: ['x'] }], day === 1 ? '2026-12-01' : `2026-12-${String(day).padStart(2, '0')}`, { pool: POOL });

describe('demo plan', () => {
  it('gives the specified 7 days, and every activity appears 5 times', () => {
    const count = {};
    for (let d = 1; d <= 7; d += 1) {
      const r = run(d);
      expect(r.snapshot.dayIndex).toBe(d);
      expect(r.activities).toHaveLength(d === 1 || d === 7 ? 5 : 3);
      expect(r.snapshot.chosen[0].targetSeconds).toBe(d === 1 || d === 7 ? 240 : 300);
      for (const a of r.activities) count[a] = (count[a] ?? 0) + 1;
    }
    expect(Object.values(count)).toEqual([5, 5, 5, 5, 5]);
  });
  it('is valid as a daySchedule', () => {
    expect(validatePersonalization({ daySchedule: buildDemoSchedule() }).errors).toEqual([]);
  });
  it('the demo clock moves only the date', () => {
    const real = () => new Date(2026, 11, 19, 10, 30, 5);
    const d = createDemoNow({ search: '?demoDate=2026-12-20', real })();
    expect([d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([11, 20, 10, 30]);
    expect(createDemoNow({ search: '?demoDate=bad', real })()).toEqual(real());
  });
});
