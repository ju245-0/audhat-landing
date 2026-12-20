import { describe, it, expect } from 'vitest';
import { budget } from '../../src/activities/budgetConfig.js';
import { ACTIVITIES } from '../../src/activities.js';
import { ACTIVITY_MODULES, hasModule } from '../../src/activities/registry.js';
import { estimateSeconds, fitVolume, formatEstimate } from '../../src/activities/timeBudget.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { manifestOf, stubLoader } from './harness.js';
import { ACTIVITY_IDS } from '../../src/scoring_v3/constants.js';

const FOLDERS = Object.fromEntries(['voice_reaction', 'cheongbaek_flags', 'shape_direction_switch', 'cheonggi_baekgi', 'song_word'].map((f) => [f, manifestOf(f).clips]));
const provider = () => createStimulusProvider({ loader: stubLoader(FOLDERS) });

describe('activity statuses (src/activities.js)', () => {
  const status = Object.fromEntries(ACTIVITIES.map((a) => [a.id, a.status]));
  it('all eight activities are ready (step 7 added the three typed-answer / speech ones)', () => {
    expect(status).toEqual({
      instruction_key: 'ready', cheongbaek_flags: 'ready', shape_direction_switch: 'ready', voice_reaction: 'ready',
      song_word: 'ready', recall_answer: 'ready', listening_in_noise: 'ready', dictation: 'ready',
    });
  });
  it('every ready activity is in the registry, and the registry knows no other id', () => {
    for (const a of ACTIVITIES.filter((x) => x.status === 'ready')) expect(hasModule(a.id), a.id).toBe(true);
    for (const id of Object.keys(ACTIVITY_MODULES)) expect(ACTIVITY_IDS).toContain(id);
  });
});

describe('time budget: every finished activity fits about 5 minutes within its stimulus pool', () => {
  const rows = [];
  for (const id of ['voice_reaction', 'instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'song_word']) {
    it(id, async () => {
      const mod = ACTIVITY_MODULES[id];
      const m = await mod.load(provider());
      const itemStimulusS = mod.itemStimulusS(m);
      const capacity = mod.capacity(m);
      const v = fitVolume(budget, id, { itemStimulusS, capacity });
      expect(v.exceedsTarget).toBe(false);
      expect(v.estimatedSeconds).toBeLessThanOrEqual(300);
      expect(v.estimatedSeconds).toBeGreaterThan(200); // really close to the target, not 1 x 1
      expect(v.blocks * v.itemsPerBlock).toBeGreaterThan(1);
      if (capacity !== null) expect(v.blocks * v.itemsPerBlock).toBeLessThanOrEqual(capacity);
      expect(estimateSeconds(budget, id, { blocks: v.blocks, itemsPerBlock: v.itemsPerBlock, itemStimulusS })).toBe(v.estimatedSeconds);
      rows.push(`${id}: item ${itemStimulusS.toFixed(1)} s, pool ${capacity ?? 'unlimited'} -> ${v.blocks} x ${v.itemsPerBlock} = ${formatEstimate(v.estimatedSeconds)}`);
      console.info(rows[rows.length - 1]);
    });
  }
});

describe('time budget overrides are laid over the earlier config without changing it', () => {
  it('merged values come from the override file; the earlier file keeps its values', async () => {
    const { mergeBudget } = await import('../../src/activities/budgetConfig.js');
    const base = (await import('../../src/config/activityTimeBudget.json')).default;
    expect(budget.activities.shape_direction_switch).toMatchObject({ introS: 50, practiceS: 80 });
    expect(base.activities.shape_direction_switch).toMatchObject({ introS: 40, practiceS: 40 }); // untouched
    expect(base.activities.voice_reaction).toMatchObject({ blockRewardS: 8, evaluationS: 20 }); // untouched
    expect(budget.activities.voice_reaction).toMatchObject({ introS: 40, blockRewardS: 7, evaluationS: 11 }); // reward / evaluation now derived from the legacy texts
    expect(() => mergeBudget(base, { activities: { nope: { introS: 1 } } })).toThrow(TypeError);
  });
  it('the stub personalization list lists the five finished activities (todaysActivities.json plus the part 3 extra file)', async () => {
    const { personalizationStubActivities } = await import('../../src/modes/modes.js');
    expect(personalizationStubActivities()).toEqual(['voice_reaction', 'instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'song_word', 'dictation', 'recall_answer', 'listening_in_noise']);
  });
});

describe('default volumes (step 5 part 5)', () => {
  it('song word 3 x 1 (one song per block), cheongbaek 4 x 15, shape 3 x 12; others keep the time-budget fit; capped by the pool', async () => {
    const { defaultVolume } = await import('../../src/activities/defaultVolume.js');
    expect(defaultVolume(budget, 'song_word', { capacity: 3 })).toEqual({ blocks: 3, itemsPerBlock: 1 });
    expect(defaultVolume(budget, 'song_word', { capacity: 2 })).toEqual({ blocks: 2, itemsPerBlock: 1 });
    expect(defaultVolume(budget, 'cheongbaek_flags', { capacity: null })).toEqual({ blocks: 4, itemsPerBlock: 15 });
    expect(defaultVolume(budget, 'shape_direction_switch', { capacity: null })).toEqual({ blocks: 3, itemsPerBlock: 12 });
    expect(defaultVolume(budget, 'cheongbaek_flags', { capacity: 20 })).toEqual({ blocks: 1, itemsPerBlock: 15 });
    expect(defaultVolume(budget, 'voice_reaction', { itemStimulusS: 56, capacity: 6 })).toEqual({ blocks: 3, itemsPerBlock: 1 });
  });
});
