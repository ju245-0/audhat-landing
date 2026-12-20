// DEMO ONLY: the story / voice / dictation / song bundles of src/config/demoPlan.json are played exactly as listed (fixed mode, no re-assembly).
import { describe, expect, it } from 'vitest';
import plan from '../../src/config/demoPlan.json';
import { bundlesOfDay, demoBundleBlocks, demoExtraBlocks } from '../../src/demo/demoMode.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { createStoryActivity } from '../../src/activities/qa/storyActivity.js';
import { createVoiceReactionActivity } from '../../src/activities/voiceReaction/activity.js';
import { createDictationActivity } from '../../src/activities/dictation/activity.js';
import { createSongWordActivity } from '../../src/activities/songWord/activity.js';
import { ACTIVITY_MODULES } from '../../src/activities/registry.js';
import { manifestOf } from '../activities/harness.js';

const FOLDERS = Object.fromEntries(['dictation', 'recall_answer', 'listening_in_noise', 'voice_reaction', 'song_word', 'flow'].map((f) => [f, manifestOf(f).clips]));
const loader = {
  loadManifest: async (folder) => ({ manifestVersion: 1, stimulusSetVersion: 'legacy-v0', provisional: true, activityId: folder, clips: FOLDERS[folder] }),
  loadClip: async (folder, id) => ({ id, buffer: { duration: 1, sampleRate: 8000, getChannelData: () => new Float32Array(8000) } }),
};
const provider = createStimulusProvider({ loader, mode: 'demo' });
const ctx = { recorder: { set() {}, addRaw() {} }, clock: { now: () => 0 } };
const speech = { info: () => ({}) };
const settings = (id) => ACTIVITY_MODULES[id].settings();

describe('demo bundles: data', () => {
  it('listening_in_noise: slot ㄱ on days 1/2/4/6/7, one story per block, 3/4/4/4/3 blocks', () => {
    for (const [day, n] of [[1, 3], [2, 4], [4, 4], [6, 4], [7, 3]]) {
      const b = demoBundleBlocks('listening_in_noise', `day${day}_ㄱ`, plan, true);
      expect(b).toHaveLength(n);
      expect(b.every((x) => x.length === 1)).toBe(true);
    }
    expect(bundlesOfDay(1, ['listening_in_noise', 'song_word'], plan)).toEqual({ listening_in_noise: 'day1_ㄱ', song_word: 'day1_ㄷ' });
    expect(bundlesOfDay(3, ['shape_direction_switch'], plan)).toBeNull();
  });
  it('extra bundles are cut into 1 / 2 / 4 per block; the address can pick one', () => {
    expect(demoExtraBlocks('recall_answer', { p: plan, force: true })).toEqual([['DEMO_R01'], ['DEMO_R02'], ['DEMO_R03']]);
    expect(demoExtraBlocks('voice_reaction', { p: plan, force: true, search: '?demoBundle=extra_voice_2' })).toHaveLength(3);
    expect(demoExtraBlocks('dictation', { p: plan, force: true })[0]).toHaveLength(4);
  });
  it('song_word: days 1, 2, 5, 6, 7 play apple_like | blue_whale, duck_family in this order; never dev_rabbit_play', () => {
    for (const d of [1, 2, 5, 6, 7]) expect(demoBundleBlocks('song_word', `day${d}_ㄷ`, plan, true)).toEqual([['apple_like'], ['blue_whale', 'duck_family']]);
    expect(JSON.stringify(plan.songBundles.bundles)).not.toContain('dev_rabbit_play');
    expect(bundlesOfDay(3, ['song_word'], plan)).toBeNull();
  });
});

describe('demo bundles: the activities play exactly the listed ids, in order', () => {
  it('story activities: listening_in_noise (Q1 has_change, then Q2) and recall_answer', async () => {
    for (const [id, name, ids] of [['listening_in_noise', 'day2_ㄱ', plan.storyBundles.listening_in_noise.day2_ㄱ], ['recall_answer', 'extra_recall_2', plan.storyBundles.recall_answer.extra_recall_2]]) {
      const material = await ACTIVITY_MODULES[id].load(provider);
      const blocks = ids.map((x) => [x]);
      const a = createStoryActivity({ activityId: id, guideText: '', material, provider, volume: { blocks: blocks.length, itemsPerBlock: 1 }, settings: settings(id), speech, inputMode: 'keyboard', fixedBlocks: blocks });
      await a.load(ctx);
      expect(a.plan().map((p) => p.story.story_id)).toEqual(ids);
      expect(a.blockCount()).toBe(ids.length);
      for (const p of a.plan()) { expect(p.questions).toHaveLength(2); if (id === 'listening_in_noise') expect(p.questions[0].difficulty_metadata.has_change).toBe(true); expect(p.questions.map((q) => q.order_in_block)).toEqual([1, 2]); }
      expect(demoBundleBlocks(id, name, plan, true)).toEqual(blocks);
    }
  });
  it('voice_reaction and dictation: the ids in listed order (no shuffle)', async () => {
    const vb = demoBundleBlocks('voice_reaction', 'extra_voice_1', plan, true);
    const v = createVoiceReactionActivity({ material: await ACTIVITY_MODULES.voice_reaction.load(provider), provider, volume: { blocks: 2, itemsPerBlock: 2 }, settings: settings('voice_reaction'), fixedBlocks: vb });
    await v.load(ctx);
    expect(v.problems().map((p) => p.scriptId)).toEqual(plan.storyBundles.voice_reaction.extra_voice_1);
    const db = demoBundleBlocks('dictation', 'extra_dict_1', plan, true);
    const d = createDictationActivity({ material: await ACTIVITY_MODULES.dictation.load(provider), provider, volume: { blocks: 2, itemsPerBlock: 4 }, settings: settings('dictation'), speech, inputMode: 'keyboard', fixedBlocks: db });
    await d.load({ ...ctx, recorder: { set() {}, addRaw() {} } });
    expect(d.order().map((s) => s.sentence_id)).toEqual(plan.storyBundles.dictation.extra_dict_1);
  });
  it('song_word: 2 blocks of different size, 3 songs (no RangeError, no shuffle, repeats across days are fine)', async () => {
    const blocks = demoBundleBlocks('song_word', 'day1_ㄷ', plan, true);
    const material = await ACTIVITY_MODULES.song_word.load(provider);
    const a = createSongWordActivity({ material, provider, volume: { blocks: 2, itemsPerBlock: 1 }, settings: settings('song_word'), fixedBlocks: blocks });
    await a.load(ctx);
    expect(a.songs().map((s) => s.id)).toEqual(['apple_like', 'blue_whale', 'duck_family']);
    expect(a.blockCount()).toBe(2);
  });
});
