// The story-question flow shared by 기억하고 답변하기 (recall_answer) and 소음 속 듣기 (listening_in_noise).
// Per story (legacy flow): signal tone 880 Hz -> the story (소음 속 듣기: with babble noise under it) -> 1 s -> for each of the 2 questions:
// (2nd question: the clip "다음 질문입니다.") -> signal tone 1320 Hz -> the question -> a 10 s answer window that starts when the question has ended.
// The answer is spoken (on-device recognition) or typed (keyboard); Enter (or the screen button) ends it early, 10 s auto-submits it.
// Restarts follow the legacy rule: an interruption during the story replays the story; during a question it repeats that question only.
//
// Raw saved per question (data.raw): {type:'problem', trialId, storyId, questionId, snapshot:{question, story}}  (the stimulus content, so the
// answer can be re-scored later) and {type:'answer', ...} (src/activities/answerCapture.js: the TRANSCRIPT text, alternatives with confidence,
// event times, input mode, recognizer). There is no audio of the participant anywhere. units come from qa/tagging.js.
import { PyRandom } from '../../stimuli/pyRandom.js';
import { abortableWait } from '../framework/index.js';
import { guarded } from '../common.js';
import { createInputSession, switchEvent } from '../inputSession.js';
import { answerRaw, captureAnswer, keyboardLatencyMs, scoringText, speechOnsetApproxMs } from '../answerCapture.js';
import { drawQuestions } from './questionDraw.js';
import { mixPassage } from './noiseMix.js';
import { matchResult, rescoreAnswer, tagAnswer } from './tagging.js';

const START_LEAD_S = 0.15;
const blockRange = (sizes, b, per) => { const start = sizes ? sizes.slice(0, b).reduce((a, n) => a + n, 0) : b * per; return { start, count: sizes ? sizes[b] : per }; };
const AFTER_BEEP_S = 0.15; // [ASSUMPTION] short silence between a signal tone and the clip

const pickStory = (s) => ({ story_id: s.story_id, text: s.text, info_units: s.info_units, difficulty_metadata: s.difficulty_metadata ?? {} });
const pickQuestion = (q) => ({
  question_id: q.question_id, story_id: q.story_id, order_in_block: q.order_in_block, question_type: q.question_type, answer_category: q.answer_category,
  question_text: q.question_text, units: q.units, confusables: q.confusables ?? [], input_error_candidates: q.input_error_candidates ?? [], difficulty_metadata: q.difficulty_metadata ?? {},
});

/**
 * @param {object} o
 * @param {string} o.activityId  'recall_answer' | 'listening_in_noise'
 * @param {string} o.guideText
 * @param {object} o.material    provider.recallAnswer() / provider.listeningInNoise()
 * @param {{blocks:number, itemsPerBlock:number}} o.volume   itemsPerBlock = stories per block
 * @param {object} o.speech      createSpeechInput() object ({ createRecognizer })
 * @param {string} o.inputMode   'speech' | 'keyboard' (decided before the session)
 * @param {object} o.inputInfo   { setting, reason, availability } saved in the record
 * @param {number} [o.noiseStart=0]  resume: how many noises the cut-off session already made, so that every playback still gets a NEW noise
 */
