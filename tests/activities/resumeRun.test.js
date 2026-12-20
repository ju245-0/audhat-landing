// M3 of the resume bundle: the runner's `resume` option (blocks that were completed are NOT run again, their records are copied; the interrupted block runs from its
// start; practice is skipped) and the same items on resume for instruction_key (several blocks), shape_direction_switch (one block).
// The story activities are covered in step7Activities.test.js ("resume" describe).
import { describe, expect, it } from 'vitest';
import settingsShape from '../../src/stimuli/legacy/shape_direction_switch.settings.json';
import settingsIk from '../../src/stimuli/legacy/instruction_key.settings.json';
import { createAudioPlayback, runActivity } from '../../src/activities/framework/index.js';
import { SessionAbortError } from '../../src/activities/framework/clock.js';
import { createInstructionKeyActivity } from '../../src/activities/instructionKey/activity.js';
import { judgementWindows } from '../../src/activities/instructionKey/judgement.js';
import settingsCb from '../../src/stimuli/legacy/cheongbaek_flags.settings.json';
import { createCheongbaekActivity } from '../../src/activities/cheongbaekFlags/activity.js';
import settingsSong from '../../src/stimuli/legacy/song_word.settings.json';
import { createSongWordActivity } from '../../src/activities/songWord/activity.js';
import { ACTIVITY_MODULES } from '../../src/activities/registry.js';
import { createVoiceReactionActivity } from '../../src/activities/voiceReaction/activity.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { createShapeSwitchActivity } from '../../src/activities/shapeDirectionSwitch/activity.js';
import { planRestore, supersededSessionIds } from '../../src/flow/resume.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { fakeAudioContext, fakeClock, fakeTarget } from './fakes.js';
import { manifestOf, runWith } from './harness.js';

const VOLUME = { blocks: 3, itemsPerBlock: 2 };
const problem = (ctx, id) => ctx.runProblem(id, async () => {
  ctx.recorder.addUnit({ id: `${id}:k0`, tags: ['HIT'], measures: { rt_ms: 400 }, attrs: { trialId: id } });
  ctx.recorder.addRaw({ type: 'trial', trialId: id }); ctx.recorder.addPresented({ trialId: id, clipId: `c-${id}` }); ctx.completeTrial();
});
const fake = (log = [], hook) => ({
  id: 'instruction_key', blockCount: () => 3,
  async load(ctx) { ctx.recorder.set('sessionSeed', 7); log.push('load'); },
  async intro() { log.push('intro'); },
  async practice(ctx) { log.push('practice'); await hook?.(ctx, -1, 0); await problem(ctx, 'practice1'); },
  async runBlock(ctx, b) { log.push(`block${b + 1}`); for (let j = 1; j <= 2; j += 1) { await hook?.(ctx, b, j); await problem(ctx, `b${b + 1}t${j}`); } },
});
const services = () => ({ clock: fakeClock(1000), audio: createAudioPlayback({ audioContext: fakeAudioContext() }), storage: createMemoryStorage(), ui: {}, doc: fakeTarget({ visibilityState: 'visible' }), win: fakeTarget() });
const base = { identity: { userId: 'P1', mode: 'regular' }, stimulusSetVersion: 'v1' };

async function cut(stopAt, { resume = null, volume = VOLUME } = {}) {
  const stop = new AbortController(); const log = [];
  const out = await runActivity({ activity: fake(log, (ctx, b, j) => { if (stopAt(b, j)) stop.abort(); }), services: services(), ...base, volume, signal: stop.signal, resume,
    extraData: resume ? { resume: { of: resume.of, fromBlock: resume.fromBlock, resumedAt: '2026-12-10T01:00:00.000Z' } } : undefined });
  return { record: { ...out.record, id: out.recordId }, log };
}
async function resumeRun(plan, stopAt = () => false) {
  return cut(stopAt, { resume: plan, volume: plan.volume });
}

