import { describe, it, expect } from 'vitest';
import settings from '../../src/stimuli/legacy/song_word.settings.json';
import { createSongWordActivity, rescoreUnits } from '../../src/activities/songWord/activity.js';
import { tagTargets, windowsOf } from '../../src/activities/songWord/tagging.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { validateUnit } from '../../src/scoring_v3/tags.js';
import { fitVolume } from '../../src/activities/timeBudget.js';
import { budget } from '../../src/activities/budgetConfig.js';
import { ACTIVITY_MODULES } from '../../src/activities/registry.js';
import { manifestOf, perfOf, runWith } from './harness.js';

const W = settings.windows;
const pr = (at) => ({ key: 'space', timeStamp: at });
const tag = (onsets, presses) => tagTargets(onsets, presses, W, { trialId: 's1' }).map((u) => u.tags.join('+'));

describe('song word tag mapping (PROVISIONAL)', () => {
  it('HIT within 800 ms, LAT up to 1500 ms, OMI otherwise; edges', () => {
    expect(tag([1000], [pr(1500)])).toEqual(['HIT']);
    expect(tag([1000], [pr(1800)])).toEqual(['HIT']);
    expect(tag([1000], [pr(1801)])).toEqual(['LAT']);
    expect(tag([1000], [pr(2500)])).toEqual(['LAT']);
    expect(tag([1000], [pr(2501)])).toEqual(['OMI+ADI']);
    expect(tag([1000], [])).toEqual(['OMI']);
  });
  it('a second press in the same window is aux MUL; a press before every target or after every window is aux ADI on the nearest earlier target', () => {
    expect(tag([1000], [pr(1200), pr(1400)])).toEqual(['HIT+MUL']);
    expect(tag([5000, 9000], [pr(4000), pr(5300), pr(7000)])).toEqual(['HIT+ADI', 'OMI']);
    expect(tag([5000, 9000], [pr(5300), pr(7000), pr(9300)])).toEqual(['HIT+ADI', 'HIT']);
  });
  it('the window end is capped by the next target minus 200 ms (targets 1000 ms apart: 800 ms cap)', () => {
    expect(windowsOf([0, 1000], W)).toEqual([{ hitEnd: 800, lateEnd: 800 }, { hitEnd: 800, lateEnd: 1500 }]);
    expect(tag([0, 1000], [pr(900)])).toEqual(['OMI+ADI', 'OMI']);
  });
  it('rt is measured from the target onset; units are valid; only the Space key counts', () => {
    const u = tagTargets([1000], [pr(1450), { key: 't', timeStamp: 1300 }], W, { trialId: 's1' })[0];
    expect(u.measures.rt_ms).toBe(450);
    expect(u.attrs.pressCount).toBe(1);
    expect(() => validateUnit(u)).not.toThrow();
  });
});

describe('song pool: three songs are cleared (user decision, step 5 part 3); dev_rabbit_play stays excluded', () => {
  const mk = (id, title) => ({ id, path: `song_word/${id}.mp3`, sha256: null, bytes: 10, duration_ms: 1000, meta: { title, target_word: 'x', target_onsets_ms: [100] } });
  const providerOf = (clips) => createStimulusProvider({ loader: { loadManifest: async () => ({ stimulusSetVersion: 'x', provisional: true, clips }), loadClip: async () => ({}) } });
  it('the real manifest lists three songs and the provider returns all three', async () => {
    const doc = manifestOf('song_word');
    expect(doc.clips.map((c) => c.id).sort()).toEqual(['apple_like', 'blue_whale', 'duck_family']);
    const { songs } = await providerOf(doc.clips).songWord();
    expect(songs.map((s) => s.id).sort()).toEqual(['apple_like', 'blue_whale', 'duck_family']);
    for (const s of songs) { expect(s.targetOnsetsMs.length).toBeGreaterThan(0); expect(s.durationMs).toBeGreaterThan(30000); }
  });
  it('dev_rabbit_play is excluded by id; any other song is offered', async () => {
    const clips = [mk('ok_song', '다른 노래'), mk('dev_rabbit_play', 'z'), mk('apple_like', '사과처럼')];
    expect((await providerOf(clips).songWord()).songs.map((s) => s.id)).toEqual(['ok_song', 'apple_like']);
  });
  it('the exclusion list names only dev_rabbit_play', async () => {
    const excluded = (await import('../../src/config/excludedStimuli.json')).default;
    expect(excluded.songWord.packIds).toEqual(['dev_rabbit_play']);
    expect(excluded.songWord.titles).toEqual([]);
  });
  it('pool size 3: the capacity is 3 and the fit helper picks a volume inside it (real song length)', async () => {
    const doc = manifestOf('song_word');
    const m = await ACTIVITY_MODULES.song_word.load(providerOf(doc.clips));
    const capacity = ACTIVITY_MODULES.song_word.capacity(m);
    expect(capacity).toBe(3);
    const itemStimulusS = ACTIVITY_MODULES.song_word.itemStimulusS(m);
    const v = fitVolume(budget, 'song_word', { itemStimulusS, capacity });
    expect(v.blocks * v.itemsPerBlock).toBeLessThanOrEqual(3);
    expect(v.exceedsTarget).toBe(false);
    console.info(`song_word: pool ${capacity}, item ${itemStimulusS.toFixed(1)} s -> ${v.blocks} x ${v.itemsPerBlock} = ${Math.round(v.estimatedSeconds)} s`);
  });
});

