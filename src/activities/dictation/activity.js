// Dictation (받아 말하기, id dictation) wired to the shared framework.
// Per sentence (legacy flow): cue tone 600 Hz -> 0.5 s -> the sentence (once) -> signal tone 1000 Hz -> the participant says (or types) the sentence ->
// Enter (or the screen button) ends the answer. The recognizer starts AFTER the signal tone, so the sentence and the tones are never "heard".
// Input: on-device speech recognition when the browser has it for Korean, otherwise the keyboard (src/speech/, src/config/inputMethod.json).
// There is no practice (the legacy activity had none). Sentences: the legacy bank, in the legacy balanced order (difficulty levels mixed).
//
// Raw saved per sentence (data.raw): {type:'problem', trialId, sentence:{...}} and {type:'answer', ...} = the TRANSCRIPT text, alternatives with
// confidence, event times, input mode, recognizer (see answerCapture.js). Speech timing is APPROXIMATE (recognizer latency): it is marked in
// every answer entry (timingNote) and is not used as a precise reaction time. No audio of the participant exists anywhere.
import { PyRandom } from '../../stimuli/pyRandom.js';
import { abortableWait } from '../framework/index.js';
import { guarded } from '../common.js';
import { createInputSession, switchEvent } from '../inputSession.js';
import { answerRaw, captureAnswer, keyboardLatencyMs, speechOnsetApproxMs } from '../answerCapture.js';
import { buildBalancedOrder } from './order.js';
import { classifyTrialErrors, orderAccuracyScore, sentenceMeaningScore } from './classify.js';
import { rescoreTrial, tagSentence } from './tagging.js';

export const ACTIVITY_ID = 'dictation';
export const GUIDE_TEXT = '문장을 한 번 들려 드려요. 신호음이 울리면, 들은 문장을 그대로 말해 주세요. 말을 마치면 엔터를 누르세요.';
export const GUIDE_KEYS = ['enter'];
const START_LEAD_S = 0.15;
const blockRange = (sizes, b, per) => { const start = sizes ? sizes.slice(0, b).reduce((a, n) => a + n, 0) : b * per; return { start, count: sizes ? sizes[b] : per }; };

const pickSentence = (s) => ({ sentence_id: s.sentence_id, text: s.text, word_count: s.word_count, difficulty_level: s.difficulty_level, words: s.words });