export function createStoryActivity({
  activityId, guideText, material, provider, volume, settings, seed = Math.floor(Math.random() * 2 ** 30), ui = {}, wait = abortableWait, keyTarget = globalThis.window,
  onJudgment, speech, inputMode, inputInfo = {}, maxAnswerMs, noiseStart = 0,
  fixedBlocks = null, // DEMO: blocks of story ids played exactly as given, in this order (no slicing of the bank); null = the normal bank order
}) {
  const input = createInputSession({ mode: inputMode, inputInfo }); // the input of THIS session: may fall back to the keyboard
  const sizes = fixedBlocks ? fixedBlocks.map((b) => b.length) : null;
  const total = sizes ? sizes.reduce((a, n) => a + n, 0) : volume.blocks * volume.itemsPerBlock;
  const noisy = activityId === 'listening_in_noise';
  let plan = null;
  const buffers = new Map();
  const loadBuffer = async (clipId) => {
    if (!buffers.has(clipId)) buffers.set(clipId, (await provider.loadClip(activityId, clipId)).buffer);
    return buffers.get(clipId);
  };
  const answerMs = maxAnswerMs ?? settings.answerWindowS * 1000;
  let noiseCounter = noiseStart;

  return {
    id: activityId,
    plan: () => plan,

    async load(ctx) {
      if (!fixedBlocks && total > material.stories.length) throw new RangeError(`only ${material.stories.length} stories are available, ${total} were requested`);
      const rng = new PyRandom(seed);
      const stories = fixedBlocks // legacy: the first stories of the bank, no shuffle; DEMO bundle: exactly the listed ids
        ? fixedBlocks.flat().map((id) => material.stories.find((s) => s.story_id === id) ?? (() => { throw new RangeError(`story ${id} is not in the bank`); })())
        : material.stories.slice(0, total);
      const drawn = drawQuestions({ stories, questions: material.questions }, rng, settings.questionsPerStory);
      plan = stories.map((story) => ({ story, questions: drawn.questions.filter((q) => q.story_id === story.story_id).sort((a, b) => a.order_in_block - b.order_in_block) }));
      for (const p of plan) if (p.questions.length !== settings.questionsPerStory) throw new RangeError(`story ${p.story.story_id} has ${p.questions.length} questions`);
      ctx.recorder.set('sessionSeed', seed);
      ctx.recorder.set('inputMode', inputMode);
      ctx.recorder.set('recognizer', speech.info(inputMode));
      ctx.recorder.set('inputSelection', inputInfo);
      ctx.recorder.addRaw({ type: 'inputMethod', mode: inputMode, reason: input.initialReason ?? inputInfo.reason ?? null, setting: inputInfo.setting ?? null, fallback: inputMode === 'keyboard' && inputInfo.setting !== undefined && inputInfo.setting !== 'keyboard', atMs: ctx.clock.now(), trialId: null });
      for (const p of plan) {
        await loadBuffer(p.story.clipId);
        for (const q of p.questions) await loadBuffer(q.clipId);
      }
      if (material.nextQuestion) await loadBuffer(material.nextQuestion.clipId);
      if (noisy) for (const c of material.babble) await loadBuffer(c.clipId);
    },

    async intro(ctx) { await guarded(ui.showGuide?.(guideText, { keys: ['enter'] }), ctx.signal); },

    blockCount: () => (sizes ? sizes.length : volume.blocks),

    async runBlock(ctx, b) {
      const { start, count } = blockRange(sizes, b, volume.itemsPerBlock);
      for (let j = 0; j < count; j += 1) {
        const index = start + j;
        const base = `b${b + 1}s${j + 1}`;
        const { story, questions } = plan[index];
        await ctx.runProblem(`${base}:story`, (run) => playStory(ctx, `${base}:story`, story, run));
        for (let k = 0; k < questions.length; k += 1) {
          await ctx.runProblem(`${base}q${k + 1}`, (run) => askQuestion(ctx, `${base}q${k + 1}`, story, questions[k], k, run));
        }
        if (index < total - 1) await wait(settings.betweenStoriesMs, ctx.signal);
      }
    },

    dispose(ctx) { ctx.audio?.stopAll(); },
  };

  /** Beep + clip on the audio clock. Returns the onset / end on the performance clock. */
  async function playClips(ctx, signal, steps) {
    const { audio, clock } = ctx;
    const perfOf = (when) => audio.ctxToPerfMs(when) ?? clock.now() + (when - audio.now()) * 1000;
    let when = audio.now() + START_LEAD_S;
    const out = [];
    for (const step of steps) {
      if (step.beep) {
        audio.beepAt(when, { frequency: step.beep.hz, durationMs: step.beep.ms });
        out.push({ role: step.role, clipId: null, scheduledMs: perfOf(when), when });
        when += step.beep.ms / 1000 + AFTER_BEEP_S;
      } else {
        audio.playAt(step.buffer, when);
        out.push({ role: step.role, clipId: step.clipId, scheduledMs: perfOf(when), when, durationMs: step.buffer.duration * 1000, extra: step.extra });
        when += step.buffer.duration + (step.gapAfterMs ?? 0) / 1000;
      }
    }
    await wait((when - audio.now()) * 1000 + 50, signal);
    // read the audio-clock -> performance-clock conversion ONCE: these exact numbers are saved
    return out.map((o) => ({ ...o, onsetPerfMs: audio.ctxToPerfMs(o.when), onsetMs: audio.ctxToPerfMs(o.when) ?? o.scheduledMs }));
  }

  async function storyBuffer(ctx, story, trialId) {
    const passage = await loadBuffer(story.clipId);
    if (!noisy) return { buffer: passage, extra: null };
    noiseCounter += 1;
    const noiseSeed = (seed * 1009 + noiseCounter) % 2 ** 31; // a NEW noise at every playback (legacy); the seed is saved
    const sr = passage.sampleRate ?? ctx.audio.ctx.sampleRate;
    const clips = material.babble.map((c) => ({ clipId: c.clipId, voice: c.voice, samples: buffers.get(c.clipId).getChannelData(0) }));
    const { samples, meta } = mixPassage(passage.getChannelData(0), clips, settings.babble, new PyRandom(noiseSeed), sr, settings.passageVoice);
    const buffer = ctx.audio.ctx.createBuffer(1, samples.length, sr);
    buffer.copyToChannel(samples, 0);
    return { buffer, extra: { trialId, noiseSeed, ...meta } };
  }

  async function playStory(ctx, trialId, story, { signal }) {
    ui.showStatus?.('playing', { text: '이야기를 잘 들어 보세요.' });
    const { buffer, extra } = await storyBuffer(ctx, story, trialId);
    const played = await playClips(ctx, signal, [
      { role: 'story_beep', beep: { hz: settings.storyHz, ms: settings.beepMs } },
      { role: 'story', clipId: story.clipId, buffer, extra, gapAfterMs: settings.gapStoryToQuestionMs },
    ]);
    played.forEach((p, i) => ctx.recorder.addPresented({
      trialId, role: p.role, index: i, clipId: p.clipId, sha256: p.clipId ? material.sha256?.(p.clipId) ?? null : null, placeholder: p.clipId ? undefined : true,
      scheduledMs: p.scheduledMs, onsetPerfMs: p.onsetPerfMs ?? null, ...(p.extra ? { noise: p.extra } : {}),
    }));
    if (extra) ctx.recorder.addRaw({ type: 'noise', ...extra });
  }

  async function askQuestion(ctx, trialId, story, question, k, { signal, attempt }) {
    ui.showStatus?.('playing', { text: '질문을 잘 들어 보세요.' });
    const steps = [];
    if (k > 0 && material.nextQuestion) steps.push({ role: 'next_question', clipId: material.nextQuestion.clipId, buffer: await loadBuffer(material.nextQuestion.clipId), gapAfterMs: 300 });
    steps.push({ role: 'question_beep', beep: { hz: settings.questionHz, ms: settings.beepMs } });
    steps.push({ role: 'question', clipId: question.clipId, buffer: await loadBuffer(question.clipId) });
    const played = await playClips(ctx, signal, steps);
    const q = played[played.length - 1];
    const stimulusEndMs = q.onsetMs + q.durationMs;
    ui.showStatus?.('answering', { text: input.mode === 'speech' ? '답을 말씀하세요. 끝나면 엔터를 누르세요.' : '답을 입력하고 엔터를 누르세요.' });
    const answer = await captureAnswer({ ui, speech, mode: input.mode, submitLabel: 'ENTER', countdown: true, prompt: question.question_text, maxMs: answerMs, keyTarget, clock: ctx.clock, wait, signal, input, onSwitch: (sw) => ctx.recorder.addRaw(switchEvent({ ...sw, trialId, setting: inputInfo.setting ?? null })) });
    const usedMode = answer.mode; // 'keyboard' when the speech input fell back during this answer
    // commit (only a finished attempt leaves data behind)
    const snapshot = { question: pickQuestion(question), story: pickStory(story) };
    const text = scoringText(answer.result.text, question.units.length, usedMode);
    const raw = { ...answerRaw(answer, { trialId, inputMode: usedMode, stimulusEndMs }), scoredText: text, scoredTextRule: text === answer.result.text ? 'as_is' : 'speech_words_to_units' };
    const units = tagAnswer(activityId, {
      question: snapshot.question, story: snapshot.story, scoredText: text, rawText: answer.result.text, autoSubmitted: answer.autoSubmitted, trialId, inputMode: usedMode,
      rtMs: keyboardLatencyMs(answer.result, stimulusEndMs), speechOnsetApproxMs: speechOnsetApproxMs(answer.result, stimulusEndMs), engineError: answer.result.error?.code ?? null,
    });
    ctx.recorder.addRaw({ type: 'problem', trialId, storyId: story.story_id, questionId: question.question_id, snapshot });
    ctx.recorder.addRaw(raw);
    played.forEach((p, i) => ctx.recorder.addPresented({
      trialId, role: p.role, index: i, clipId: p.clipId, sha256: p.clipId ? material.sha256?.(p.clipId) ?? null : null, placeholder: p.clipId ? undefined : true,
      scheduledMs: p.scheduledMs, onsetPerfMs: p.onsetPerfMs ?? null,
    }));
    units.forEach((u) => ctx.recorder.addUnit(u));
    ctx.completeTrial();
    if (onJudgment) {
      const match = matchResult(activityId, snapshot, raw);
      await guarded(onJudgment({
        trialId, attempt, units, presses: [], onsets: [q.onsetMs], windows: { answerWindowMs: answerMs },
        answer: { inputMode: usedMode, text: answer.result.text, scoredText: text, status: match.status, errorType: match.error_type, matched: match.matched_units, submitBy: answer.submitBy },
      }), signal);
    }
    return { units };
  }
}

/** Re-make ALL units of a SAVED record from its raw data. Must equal the saved units (the transcript is raw data). */
export function rescoreStoryUnits(activityId, record) {
  const { raw } = record.data;
  const problems = new Map(raw.filter((r) => r.type === 'problem').map((r) => [r.trialId, r]));
  return raw.filter((r) => r.type === 'answer').flatMap((a) => rescoreAnswer(activityId, problems.get(a.trialId).snapshot, a));
}