describe('runActivity resume', () => {
  it('cut off in block 2: S2 copies the practice and block 1, runs block 2 and 3 only (no practice), and has every problem exactly once', async () => {
    const { record: s1 } = await cut((b, j) => b === 1 && j === 2);
    const plan = planRestore(s1, { stimulusSetVersion: 'v1' });
    const { record: s2, log } = await resumeRun(plan);
    expect(log).toEqual(['load', 'intro', 'block2', 'block3']);
    expect(s2.data.units.map((u) => u.id)).toEqual(['practice1:k0', 'b1t1:k0', 'b1t2:k0', 'b2t1:k0', 'b2t2:k0', 'b3t1:k0', 'b3t2:k0']);
    expect(s2.data.units.slice(0, 3)).toEqual(s1.data.units.slice(0, 3)); // the copy equals what S1 recorded
    expect(s2.data.raw.length).toBe(7); expect(s2.data.presented.map((p) => p.trialId)).toEqual(['practice1', 'b1t1', 'b1t2', 'b2t1', 'b2t2', 'b3t1', 'b3t2']);
    expect(s2.completedTrials).toBe(7);
    expect(s2.data.status).toBe('completed'); expect(s2.partial).toBe(false);
    expect(s2.sessionId).not.toBe(s1.sessionId); expect(s2.id).not.toBe(s1.id);
    expect(s2.data.resume).toMatchObject({ of: s1.sessionId, fromBlock: 2 });
    expect(s2.data.resumeState).toMatchObject({ blocksCompleted: 3, currentBlock: 0 });
    expect(s2.data.resumeState.restorePoints.slice(0, 2)).toEqual(s1.data.resumeState.restorePoints.slice(0, 2));
    expect(s1.data.units).toHaveLength(4); expect(s1.data.status).toBe('aborted'); // S1 is left as it was
    expect([...supersededSessionIds([s1, s2])]).toEqual([s1.sessionId]);
  });

  it('cut off in block 1 (a one-block activity): the practice is kept, block 1 starts over, once', async () => {
    const one = { blocks: 1, itemsPerBlock: 2 };
    const stop = new AbortController(); const log = [];
    const a = { ...fake(log, (ctx, b, j) => { if (b === 0 && j === 2) stop.abort(); }), blockCount: () => 1 };
    const out = await runActivity({ activity: a, services: services(), ...base, volume: one, signal: stop.signal });
    const s1 = { ...out.record, id: out.recordId };
    const plan = planRestore(s1, { stimulusSetVersion: 'v1' });
    expect(plan).toMatchObject({ ok: true, fromBlock: 1, skipPractice: true });
    const log2 = [];
    const res = await runActivity({ activity: { ...fake(log2), blockCount: () => 1 }, services: services(), ...base, volume: plan.volume, resume: plan });
    expect(log2).toEqual(['load', 'intro', 'block1']);
    expect(res.record.data.units.map((u) => u.id)).toEqual(['practice1:k0', 'b1t1:k0', 'b1t2:k0']);
    expect(res.record.data.resumeState.restorePoints[0]).toEqual({ units: 1, raw: 1, presented: 1, completedTrials: 1 }); // block 1 started after the copied practice
  });

  it('cut off during the practice: nothing is copied, the activity runs from its beginning (same seed and volume)', async () => {
    const { record: s1 } = await cut((b) => b === -1);
    const plan = planRestore(s1, { stimulusSetVersion: 'v1' });
    expect(plan.fromScratch).toBe(true);
    const { record: s2, log } = await resumeRun(plan);
    expect(log).toEqual(['load', 'intro', 'practice', 'block1', 'block2', 'block3']);
    expect(s2.data.units).toHaveLength(7); expect(s2.data.sessionSeed).toBe(7);
  });

  it('cut off again after resuming: S3 continues S2 (a chain), the copy is S2\'s own prefix; S1 and S2 are both superseded', async () => {
    const { record: s1 } = await cut((b, j) => b === 1 && j === 2);
    const { record: s2 } = await resumeRun(planRestore(s1, { stimulusSetVersion: 'v1' }), (b, j) => b === 2 && j === 1); // cut off at the start of block 3
    expect(s2.data.status).toBe('aborted');
    expect(s2.data.resumeState).toMatchObject({ currentBlock: 3, blocksCompleted: 2 });
    const plan2 = planRestore(s2, { stimulusSetVersion: 'v1' });
    expect(plan2).toMatchObject({ ok: true, fromBlock: 3 });
    expect(plan2.restore.units.map((u) => u.id)).toEqual(['practice1:k0', 'b1t1:k0', 'b1t2:k0', 'b2t1:k0', 'b2t2:k0']);
    const { record: s3 } = await resumeRun(plan2);
    expect(s3.data.units.map((u) => u.id)).toEqual(['practice1:k0', 'b1t1:k0', 'b1t2:k0', 'b2t1:k0', 'b2t2:k0', 'b3t1:k0', 'b3t2:k0']);
    expect(s3.data.resume.of).toBe(s2.sessionId);
    expect([...supersededSessionIds([s1, s2, s3])].sort()).toEqual([s1.sessionId, s2.sessionId].sort());
  });

  it('a record that cannot be continued falls back: planRestore says so and no copy is made', async () => {
    const { record: s1 } = await cut((b, j) => b === 1 && j === 2);
    delete s1.data.resumeState;
    expect(planRestore(s1, { stimulusSetVersion: 'v1' })).toMatchObject({ ok: false, fallback: 'no_resume_state' });
  });
});

