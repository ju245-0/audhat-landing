import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import budget from '../../src/config/activityTimeBudget.json';
import { estimateSeconds, fitVolume, formatEstimate } from '../../src/activities/timeBudget.js';
import { averageProblemSeconds, problemSeconds } from '../../src/activities/voiceReaction/stimulusSeconds.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { ACTIVITY_IDS } from '../../src/scoring_v3/constants.js';

const cfg = {
  targetSeconds: 300, limits: { maxBlocks: 5, maxItemsPerBlock: 60 },
  defaults: { introS: 30, practiceS: 0, blockRewardS: 10, evaluationS: 20 },
  activities: { a: { perItemFixedS: 5, perItemGapS: 5, maxBlocks: 3, defaultItemSeconds: 10 } },
};

describe('config', () => {
  it('targets 300 s and has a budget for every activity', () => {
    expect(budget.targetSeconds).toBe(300);
    for (const id of ACTIVITY_IDS) expect(budget.activities[id], id).toBeDefined();
  });
  it('every activity gives numbers for intro, practice, reward and evaluation (after defaults)', () => {
    for (const id of ACTIVITY_IDS) {
      const a = { ...budget.defaults, ...budget.activities[id] };
      for (const key of ['introS', 'practiceS', 'blockRewardS', 'evaluationS']) expect(Number.isFinite(a[key]), `${id}.${key}`).toBe(true);
    }
  });
});

describe('estimateSeconds', () => {
  it('adds intro + practice + blocks x (items x per-item time + reward) + evaluation', () => {
    // 30 + 0 + 2 * (3 * (7 + 5 + 5) + 10) + 20 = 172
    expect(estimateSeconds(cfg, 'a', { blocks: 2, itemsPerBlock: 3, itemStimulusS: 7 })).toBe(172);
  });
  it('falls back to defaultItemSeconds when stimulus time is unknown', () => {
    expect(estimateSeconds(cfg, 'a', { blocks: 1, itemsPerBlock: 1 })).toBe(30 + (10 + 5 + 5 + 10) + 20);
  });
  it('rejects bad volumes and unknown activities', () => {
    expect(() => estimateSeconds(cfg, 'a', { blocks: 0, itemsPerBlock: 1 })).toThrow(RangeError);
    expect(() => estimateSeconds(cfg, 'a', { blocks: 1, itemsPerBlock: 1.5 })).toThrow(RangeError);
    expect(() => estimateSeconds(cfg, 'zzz', { blocks: 1, itemsPerBlock: 1 })).toThrow(TypeError);
  });
});

describe('fitVolume', () => {
  it('returns a volume whose estimate is <= target and as close as possible', () => {
    const v = fitVolume(cfg, 'a', { itemStimulusS: 10 });
    expect(v.estimatedSeconds).toBeLessThanOrEqual(300);
    expect(v.exceedsTarget).toBe(false);
    // nothing in the search space fits closer
    for (let b = 1; b <= 3; b += 1) for (let i = 1; i <= 60; i += 1) {
      const s = estimateSeconds(cfg, 'a', { blocks: b, itemsPerBlock: i, itemStimulusS: 10 });
      if (s <= 300) expect(s).toBeLessThanOrEqual(v.estimatedSeconds);
    }
  });
  it('prefers fewer blocks on a tie', () => {
    const v = fitVolume({ ...cfg, defaults: { ...cfg.defaults, blockRewardS: 0 } }, 'a', { itemStimulusS: 10, targetSeconds: 130 });
    expect(v.estimatedSeconds).toBe(130);
    expect(v.blocks).toBe(1);
  });
  it('respects capacity', () => {
    const v = fitVolume(cfg, 'a', { itemStimulusS: 1, capacity: 4 });
    expect(v.blocks * v.itemsPerBlock).toBeLessThanOrEqual(4);
  });
  it('when even 1 x 1 is too long it says so', () => {
    const v = fitVolume(cfg, 'a', { itemStimulusS: 1000 });
    expect(v).toMatchObject({ blocks: 1, itemsPerBlock: 1, exceedsTarget: true });
  });
  it('formats seconds for the screen', () => {
    expect(formatEstimate(300)).toBe('약 5분 0초');
    expect(formatEstimate(95.4)).toBe('약 1분 35초');
  });
});

describe('voice reaction volume from the real clip durations', () => {
  const lookup = () => ({ durationMs: 1000 });
  it('a problem lasts the mean clip length plus the gaps between utterances', () => {
    expect(problemSeconds([{ index: 0 }, { index: 1 }, { index: 2 }], 's', lookup, ['v1', 'v2'], 500)).toBe(4);
  });
  it('with the real manifest the helper picks a volume that fits about 5 minutes', async () => {
    const doc = JSON.parse(readFileSync('public/audio/voice_reaction/manifest.web.json', 'utf-8'));
    const loader = { loadManifest: async () => ({ stimulusSetVersion: 'x', provisional: true, clips: doc.clips }), loadClip: async () => ({}) };
    const material = await createStimulusProvider({ loader }).voiceReaction();
    const itemStimulusS = averageProblemSeconds(material);
    expect(itemStimulusS).toBeGreaterThan(20);
    const v = fitVolume(budget, 'voice_reaction', { itemStimulusS, capacity: material.scriptIds.length });
    expect(v.estimatedSeconds).toBeLessThanOrEqual(300);
    expect(v.blocks * v.itemsPerBlock).toBeLessThanOrEqual(material.scriptIds.length);
    console.info(`voice_reaction: mean problem ${itemStimulusS.toFixed(1)} s -> ${v.blocks} block(s) x ${v.itemsPerBlock} = ${formatEstimate(v.estimatedSeconds)}`);
  });
});
