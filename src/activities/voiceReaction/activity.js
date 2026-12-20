// Voice reaction (목소리 반응하기), the pilot activity, wired to the shared framework.
//
// Flow per session:  start button (sound unlock, outside this file) -> guide -> for each problem:
//   reference voice (replay once) -> cue beep (WebAudio, no file) -> utterances 500 ms apart -> 5 s wait -> next problem
// Answers: O = pad key 5 ("t"), X = pad key 2 ("s"). Nothing is recorded from the participant's voice; the microphone is never used.
//
// Raw data saved (data.raw / data.presented / data.units):
//   raw:       {type:'problem', trialId, scriptId, seed, referenceSpeaker, speakerVoiceMap, utterances:[...]}
//              {type:'press', trialId, key, answer, timeStamp}       every pad key press of a completed problem
//   presented: one entry per sound: reference voice, cue beep, each utterance (with scheduledMs and onsetPerfMs)
//   units:     scoring_v3 units made by tagging.js (re-made from raw + presented by rescoreUnits)
// Units and presses are committed only when a problem has finished, so a restarted problem never leaves half-data behind.
import { PyRandom } from '../../stimuli/pyRandom.js';
import { abortableWait, createKeyCapture, raceAbort } from '../framework/index.js';
import { buildProblem } from './problemBuilder.js';
import { tagUtterances } from './tagging.js';

export const ACTIVITY_ID = 'voice_reaction';
export const GUIDE_TEXT = '먼저 목표 목소리를 들려 드려요. 대화를 듣다가 목소리가 바뀌면, 목표 목소리로 바뀌었을 때는 O 버튼을, 다른 목소리로 바뀌었을 때는 X 버튼을 누르세요. 목소리가 바뀌지 않으면 아무것도 누르지 마세요.';
export const GUIDE_KEYS = ['o', 'x'];

const BEEP_LEAD_S = 0.3; // [ASSUMPTION] silence before the cue beep
const BEEP_MS = 200;
const AFTER_BEEP_S = 0.2; // plus gapMs: first utterance starts this long after the beep ends  [ASSUMPTION]
const START_LEAD_S = 0.15; // schedule a little ahead of "now" so the start is not late

const blockRange = (sizes, b, per) => { const start = sizes ? sizes.slice(0, b).reduce((a, n) => a + n, 0) : b * per; return { start, count: sizes ? sizes[b] : per }; };

/**
 * @param {object} options
 * @param {object} options.material      provider.voiceReaction()
 * @param {object} options.provider      loadClip(activityId, clipId)
 * @param {{blocks:number, itemsPerBlock:number}} options.volume
 * @param {object} options.settings      { gapMs, betweenProblemsS, voicePool, windows }   (PROVISIONAL, passed in)
 * @param {number} [options.seed]        session seed (default: random)
 * @param {object} [options.ui]          see src/ui/voiceReactionScreen.js
 * @param {Function} [options.wait]      (ms, signal) -> Promise; default abortableWait
 * @param {object} [options.keyTarget]   where key events come from (default window)
 * @param {Function} [options.onJudgment] check mode: called with the judgment info after each problem; may return a promise
 */
