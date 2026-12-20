import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildTtsTexts } from '../tools/audio/build_tts_texts.mjs';
import { createStimulusProvider } from '../src/stimuli/provider.js';
import { clipSeconds, createFlowSounds } from '../src/flow/flowSounds.js';
import { estimateSeconds, fitVolume } from '../src/activities/timeBudget.js';
import { budget } from '../src/activities/budgetConfig.js';
import { fakeAudioContext } from './activities/fakes.js';
import { createAudioPlayback } from '../src/activities/framework/index.js';

const manifest = (folder) => JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8'));
const ACTIVITIES_READY = ['instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'voice_reaction', 'song_word', 'dictation', 'recall_answer', 'listening_in_noise']; // step 7 added the last three
const loaderOf = (docs) => ({
  loadManifest: async (f) => { if (!docs[f]) throw new Error(`no manifest ${f}`); return docs[f]; },
  loadClip: async (f, id) => ({ id, buffer: { duration: (docs[f].clips.find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }),
});

describe('generated clips: files and manifests', () => {
  const flow = manifest('flow');
  it('the flow manifest lists guide 8, reward 25, end 8, song cue 3', () => {
    const ids = flow.clips.map((c) => c.id);
    expect(ids.filter((i) => i.startsWith('guide_')).sort()).toEqual(ACTIVITIES_READY.map((a) => `guide_${a}`).sort());
    expect(ids.filter((i) => i.startsWith('end_')).sort()).toEqual(ACTIVITIES_READY.map((a) => `end_${a}`).sort());
    expect(ids.filter((i) => i.startsWith('reward_'))).toHaveLength(25);
    expect(ids.filter((i) => i.startsWith('song_cue_')).sort()).toEqual(['song_cue_apple_like', 'song_cue_blue_whale', 'song_cue_duck_family']);
    expect(flow).toMatchObject({ activityId: 'flow', stimulusSetVersion: 'legacy-v0', provisional: true, collisions: [] });
  });
  it('every referenced file exists, is not empty, has a measured duration, a sha256 and the system voice', () => {
    for (const c of [...flow.clips, ...manifest('shape_direction_switch').clips.filter((x) => x.id === 'sds_stim_square_up')]) {
      const p = join('public/audio', c.path);
      expect(existsSync(p), c.id).toBe(true);
      expect(statSync(p).size, c.id).toBeGreaterThan(0);
      expect(statSync(p).size, c.id).toBe(c.bytes);
      expect(c.duration_ms, c.id).toBeGreaterThan(300);
      expect(c.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    for (const c of flow.clips) expect(c.meta.voice).toBe('ko-KR-SunHiNeural');
  });
  it('"네모 위": same file name as before, in the manifest of its activity, same voice as its sibling clips', () => {
    const m = manifest('shape_direction_switch');
    const up = m.clips.find((c) => c.id === 'sds_stim_square_up');
    const down = m.clips.find((c) => c.id === 'sds_stim_square_down');
    expect(up.path).toBe('shape_direction_switch/sds_stim_square_up.mp3');
    expect(up.meta.voice).toBe(down.meta.voice);
    expect(up.meta.text).toBe('네모 위');
  });
  it('there is no 0-byte audio file anywhere in public/audio', () => {
    const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
    expect(walk('public/audio').filter((p) => /\.(mp3|wav|ogg)$/i.test(p) && statSync(p).size === 0)).toEqual([]);
  });
  it('tools/audio/ttsTexts.json is exactly what the app sources produce (no hand-copied texts); rewards read the block number as an ordinal', () => {
    const file = JSON.parse(readFileSync('tools/audio/ttsTexts.json', 'utf-8'));
    expect(file.items).toEqual(buildTtsTexts());
    expect(file.items.find((i) => i.id === 'reward_1_1').text).toBe('첫 번째 블록을 마쳤습니다. 수고하셨어요. 다음 블록으로 넘어가겠습니다.');
    expect(file.items.find((i) => i.id === 'reward_2_3').text).toContain('세 번째');
    expect(file.items.find((i) => i.id === 'end_cheongbaek_flags').text).toBe('청기백기 활동을 마쳤습니다. 수고하셨습니다.');
    expect(file.items.find((i) => i.id === 'song_cue_apple_like').text).toMatch(/^제시어는 .+입니다\.$/);
    for (const i of file.items) expect(i.text).not.toMatch(/[{}]/);
  });
  it('the production build (when dist exists) contains the new files', () => {
    if (!existsSync('dist/audio')) return;
    for (const c of flow.clips) expect(existsSync(join('dist/audio', c.path)), c.id).toBe(true);
    expect(statSync('dist/audio/shape_direction_switch/sds_stim_square_up.mp3').size).toBeGreaterThan(0);
  });
});

describe('provider lookups and the text-only fallback', () => {
  const docs = { flow: manifest('flow'), shape_direction_switch: manifest('shape_direction_switch') };
  it('guide, reward (phrase, block number), end and song cue are found; anything else is "not available" (null)', async () => {
    const t = await createStimulusProvider({ loader: loaderOf(docs) }).flowSounds();
    for (const a of ACTIVITIES_READY) { expect(t.guide(a)?.clipId, a).toBe(`guide_${a}`); expect(t.end(a)?.durationMs).toBeGreaterThan(500); }
    expect(t.reward(3, 4)).toMatchObject({ activityId: 'flow', clipId: 'reward_3_4' });
    expect(t.songCue('duck_family')?.clipId).toBe('song_cue_duck_family');
    expect(t.guide('no_such_activity')).toBeNull();
    expect(t.reward(1, 6)).toBeNull(); // only block numbers 1-5 have a clip (ASSUMPTION); the screen keeps the text
    expect(t.reward(6, 1)).toBeNull();
    expect(t.songCue('dev_rabbit_play')).toBeNull();
  });
  it('no flow manifest: every lookup is null (text only), nothing throws', async () => {
    const t = await createStimulusProvider({ loader: loaderOf({}) }).flowSounds();
    expect(t.guide('instruction_key')).toBeNull();
    expect(t.reward(1, 1)).toBeNull();
    expect(clipSeconds(t, 'instruction_key')).toBeNull();
  });
  it('a 0-byte clip counts as not available', async () => {
    const bad = { ...docs.flow, clips: docs.flow.clips.map((c) => (c.id === 'guide_song_word' ? { ...c, bytes: 0 } : c)) };
    const t = await createStimulusProvider({ loader: loaderOf({ flow: bad }) }).flowSounds();
    expect(t.guide('song_word')).toBeNull();
    expect(t.guide('instruction_key')).not.toBeNull();
  });
  it('createFlowSounds.play: plays a clip and gives its length; a missing clip or a stopped audio context gives null (no error)', async () => {
    const provider = createStimulusProvider({ loader: loaderOf(docs) });
    const ctx = fakeAudioContext();
    const sounds = createFlowSounds({ provider, audio: createAudioPlayback({ audioContext: ctx }) });
    const table = await sounds.lookup();
    const h = await sounds.play(table.guide('instruction_key'));
    expect(h.durationMs).toBeGreaterThan(1000);
    expect(ctx.started).toHaveLength(1);
    h.stop();
    expect(await sounds.play(null)).toBeNull();
    const quiet = createFlowSounds({ provider, audio: createAudioPlayback({ audioContext: fakeAudioContext({ state: 'suspended' }) }) });
    expect(await quiet.play(table.guide('instruction_key'))).toBeNull();
  });
});

describe('time estimate with the real clip lengths', () => {
  it('uses guide + pad, reward + pad, end + rating; without clips the old assumed values', async () => {
    const t = await createStimulusProvider({ loader: loaderOf({ flow: manifest('flow') }) }).flowSounds();
    const clips = clipSeconds(t, 'cheongbaek_flags');
    expect(clips.guideS).toBeGreaterThan(5);
    expect(clips.rewardS).toBeGreaterThan(2);
    const withClips = estimateSeconds(budget, 'cheongbaek_flags', { blocks: 4, itemsPerBlock: 12, itemStimulusS: 4, clips });
    const without = estimateSeconds(budget, 'cheongbaek_flags', { blocks: 4, itemsPerBlock: 12, itemStimulusS: 4 });
    expect(withClips).not.toBe(without);
    expect(withClips).toBeCloseTo(clips.guideS + 8 + 25 + 4 * (48 + clips.rewardS + 1.5) + clips.endS + 6.6, 5);
    expect(fitVolume(budget, 'cheongbaek_flags', { itemStimulusS: 4, clips }).estimatedSeconds).toBeLessThanOrEqual(300);
    for (const a of ACTIVITIES_READY) { const c = clipSeconds(t, a); console.info(`clips ${a}: guide ${c.guideS.toFixed(1)} s, reward ${c.rewardS.toFixed(1)} s, end ${c.endS.toFixed(1)} s`); }
  });
});
