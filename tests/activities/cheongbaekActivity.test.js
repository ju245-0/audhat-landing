import { describe, it, expect } from 'vitest';
import settings from '../../src/stimuli/legacy/cheongbaek_flags.settings.json';
import { createCheongbaekActivity, rescoreUnits } from '../../src/activities/cheongbaekFlags/activity.js';
import { validateUnit } from '../../src/scoring_v3/tags.js';
import { manifestOf, perfOf, runWith } from './harness.js';

const FOLDERS = { cheongbaek_flags: manifestOf('cheongbaek_flags').clips };

async function run({ answer, volume = { blocks: 1, itemsPerBlock: 6 }, seed = 5 } = {}) {
  return runWith({
    activityId: 'cheongbaek_flags', folders: FOLDERS, loadMaterial: (p) => p.cheongbaekFlags(), create: createCheongbaekActivity, settings, volume, seed,
    onPlay: ({ sources, call, press, activity }) => {
      // calls 0 and 1 = the two practice problems, call 2 = the block (one source per instruction)
      if (call !== 2) return;
      const items = activity.blocks()[0];
      sources.forEach((src, i) => items[i].expected.forEach((a, j) => { const t = answer?.(items[i], i, a, j); if (t !== null && t !== undefined) press(a, perfOf(src.when) + t); }));
    },
  });
}

describe('cheongbaek flags activity (fake audio, fake keys)', () => {
  it('a perfect participant: every instruction is COR (or CRJ for a pure negation); practice units are flagged', async () => {
    const { record, activity } = await run({ answer: (it, i, a, j) => 1500 + j * 300 });
    const main = record.data.units.filter((u) => !u.practice);
    expect(main).toHaveLength(6);
    for (const u of main) { expect(() => validateUnit(u)).not.toThrow(); expect(u.tags).toEqual([u.attrs.kind === 'pure_neg' ? 'CRJ' : 'COR']); }
    expect(record.data.units.filter((u) => u.practice)).toHaveLength(4);
    expect(record).toMatchObject({ activityId: 'cheongbaek_flags', mode: 'regular', partial: false, stimulusSetVersion: 'legacy-v0', completedTrials: 10 });
    expect(activity.blocks()[0]).toHaveLength(6);
  });

  it('no keys: every instruction that needs a key is OMI', async () => {
    const { record } = await run({ answer: () => null });
    for (const u of record.data.units.filter((x) => !x.practice)) expect(u.tags).toEqual([u.attrs.expected.length ? 'OMI' : 'CRJ']);
  });

  it('stores raw data, presented sounds (with decision point estimates) and no derived score keys', async () => {
    const { record } = await run({ answer: (it, i, a, j) => 1500 + j * 300 });
    const block = record.data.raw.find((r) => r.type === 'block' && !r.practice);
    expect(block.items[0]).toMatchObject({ decisionSource: 'estimate' });
    expect(block.items[0].decisionMs.length).toBe(block.items[0].parts.length);
    expect(block.items[0].decisionMs[0]).toBeGreaterThan(100); // from the DECODED clip length, not a missing manifest duration
    const pres = record.data.presented.filter((p) => p.trialId === 'b1');
    expect(pres).toHaveLength(6);
    expect(pres[0]).toMatchObject({ role: 'instruction', index: 0 });
    expect(pres[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(record.data.settings.leadInMs).toBe(1500);
  });

  it('instructions are 4 s apart on the audio clock after the lead-in', async () => {
    const { audioContext } = await run({});
    const src = audioContext.started.slice(-6);
    for (let i = 1; i < 6; i += 1) expect(src[i].when - src[i - 1].when).toBeCloseTo(4, 6);
  });

  it('re-scoring from the SAVED record gives exactly the same units', async () => {
    const { storage } = await run({ answer: (it, i, a, j) => (i % 2 === 0 ? 1500 + j * 300 : (j === 0 ? 800 : null)) });
    const [saved] = await storage.getRecords({});
    expect(saved.data.units.some((u) => u.tags[0] !== 'COR')).toBe(true);
    expect(rescoreUnits(saved)).toEqual(saved.data.units);
  });

  it('the same seed gives the same instructions', async () => {
    const a = await run({ seed: 9 }); const b = await run({ seed: 9 }); const c = await run({ seed: 10 });
    const ids = (r) => r.activity.blocks()[0].map((i) => i.itemId).join('|');
    expect(ids(a)).toBe(ids(b));
    expect(ids(a)).not.toBe(ids(c));
  });

  it('every clip of the 24 possible instructions exists (no placeholder is needed)', async () => {
    const { material } = await run({});
    const { allItems, clipIdOf } = await import('../../src/activities/cheongbaekFlags/items.js');
    for (const it of allItems()) expect(material.has(clipIdOf(it)), clipIdOf(it)).toBe(true);
  });
});