export function createVoiceReactionActivity({
  material, provider, volume, settings, seed = Math.floor(Math.random() * 2 ** 31), ui = {}, wait = abortableWait,
  keyTarget = globalThis.window, onJudgment,
  fixedBlocks = null, // DEMO: blocks of script ids played exactly as given, in this order (no shuffle); null = shuffled draw
}) {
  let problems = [];
  const buffers = new Map(); // clipId -> AudioBuffer
  const sizes = fixedBlocks ? fixedBlocks.map((b) => b.length) : null;
  const total = sizes ? sizes.reduce((a, n) => a + n, 0) : volume.blocks * volume.itemsPerBlock;

  async function clip(clipId) {
    if (!buffers.has(clipId)) buffers.set(clipId, (await provider.loadClip(ACTIVITY_ID, clipId)).buffer);
    return buffers.get(clipId);
  }

  return {
    id: ACTIVITY_ID,
    problems: () => problems,

    async load(ctx) {
      const rng = new PyRandom(seed);
      const ids = fixedBlocks ? fixedBlocks.flat() : [...material.scriptIds];
      if (fixedBlocks) { for (const id of ids) if (!material.scripts[id]) throw new RangeError(`script ${id} is not available`); }
      else if (total > ids.length) throw new RangeError(`only ${ids.length} scripts are available, ${total} problems were requested`);
      if (!fixedBlocks) rng.shuffle(ids);
      problems = ids.slice(0, total).map((scriptId, i) => {
        const problemSeed = rng.randbelow(2 ** 31);
        const p = buildProblem(scriptId, material.scripts[scriptId], material.lookupClip, problemSeed, settings.voicePool);
        return { ...p, trialId: `p${i + 1}` };
      });
      ctx.recorder.set('sessionSeed', seed);
      for (const p of problems) {
        for (const u of p.utterances) await clip(u.clipId);
        await clip(material.voiceLine('cue', p.speakerVoiceMap[p.referenceSpeaker]).clipId);
      }
    },

    async intro(ctx) {
      await raceAbort(ui.showGuide?.(GUIDE_TEXT, { keys: GUIDE_KEYS }), ctx.signal);
    },

    blockCount: () => (sizes ? sizes.length : volume.blocks),

    async runBlock(ctx, blockIndex) {
      const { start, count } = blockRange(sizes, blockIndex, volume.itemsPerBlock);
      for (let j = 0; j < count; j += 1) {
        const index = start + j;
        const problem = problems[index];
        const outcome = await ctx.runProblem(problem.trialId, (run) => playProblem(ctx, problem, run));
        if (outcome?.skipped) { ui.showStatus?.('skipped', { trialId: problem.trialId }); }
        if (index < total - 1) {
          ui.showStatus?.('between'); // (no text: the old rest message is gone)
          await wait(settings.betweenProblemsS * 1000, ctx.signal);
        }
      }
    },

    dispose(ctx) {
      ctx.audio?.stopAll();
    },
  };

  async function playProblem(ctx, problem, { signal, attempt }) { // 2nd argument comes from ctx.runProblem
    const { audio, clock } = ctx;
    const presses = [];
    const capture = createKeyCapture({ target: keyTarget, onKey: (k) => presses.push(k) });
    try {
      const perfOf = (when) => audio.ctxToPerfMs(when) ?? clock.now() + (when - audio.now()) * 1000;
      const presented = [];
      const refVoice = problem.speakerVoiceMap[problem.referenceSpeaker];
      const refClip = material.voiceLine('cue', refVoice);
      ui.showStatus?.('reference', { trialId: problem.trialId });

      // 1) reference voice, replay once
      const playRef = async () => {
        const when = audio.now() + START_LEAD_S;
        const handle = audio.playAt(await clip(refClip.clipId), when);
        presented.push({ trialId: problem.trialId, role: 'reference', clipId: refClip.clipId, sha256: null, scheduledMs: perfOf(when), onsetPerfMs: audio.ctxToPerfMs(when) });
        await wait((when - audio.now()) * 1000 + refClip.durationMs, signal);
        return handle;
      };
      await playRef();
      const choice = (await raceAbort(ui.waitReference?.({ signal, canReplay: true }), signal)) ?? 'start';
      if (choice === 'replay') { await playRef(); await raceAbort(ui.waitReference?.({ signal, canReplay: false }), signal); }

      // 2) cue beep (WebAudio, no file), then the utterances back to back on the audio clock
      const beepWhen = audio.now() + BEEP_LEAD_S;
      audio.beepAt(beepWhen, { durationMs: BEEP_MS });
      presented.push({ trialId: problem.trialId, role: 'cue_beep', clipId: null, sha256: null, scheduledMs: perfOf(beepWhen), onsetPerfMs: audio.ctxToPerfMs(beepWhen) });
      const startWhen = beepWhen + BEEP_MS / 1000 + AFTER_BEEP_S + settings.gapMs / 1000;
      const buffersInOrder = await Promise.all(problem.utterances.map((u) => clip(u.clipId)));
      const sequence = audio.playSequence(buffersInOrder, startWhen, settings.gapMs);
      const scheduled = sequence.map((s) => perfOf(s.when));
      ui.showStatus?.('playing', { trialId: problem.trialId });
      const last = sequence[sequence.length - 1];
      const endMs = (last.when + last.durationS - audio.now()) * 1000 + settings.windows.lateEndMs;
      await wait(endMs, signal);

      // 3) commit: onsets (from the audio clock), presses, units
      const onsetPerf = sequence.map((s) => audio.ctxToPerfMs(s.when)); // read ONCE: these exact numbers are saved and used for scoring
      const onsets = onsetPerf.map((t, i) => t ?? scheduled[i]);
      problem.utterances.forEach((u, i) => presented.push({
        trialId: problem.trialId, role: 'utterance', utteranceIndex: u.index, clipId: u.clipId, sha256: material.lookupClip(problem.scriptId, u.index, u.voice).sha256 ?? null,
        scheduledMs: scheduled[i], onsetPerfMs: onsetPerf[i],
      }));
      const units = tagUtterances(problem.utterances, onsets, presses, settings.windows, { trialId: problem.trialId, scriptId: problem.scriptId });
      ctx.recorder.addRaw(problemRaw(problem));
      for (const p of presses) ctx.recorder.addRaw({ type: 'press', trialId: problem.trialId, key: p.key, answer: p.key === 't' ? 'O' : p.key === 's' ? 'X' : null, timeStamp: p.timeStamp });
      presented.forEach((p) => ctx.recorder.addPresented(p));
      units.forEach((u) => ctx.recorder.addUnit(u));
      ctx.completeTrial();
      if (onJudgment) await raceAbort(onJudgment({ trialId: problem.trialId, attempt, units, presses, onsets, windows: settings.windows }), signal);
      return { units };
    } finally {
      capture.stop();
      audio.stopAll();
    }
  }
}