// The activity itself is tested with a SYNTHETIC song (no real song is cleared).
const synthetic = (id = 'synthetic_song') => ({ id, path: `song_word/${id}.mp3`, sha256: 'a'.repeat(64), bytes: 10, duration_ms: 20000, source: 'data', meta: { title: 't', target_word: '가나', target_onsets_ms: [3000, 9000, 15000] } });
const FOLDERS = { song_word: [synthetic('s_one'), synthetic('s_two')] };

async function run({ answer, volume = { blocks: 1, itemsPerBlock: 1 } } = {}) {
  return runWith({
    activityId: 'song_word', folders: FOLDERS, loadMaterial: (p) => p.songWord(), create: createSongWordActivity, settings, volume,
    onPlay: ({ sources, call, press }) => answer?.(perfOf(sources[0].when), press, call),
  });
}

describe('song word activity (synthetic song, fake audio, fake keys)', () => {
  it('records one unit per target occurrence: HIT, LAT, OMI, with a stray press as ADI', async () => {
    const { record } = await run({ answer: (onset, press) => { press('space', onset + 2000); press('space', onset + 3400); press('space', onset + 10000); } });
    // targets at 3000 / 9000 / 15000: press at 2000 is before the first target (ADI on target 0), 3400 -> HIT, 10000 -> 1000 ms after target 2 -> LAT
    expect(record.data.units.map((u) => u.tags.join('+'))).toEqual(['HIT+ADI', 'LAT', 'OMI']);
    expect(record).toMatchObject({ activityId: 'song_word', mode: 'regular', partial: false, completedTrials: 1, stimulusSetVersion: 'legacy-v0' });
  });
  it('uses the Space key only (the 6-key pad does nothing)', async () => {
    const { record } = await run({ answer: (onset, press) => { press('t', onset + 3200); press('bu', onset + 3300); } });
    expect(record.data.units.map((u) => u.tags[0])).toEqual(['OMI', 'OMI', 'OMI']);
  });
  it('re-scoring from the SAVED record gives exactly the same units', async () => {
    const { storage } = await run({ answer: (onset, press) => { press('space', onset + 3300); press('space', onset + 9100); press('space', onset + 9300); } });
    const [saved] = await storage.getRecords({});
    expect(rescoreUnits(saved)).toEqual(saved.data.units);
  });
  it('refuses to run when more songs are requested than the pool has', async () => {
    await expect(run({ volume: { blocks: 1, itemsPerBlock: 5 } })).rejects.toThrow(RangeError);
  });
});

describe('song cue: "제시어는 {단어}입니다." before the song (clip song_cue_<song id>)', () => {
  const cueClip = (id) => ({ id: `song_cue_${id}`, path: `flow/song_cue_${id}.mp3`, sha256: 'b'.repeat(64), bytes: 10, duration_ms: 1500, source: 'data', meta: { kind: 'song_cue' } });
  async function runWithCue(folders) {
    return runWith({
      activityId: 'song_word', folders, loadMaterial: (p) => p.songWord(), create: createSongWordActivity, settings, volume: { blocks: 1, itemsPerBlock: 1 },
      onPlay: ({ sources, press }) => { const song = sources[sources.length - 1]; press('space', perfOf(song.when) + 3200); },
    });
  }
  it('with a cue clip: the cue is scheduled BEFORE the song and does not change the judgment', async () => {
    const withCue = await runWithCue({ song_word: [synthetic('s_one')], flow: [cueClip('s_one')] });
    const without = await runWithCue({ song_word: [synthetic('s_one')] });
    expect(withCue.audioContext.started).toHaveLength(2);
    expect(without.audioContext.started).toHaveLength(1);
    const [cue, song] = withCue.audioContext.started;
    expect(cue.when).toBeLessThan(song.when);
    expect(cue.stopped).toBe(true); // stopped when the cue step ends
    expect(withCue.record.data.units.map((u) => u.tags.join('+'))).toEqual(without.record.data.units.map((u) => u.tags.join('+')));
    expect(withCue.record.data.presented.map((p) => p.role)).toEqual(['song']); // the cue is not a stimulus of the task
  });
  it('without a cue clip (no flow manifest at all) the activity runs with the text only', async () => {
    const { record } = await runWithCue({ song_word: [synthetic('s_one')] });
    expect(record.partial).toBe(false);
  });
});
