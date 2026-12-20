// Song word (노래 속 단어 찾기, id song_word) wired to the shared framework.
// Per song: the song plays; the participant presses the Space key whenever they hear the target word. One unit per target occurrence.
// Songs come from the provider; dev_rabbit_play is excluded (src/config/excludedStimuli.json). With no usable song the pool is empty
// and the activity cannot be chosen for a run.
import { abortableWait } from '../framework/index.js';
import { playScript } from '../framework/scriptPlayer.js';
import { addPressesRaw, guarded, onsetsOf, presentedOf, pressesOf } from '../common.js';
import { tagTargets } from './tagging.js';

const blockRange = (sizes, b, per) => { const start = sizes ? sizes.slice(0, b).reduce((a, n) => a + n, 0) : b * per; return { start, count: sizes ? sizes[b] : per }; };

export const ACTIVITY_ID = 'song_word';
export const GUIDE_KEYS = ['space'];
export const GUIDE_TEXT = '노래마다 제시어를 알려드려요. 노래 속에서 제시어가 들릴 때마다 스페이스바를 누르세요.';

/**
 * @param {object} options.material { songs: [{ id, clipId, durationMs, targetWord, targetOnsetsMs, title? }] }
 * @param {{blocks:number, itemsPerBlock:number}} options.volume  songs per session = blocks * itemsPerBlock
 */
export function createSongWordActivity({
  material, provider, volume, settings, seed = 0, ui = {}, wait = abortableWait, keyTarget = globalThis.window, onJudgment,
  fixedBlocks = null, // DEMO: blocks of song ids played exactly as given, in this order (blocks may differ in size; a song may repeat); null = pool order
}) {
  const sizes = fixedBlocks ? fixedBlocks.map((b) => b.length) : null;
  const total = sizes ? sizes.reduce((a, n) => a + n, 0) : volume.blocks * volume.itemsPerBlock;
  let songs = [];
  const buffers = new Map();
  const loadBuffer = async (clipId) => {
    if (!buffers.has(clipId)) buffers.set(clipId, (await provider.loadClip(ACTIVITY_ID, clipId)).buffer);
    return buffers.get(clipId);
  };
  return {
    id: ACTIVITY_ID,
    songs: () => songs,
    async load(ctx) {
      if (!fixedBlocks && total > material.songs.length) throw new RangeError(`only ${material.songs.length} songs are available, ${total} were requested`);
      songs = fixedBlocks // [ASSUMPTION] pool order; no shuffle (the pool is small); DEMO bundle: exactly the listed ids
        ? fixedBlocks.flat().map((id) => material.songs.find((s) => s.id === id) ?? (() => { throw new RangeError(`song ${id} is not available`); })())
        : material.songs.slice(0, total);
      ctx.recorder.set('sessionSeed', seed);
      for (const s of songs) await loadBuffer(s.clipId);
    },
    async intro(ctx) { await guarded(ui.showGuide?.(GUIDE_TEXT, { keys: GUIDE_KEYS }), ctx.signal); },
    blockCount: () => (sizes ? sizes.length : volume.blocks),
    async runBlock(ctx, b) {
      const { start, count } = blockRange(sizes, b, volume.itemsPerBlock);
      for (let j = 0; j < count; j += 1) {
        const index = start + j;
        const song = songs[index];
        await ctx.runProblem(`s${index + 1}`, (run) => playSong(ctx, `s${index + 1}`, song, run));
        if (index < total - 1) await wait(settings.betweenSongsS * 1000, ctx.signal);
      }
    },
    dispose(ctx) { ctx.audio?.stopAll(); },
  };

  async function playSong(ctx, trialId, song, { signal, attempt }) {
    ui.showStatus?.('playing', { text: `찾을 단어: "${song.targetWord}" — 들릴 때마다 스페이스바를 누르세요.` });
    // legacy: before the song the system voice says "제시어는 {단어}입니다." (clip song_cue_<song id>). No clip = the status text above only.
    // The cue ends before the song is scheduled, so it cannot change any onset or window.
    const cue = (await provider.flowSounds?.())?.songCue(song.id);
    if (cue) {
      let handle = null;
      try {
        const { buffer } = await provider.loadClip('flow', cue.clipId);
        handle = ctx.audio.playAt(buffer, ctx.audio.now() + 0.05);
        await wait(Math.round(buffer.duration * 1000) + 300, signal);
      } catch (error) {
        if (signal?.aborted) throw error; // an abort / restart goes on; anything else (no sound) falls back to the text
      } finally { handle?.stop(); }
    }
    const run = await playScript({
      audio: ctx.audio, clock: ctx.clock, loadBuffer, events: [{ id: 'song', role: 'song', index: 0, clipId: song.clipId, atMs: 0 }],
      endMs: song.durationMs + settings.windows.hitEndMs + settings.windows.lateToleranceMs, keyTarget, padKeys: false, extraCodes: { Space: 'space' }, wait, signal,
    });
    const presented = presentedOf(trialId, run.events, (id) => material.sha256?.(id) ?? null);
    const songOnset = run.events[0].onsetMs;
    const targets = song.targetOnsetsMs.map((t) => songOnset + t);
    const units = tagTargets(targets, run.presses, settings.windows, { trialId, packId: song.id });
    ctx.recorder.addRaw({ type: 'song', trialId, packId: song.id, targetWord: song.targetWord, targetOnsetsMs: song.targetOnsetsMs });
    addPressesRaw(ctx, trialId, run.presses);
    presented.forEach((p) => ctx.recorder.addPresented(p));
    units.forEach((u) => ctx.recorder.addUnit(u));
    ctx.completeTrial();
    if (onJudgment) await guarded(onJudgment({ trialId, attempt, units, presses: run.presses, onsets: targets, windows: settings.windows }), signal);
    return { units };
  }
}

/** Re-make the units from a SAVED record: must equal the saved units. */
export function rescoreUnits(record) {
  const { raw, presented, settings } = record.data;
  return raw.filter((r) => r.type === 'song').flatMap((s) => {
    const [songOnset] = onsetsOf(presented, s.trialId, 'song');
    return tagTargets(s.targetOnsetsMs.map((t) => songOnset + t), pressesOf(raw, s.trialId), settings.windows, { trialId: s.trialId, packId: s.packId });
  });
}