export function createDictationActivity({
  material, provider, volume, settings, seed = Math.floor(Math.random() * 2 ** 30), ui = {}, wait = abortableWait, keyTarget = globalThis.window, onJudgment,
  speech, inputMode, inputInfo = {}, maxAnswerMs = (settings.maxListenS ?? 20) * 1000,
  fixedBlocks = null, // DEMO: blocks of sentence ids played exactly as given, in this order (no balanced order); null = the normal order
}) {
  const input = createInputSession({ mode: inputMode, inputInfo }); // the input of THIS session: may fall back to the keyboard
  const sizes = fixedBlocks ? fixedBlocks.map((b) => b.length) : null;
  const total = sizes ? sizes.reduce((a, n) => a + n, 0) : volume.blocks * volume.itemsPerBlock;
  let order = [];
  const buffers = new Map();
  const loadBuffer = async (clipId) => {
    if (!buffers.has(clipId)) buffers.set(clipId, (await provider.loadClip(ACTIVITY_ID, clipId)).buffer);
    return buffers.get(clipId);
  };

  return {
    id: ACTIVITY_ID,
    order: () => order,

    async load(ctx) {
      if (!fixedBlocks && total > material.sentences.length) throw new RangeError(`only ${material.sentences.length} sentences are available, ${total} were requested`);
      order = fixedBlocks
        ? fixedBlocks.flat().map((id) => material.sentences.find((s) => s.sentence_id === id) ?? (() => { throw new RangeError(`sentence ${id} is not available`); })())
        : buildBalancedOrder(material.sentences, new PyRandom(seed)).slice(0, total);
      ctx.recorder.set('sessionSeed', seed);
      ctx.recorder.set('inputMode', inputMode);
      ctx.recorder.set('recognizer', speech.info(inputMode));
      ctx.recorder.set('inputSelection', inputInfo);
      ctx.recorder.addRaw({ type: 'inputMethod', mode: inputMode, reason: input.initialReason ?? inputInfo.reason ?? null, setting: inputInfo.setting ?? null, fallback: inputMode === 'keyboard' && inputInfo.setting !== undefined && inputInfo.setting !== 'keyboard', atMs: ctx.clock.now(), trialId: null });
      for (const s of order) await loadBuffer(s.clipId);
    },

    async intro(ctx) { await guarded(ui.showGuide?.(GUIDE_TEXT, { keys: GUIDE_KEYS }), ctx.signal); },

    blockCount: () => (sizes ? sizes.length : volume.blocks),

    async runBlock(ctx, b) {
      const { start, count } = blockRange(sizes, b, volume.itemsPerBlock);
      for (let j = 0; j < count; j += 1) {
        const index = start + j;
        await ctx.runProblem(`b${b + 1}t${j + 1}`, (run) => playTrial(ctx, `b${b + 1}t${j + 1}`, order[index], run));
        if (index < total - 1) await wait(settings.betweenTrialsMs, ctx.signal);
      }
    },

    dispose(ctx) { ctx.audio?.stopAll(); },
  };

  async function playTrial(ctx, trialId, sentence, { signal, attempt }) {
    const { audio, clock } = ctx;
    const buffer = await loadBuffer(sentence.clipId);
    const perfOf = (when) => audio.ctxToPerfMs(when) ?? clock.now() + (when - audio.now()) * 1000;
    ui.showStatus?.('playing', { text: '문장을 잘 들어 보세요.' });
    const cueWhen = audio.now() + START_LEAD_S;
    audio.beepAt(cueWhen, { frequency: settings.cueHz, durationMs: settings.cueMs });
    const sentenceWhen = cueWhen + settings.cueMs / 1000 + settings.cueGapMs / 1000;
    audio.playAt(buffer, sentenceWhen);
    const signalWhen = sentenceWhen + buffer.duration + 0.1;
    audio.beepAt(signalWhen, { frequency: settings.signalHz, durationMs: settings.signalMs });
    const answerWhen = signalWhen + settings.signalMs / 1000 + settings.afterSignalMs / 1000;
    const scheduled = { cue: perfOf(cueWhen), sentence: perfOf(sentenceWhen), signal: perfOf(signalWhen) };
    await wait((answerWhen - audio.now()) * 1000, signal);
    // read the audio-clock -> performance-clock conversion ONCE: these exact numbers are saved
    const onset = { cue: audio.ctxToPerfMs(cueWhen), sentence: audio.ctxToPerfMs(sentenceWhen), signal: audio.ctxToPerfMs(signalWhen) };
    const sentenceOnsetMs = onset.sentence ?? scheduled.sentence;
    const stimulusEndMs = sentenceOnsetMs + buffer.duration * 1000;
    ui.showStatus?.('answering', { text: input.mode === 'speech' ? '들은 문장을 말씀하세요. 끝나면 엔터를 누르세요.' : '들은 문장을 입력하고 엔터를 누르세요.' });
    const answer = await captureAnswer({ ui, speech, mode: input.mode, prompt: '들은 문장을 그대로 말해 주세요.', maxMs: maxAnswerMs, keyTarget, clock, wait, signal, input, onSwitch: (sw) => ctx.recorder.addRaw(switchEvent({ ...sw, trialId, setting: inputInfo.setting ?? null })) });
    const usedMode = answer.mode; // 'keyboard' when the speech input fell back during this answer

    // commit (only a finished attempt leaves data behind)
    const snap = pickSentence(sentence);
    const text = answer.result.text;
    const units = tagSentence(snap, text, {
      trialId, inputMode: usedMode, rtMs: keyboardLatencyMs(answer.result, stimulusEndMs), speechOnsetApproxMs: speechOnsetApproxMs(answer.result, stimulusEndMs), engineError: answer.result.error?.code ?? null,
    });
    ctx.recorder.addRaw({ type: 'problem', trialId, sentence: snap });
    ctx.recorder.addRaw({ ...answerRaw(answer, { trialId, inputMode: usedMode, stimulusEndMs }) });
    [['cue_beep', null, scheduled.cue, onset.cue], ['sentence', sentence.clipId, scheduled.sentence, onset.sentence], ['signal_beep', null, scheduled.signal, onset.signal]].forEach(([role, clipId, s, o], i) => {
      ctx.recorder.addPresented({ trialId, role, index: i, clipId, sha256: clipId ? sentence.sha256 ?? null : null, ...(clipId ? {} : { placeholder: true }), scheduledMs: s, onsetPerfMs: o ?? null });
    });
    units.forEach((u) => ctx.recorder.addUnit(u));
    ctx.completeTrial();
    if (onJudgment) {
      const errors = classifyTrialErrors(snap, text);
      await guarded(onJudgment({
        trialId, attempt, units, presses: [], onsets: [sentenceOnsetMs], windows: { maxAnswerMs },
        answer: { inputMode: usedMode, text, original: sentence.text, errors: errors.map((e) => `${e.error_type}${e.surface_form ? ` ${e.surface_form}` : ''}${e.response_form ? ` -> ${e.response_form}` : ''}`), wordMatchRate: sentenceMeaningScore(snap.words.length, errors), orderAccuracy: orderAccuracyScore(snap.words.length, errors), submitBy: answer.submitBy },
      }), signal);
    }
    return { units };
  }
}

/** Re-make ALL units of a SAVED record from its raw data. Must equal the saved units (the transcript is raw data). */
export function rescoreUnits(record) {
  const { raw } = record.data;
  const problems = new Map(raw.filter((r) => r.type === 'problem').map((r) => [r.trialId, r]));
  return raw.filter((r) => r.type === 'answer').flatMap((a) => rescoreTrial(problems.get(a.trialId), a));
}
