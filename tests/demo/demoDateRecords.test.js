import { describe, it, expect } from 'vitest';
import { createDemoNow } from '../../src/demo/demoMode.js';
import { runActivity } from '../../src/activities/framework/index.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { dayOfRecord } from '../../src/designer/allocationInputs.js';
import { dayIndexOf } from '../../src/designer/allocation.js';

const tiny = { id: 'instruction_key', blockCount: () => 1, async runBlock(ctx) { await ctx.runProblem('p1', async () => {}); ctx.completeTrial(); } };
const real = () => new Date(2026, 11, 20, 14, 5, 6, 7);
const run = async (now) => {
  const storage = createMemoryStorage();
  await runActivity({ activity: tiny, services: { clock: { now: () => 0 }, storage, ui: {}, doc: null, win: null }, identity: { userId: 'P001', mode: 'regular' }, settings: {}, stimulusSetVersion: 'v', ...(now ? { now } : {}) });
  return storage.getRecords({});
};

describe('?demoDate shifts recordedAt', () => {
  it('createDemoNow keeps the time of day on the demo date', () => {
    const t = createDemoNow({ search: '?demoDate=2026-12-03', real })();
    expect([t.getFullYear(), t.getMonth(), t.getDate(), t.getHours(), t.getMinutes(), t.getSeconds()]).toEqual([2026, 11, 3, 14, 5, 6]);
    expect(createDemoNow({ search: '', real })).toBe(real);
  });
  it('activity records are saved with the shifted time; without it they keep the real time', async () => {
    const now = createDemoNow({ search: '?demoDate=2026-01-05', real: () => new Date() });
    const recs = await run(now);
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) expect(new Date(r.recordedAt).getFullYear()).toBe(2026);
    for (const r of recs) expect(new Date(r.recordedAt).getMonth() === 0 && new Date(r.recordedAt).getDate() === 5).toBe(true);
    const plain = await run(null);
    expect(Math.abs(Date.parse(plain[0].recordedAt) - Date.now())).toBeLessThan(60000);
  });
  it('day numbering: day 1 = earliest record date (KST), later shifted dates count on', () => {
    const d1 = dayOfRecord(new Date(2026, 0, 5, 12).toISOString());
    expect(dayIndexOf([{ date: d1 }], '2026-01-07')).toBe(3);
    expect(dayIndexOf([], d1)).toBe(1);
  });
});