function problemRaw(problem) {
  return {
    type: 'problem', trialId: problem.trialId, scriptId: problem.scriptId, seed: problem.seed, referenceSpeaker: problem.referenceSpeaker,
    speakerVoiceMap: problem.speakerVoiceMap,
    utterances: problem.utterances.map((u) => ({
      index: u.index, speaker: u.scriptSpeaker, voice: u.voice, isReference: u.isReference, isFirst: u.isFirst, isTransition: u.isTransition,
      correctAnswer: u.correctAnswer, clipId: u.clipId, durationMs: u.durationMs,
    })),
  };
}

/**
 * Re-make the scoring units from a SAVED record (raw + presented + settings). Must give the same units that were saved, which is
 * what lets scoring rules change later without losing old sessions.
 */
export function rescoreUnits(record) {
  const { raw, presented, settings } = record.data;
  const units = [];
  for (const problem of raw.filter((r) => r.type === 'problem')) {
    const onsets = presented
      .filter((p) => p.trialId === problem.trialId && p.role === 'utterance')
      .sort((a, b) => a.utteranceIndex - b.utteranceIndex)
      .map((p) => p.onsetPerfMs ?? p.scheduledMs);
    const presses = raw.filter((r) => r.type === 'press' && r.trialId === problem.trialId).map((r) => ({ key: r.key, timeStamp: r.timeStamp }));
    units.push(...tagUtterances(problem.utterances, onsets, presses, settings.windows, { trialId: problem.trialId, scriptId: problem.scriptId }));
  }
  return units;
}
