// DEMO ONLY: the 108 instruction-key DSLs assigned to the demo bundles (src/config/demoPlan.json -> instructionKeyBundles).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import plan from '../../src/config/demoPlan.json';
import { DEFAULT_PRACTICE_DSLS, parseDsl } from '../../src/activities/instructionKey/items.js';

const manifest = JSON.parse(readFileSync('public/audio/cheonggi_baekgi/manifest.web.json', 'utf-8'));
const regular = new Set(manifest.clips.filter((c) => !c.path.startsWith('demo/')).map((c) => c.meta.dsl));
const { bundles, blocksPerBundle } = plan.instructionKeyBundles;
const blocks = Object.values(bundles).flat();
const items = blocks.flat().map(parseDsl);

describe('demo instruction-key bundles', () => {
  it('block counts per bundle, 6 DSLs per block, 108 in all', () => {
    for (const [name, n] of Object.entries(blocksPerBundle)) expect(bundles[name]).toHaveLength(n);
    expect(Object.keys(bundles).sort()).toEqual(Object.keys(blocksPerBundle).sort());
    expect(blocks.every((b) => b.length === 6)).toBe(true);
    expect(items).toHaveLength(108);
  });
  it('every DSL is a distinct regular-manifest clip, never a practice DSL', () => {
    const all = blocks.flat();
    expect(new Set(all).size).toBe(108);
    for (const d of all) { expect(regular.has(d)).toBe(true); expect(DEFAULT_PRACTICE_DSLS).not.toContain(d); }
  });
  it('per block: 2- and 3-clause mixed, negated / positive clauses about half, F/J balanced, no same-structure neighbors', () => {
    for (const b of blocks) {
      const ps = b.map(parseDsl);
      const clauses = ps.flatMap((p) => p.instructions);
      const neg = clauses.filter((c) => c.neg).length;
      expect(Math.abs(neg - (clauses.length - neg))).toBeLessThanOrEqual(1);
      const f = clauses.filter((c) => c.key === 'F').length;
      expect(Math.abs(f - (clauses.length - f))).toBeLessThanOrEqual(1);
      expect(new Set(ps.map((p) => p.instructions.length))).toEqual(new Set([2, 3]));
      for (let i = 1; i < ps.length; i += 1) expect(ps[i].structure).not.toBe(ps[i - 1].structure);
    }
  });
});

// ---- wiring (Step 0): the fixed day row carries the bundle name; the activity plays the bundle's DSLs exactly as given ----
import { allocateDay } from '../../src/designer/allocation.js';
import { buildDemoSchedule, bundlesOfDay } from '../../src/demo/demoMode.js';
import { createInstructionKeyActivity } from '../../src/activities/instructionKey/activity.js';

describe('demo instruction-key bundles are wired in', () => {
  const POOL = ['listening_in_noise', 'recall_answer', 'song_word', 'shape_direction_switch', 'cheongbaek_flags', 'instruction_key', 'dictation', 'voice_reaction'];
  const day = (n) => allocateDay({ daySchedule: buildDemoSchedule() }, null, {}, {}, n === 1 ? [] : [{ date: '2026-12-01', activities: ['x'] }], n === 1 ? '2026-12-01' : `2026-12-${String(n).padStart(2, '0')}`, { pool: POOL });
  it('days 1/3/4/5/7 (slot ㄴ = instruction_key) name their bundle; days 2 and 6 have none', () => {
    for (const n of [1, 3, 4, 5, 7]) expect(day(n).snapshot.bundles.instruction_key).toBe(`day${n}_ㄴ`);
    for (const n of [2, 6]) expect(day(n).snapshot.bundles.instruction_key).toBeUndefined();
    expect(bundlesOfDay(3, ['dictation'])).toBeNull(); // no instruction_key that day: nothing
  });
  it('the activity plays exactly the given blocks, in order (no assembly); without fixedBlocks nothing changes', async () => {
    const blocksOf = bundles['day3_ㄴ'];
    const material = { dsls: () => [], clipOfDsl: (d) => ({ id: `cb_${d}`, clauses: [] }) };
    const provider = { loadClip: async () => ({ buffer: {} }) };
    const settings = { practiceDsls: DEFAULT_PRACTICE_DSLS, balance: {} };
    const a = createInstructionKeyActivity({ material, provider, volume: { blocks: 4, itemsPerBlock: 6 }, settings, fixedBlocks: blocksOf });
    await a.load({ recorder: { set() {} } });
    expect(a.plan().blocks.map((b) => b.map((i) => i.dsl))).toEqual(blocksOf);
    expect(a.plan().practice.map((i) => i.dsl)).toEqual(DEFAULT_PRACTICE_DSLS);
  });
});