describe('same items on resume (the plan is rebuilt from the seed)', () => {
  const clips = (r) => r.data.presented.map((p) => p.clipId);
  const trialIds = (r) => r.data.raw.filter((x) => x.type === 'trial').map((x) => x.trialId);

  it('instruction_key, 3 blocks (multi-block): cut off in block 2 and resumed gives the same sentences in the same order as an uninterrupted run', async () => {
    const settings = { ...settingsIk, judgementWindows: judgementWindows() };
    const FOLDERS = { cheonggi_baekgi: manifestOf('cheonggi_baekgi').clips };
    const args = { activityId: 'instruction_key', folders: FOLDERS, loadMaterial: (p) => p.instructionKey(), create: createInstructionKeyActivity, settings };
    const volume = { blocks: 3, itemsPerBlock: 2 };
    const whole = await runWith({ ...args, volume, seed: 11, runOptions: { volume } });
    const stop = new AbortController(); let plays = 0;
    const part = await runWith({ ...args, volume, seed: 11, runOptions: { volume, signal: stop.signal }, onPlay: () => { plays += 1; if (plays === 4) stop.abort(); } }); // practice problems first, then block 1, then in block 2
    expect(part.aborted).toBe(true);
    const s1 = { ...part.record, id: part.recordId };
    const plan = planRestore(s1, { stimulusSetVersion: s1.stimulusSetVersion });
    expect(plan.ok).toBe(true);
    expect(plan.seed).toBe(11);
    const again = await runWith({ ...args, volume: plan.volume, seed: plan.seed, settings: plan.settings, runOptions: { volume: plan.volume, resume: plan } });
    expect(again.record.data.status).toBe('completed');
    expect(clips(again.record)).toEqual(clips(whole.record));
    expect(trialIds(again.record)).toEqual(trialIds(whole.record));
    expect(again.record.data.units.map((u) => u.id)).toEqual(whole.record.data.units.map((u) => u.id)); // no problem twice, none missing
  });

  it('shape_direction_switch, 1 block (single block): resumed from the start of the block gives the same trials', async () => {
    const FOLDERS = { shape_direction_switch: manifestOf('shape_direction_switch').clips };
    const volume = { blocks: 1, itemsPerBlock: 6 };
    const args = { activityId: 'shape_direction_switch', folders: FOLDERS, loadMaterial: (p) => p.shapeDirectionSwitch(), create: createShapeSwitchActivity, settings: settingsShape };
    const whole = await runWith({ ...args, volume, seed: 5, runOptions: { volume } });
    const stop = new AbortController(); let plays = 0;
    const part = await runWith({ ...args, volume, seed: 5, runOptions: { volume, signal: stop.signal }, onPlay: () => { plays += 1; if (plays === 5) { stop.abort(); throw new SessionAbortError('cut'); } } }); // the four practice problems, then the block: cut off while it plays
    expect(part.aborted).toBe(true);
    const s1 = { ...part.record, id: part.recordId };
    const plan = planRestore(s1, { stimulusSetVersion: s1.stimulusSetVersion });
    expect(plan).toMatchObject({ ok: true, fromBlock: 1, skipPractice: true });
    const again = await runWith({ ...args, volume: plan.volume, seed: plan.seed, settings: plan.settings, runOptions: { volume: plan.volume, resume: plan } });
    expect(again.record.data.status).toBe('completed');
    expect(clips(again.record)).toEqual(clips(whole.record));
    expect(again.record.data.units.map((u) => u.id)).toEqual(whole.record.data.units.map((u) => u.id));
  });

  it('cheongbaek_flags, 3 blocks (multi-block): cut off while block 2 plays, resumed gives the same instructions', async () => {
    const FOLDERS = { cheongbaek_flags: manifestOf('cheongbaek_flags').clips };
    const volume = { blocks: 3, itemsPerBlock: 3 };
    const args = { activityId: 'cheongbaek_flags', folders: FOLDERS, loadMaterial: (p) => p.cheongbaekFlags(), create: createCheongbaekActivity, settings: settingsCb };
    const whole = await runWith({ ...args, volume, seed: 5, runOptions: { volume } });
    const stop = new AbortController(); let plays = 0;
    const part = await runWith({ ...args, volume, seed: 5, runOptions: { volume, signal: stop.signal }, onPlay: () => { plays += 1; if (plays === 4) { stop.abort(); throw new SessionAbortError('cut'); } } }); // 2 practice problems, block 1, then block 2
    expect(part.aborted).toBe(true);
    const s1 = { ...part.record, id: part.recordId };
    const plan = planRestore(s1, { stimulusSetVersion: s1.stimulusSetVersion });
    expect(plan).toMatchObject({ ok: true, fromBlock: 2, skipPractice: true });
    const again = await runWith({ ...args, volume: plan.volume, seed: plan.seed, settings: plan.settings, runOptions: { volume: plan.volume, resume: plan } });
    expect(again.record.data.status).toBe('completed');
    expect(clips(again.record)).toEqual(clips(whole.record));
    expect(again.record.data.units.map((u) => u.id)).toEqual(whole.record.data.units.map((u) => u.id));
  });

  it('song_word, 2 blocks of one song: cut off while song 2 plays, resumed gives the same songs in the same order', async () => {
    const song = (id) => ({ id, path: `song_word/${id}.mp3`, sha256: 'a'.repeat(64), bytes: 10, duration_ms: 20000, source: 'data', meta: { title: 't', target_word: '가나', target_onsets_ms: [3000, 9000, 15000] } });
    const FOLDERS = { song_word: [song('s_one'), song('s_two')] };
    const volume = { blocks: 2, itemsPerBlock: 1 };
    const args = { activityId: 'song_word', folders: FOLDERS, loadMaterial: (p) => p.songWord(), create: createSongWordActivity, settings: settingsSong };
    const whole = await runWith({ ...args, volume, seed: 0, runOptions: { volume } });
    const stop = new AbortController(); let plays = 0;
    const part = await runWith({ ...args, volume, seed: 0, runOptions: { volume, signal: stop.signal }, onPlay: () => { plays += 1; if (plays === 2) { stop.abort(); throw new SessionAbortError('cut'); } } });
    expect(part.aborted).toBe(true);
    const s1 = { ...part.record, id: part.recordId };
    const plan = planRestore(s1, { stimulusSetVersion: s1.stimulusSetVersion });
    expect(plan).toMatchObject({ ok: true, fromBlock: 2 });
    const again = await runWith({ ...args, volume: plan.volume, seed: plan.seed, settings: plan.settings, runOptions: { volume: plan.volume, resume: plan } });
    expect(again.record.data.status).toBe('completed');
    expect(clips(again.record)).toEqual(clips(whole.record));
    expect(again.record.data.units.map((u) => u.id)).toEqual(whole.record.data.units.map((u) => u.id));
  });

  it('voice_reaction, 2 blocks of 2 problems: cut off while the first problem of block 2 starts, resumed gives the same problems', async () => {
    const doc = manifestOf('voice_reaction');
    const loader = { loadManifest: async () => ({ stimulusSetVersion: 'legacy-v0', provisional: true, clips: doc.clips }), loadClip: async (f, id) => ({ id, buffer: { duration: doc.clips.find((c) => c.id === id).duration_ms / 1000 } }) };
    const settings = { ...ACTIVITY_MODULES.voice_reaction.settings(), betweenProblemsS: 5 };
    const volume = { blocks: 2, itemsPerBlock: 2 };
    const go = async ({ seed, vol, cutAt = null, resume = null, set = settings }) => {
      const provider = createStimulusProvider({ loader, mode: 'regular' });
      const material = await provider.voiceReaction();
      const stop = new AbortController(); let started = 0;
      const activity = createVoiceReactionActivity({ material, provider, volume: vol, settings: set, seed, keyTarget: fakeTarget(), wait: async () => {},
        ui: { showStatus: (phase) => { if (phase === 'playing') { started += 1; if (started === cutAt) { stop.abort(); throw new SessionAbortError('cut'); } } } } });
      const out = await runActivity({ activity, services: services(), ...base, stimulusSetVersion: await provider.stimulusSetVersion('voice_reaction'), volume: vol, signal: stop.signal, resume, settings: set });
      return { ...out.record, id: out.recordId };
    };
    const whole = await go({ seed: 11, vol: volume });
    const s1 = await go({ seed: 11, vol: volume, cutAt: 3 });
    expect(s1.data.status).toBe('aborted');
    const plan = planRestore(s1, { stimulusSetVersion: s1.stimulusSetVersion });
    expect(plan).toMatchObject({ ok: true, fromBlock: 2 });
    const again = await go({ seed: plan.seed, vol: plan.volume, set: plan.settings, resume: plan });
    expect(again.data.status).toBe('completed');
    expect(clips(again)).toEqual(clips(whole));
    expect(again.data.units.map((u) => u.id)).toEqual(whole.data.units.map((u) => u.id));
  });
});
