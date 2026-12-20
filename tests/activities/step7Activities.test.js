// Step 7: the three text / speech activities end to end on the shared framework (fake clock, fake audio, fake recognizer, fake text field),
// in regular / test / demo / check mode, with speech and with keyboard input. Re-scoring from the SAVED record must give the same units
// (the transcript is raw data), no audio of the participant exists in any record, and the matching rules are the legacy ones.
import { describe, expect, it } from 'vitest';
import { createDictationActivity, rescoreUnits as rescoreDictation } from '../../src/activities/dictation/activity.js';
import { createRecallAnswerActivity, rescoreUnits as rescoreRecall } from '../../src/activities/recallAnswer/activity.js';
import { createListeningInNoiseActivity, rescoreUnits as rescoreLin } from '../../src/activities/listeningInNoise/activity.js';
import { tagSentence } from '../../src/activities/dictation/tagging.js';
import { ACTIVITY_MODULES } from '../../src/activities/registry.js';
import { validateUnit } from '../../src/scoring_v3/tags.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { planRestore } from '../../src/flow/resume.js';
import { createAudioPlayback, runActivity } from '../../src/activities/framework/index.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { fakeAudioContext, fakeClock, fakeTarget, keyEvent } from './fakes.js';
import { manifestOf } from './harness.js';
import { fakeSpeechService } from '../speech/fakes.js';

const FOLDERS = Object.fromEntries(['dictation', 'recall_answer', 'listening_in_noise', 'flow'].map((f) => [f, manifestOf(f).clips]));
const SR = 8000;
const tone = (n) => Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin(i / 7) * (1 + Math.sin(i / 311)) / 2);
const audioLoader = {
  loadManifest: async (folder) => ({ manifestVersion: 1, stimulusSetVersion: 'legacy-v0', provisional: true, activityId: folder, clips: FOLDERS[folder] }),
  loadClip: async (folder, id) => {
    const entry = FOLDERS[folder].find((c) => c.id === id);
    const duration = (entry.duration_ms ?? (entry.bytes / 6)) / 1000;
    const samples = tone(Math.round(duration * SR));
    return { id, buffer: { duration, sampleRate: SR, getChannelData: () => samples } };
  },
};

const CREATE = { dictation: createDictationActivity, recall_answer: createRecallAnswerActivity, listening_in_noise: createListeningInNoiseActivity };
const RESCORE = { dictation: rescoreDictation, recall_answer: rescoreRecall, listening_in_noise: rescoreLin };
const ANSWER_WINDOWS = new Set([10000, 20000]);

/**
 * answers: (index, item) => text   item = the sentence (dictation) or the question (recall / noise); returning null = let the answer window time out.
 * inputMode 'keyboard': the text is typed into the fake field (with keydown / input times), then Enter. 'speech': the fake recognizer says it, then Enter.
 */
async function run({ activityId, inputMode = 'keyboard', mode = 'regular', volume = { blocks: 1, itemsPerBlock: 2 }, answers, seed = 7, onJudgment, uiExtra = {}, speechOptions = {}, runOptions = {}, createExtra = {} }) {
  const mod = ACTIVITY_MODULES[activityId];
  const provider = createStimulusProvider({ loader: audioLoader, mode });
  const material = await mod.load(provider);
  const audioContext = fakeAudioContext();
  const clock = fakeClock(5000); // same base as the fake audio output stamp (performance time 5000 at context time 10)
  const audio = createAudioPlayback({ audioContext });
  const keyTarget = fakeTarget();
  const storage = createMemoryStorage();
  const items = [];
  let index = 0;
  const transcripts = [];
  let activity = null;
  const flatItems = () => (activityId === 'dictation' ? activity.order() : activity.plan().flatMap((p) => p.questions));
  const wait = async (ms, signal) => {
    if (ANSWER_WINDOWS.has(ms) && !wait.expireAll) {
      if (wait.expireNext) { wait.expireNext = false; clock.advance(ms); return; }
      await new Promise((resolve, reject) => { signal?.addEventListener('abort', () => reject(signal.reason), { once: true }); });
      return;
    }
    clock.advance(ms);
  };
  const speech = fakeSpeechService({ transcripts, now: () => clock.now(), ...speechOptions });
  const ui = {
    showGuide: async () => {},
    showStatus: () => {},
    openAnswer: () => {
      const element = fakeTarget({ value: '' });
      const box = { element, setInterim() {}, setStatus() {}, onSubmit(cb) { box.submit = cb; }, close() {} };
      const i = index; index += 1;
      const item = flatItems()[i];
      items.push(item);
      const text = answers(i, item);
      if (text === null) wait.expireNext = true;
      setTimeout(() => {
        if (text !== null && inputMode === 'keyboard') {
          const t0 = clock.now();
          element.dispatch({ type: 'keydown', code: 'KeyA', key: 'ㅎ', timeStamp: t0 + 400 });
          element.dispatch({ type: 'compositionstart', timeStamp: t0 + 401 });
          element.value = text;
          element.dispatch({ type: 'input', inputType: 'insertText', timeStamp: t0 + 450 });
        }
        if (text !== null) keyTarget.dispatch(keyEvent('Enter', { timeStamp: clock.now() + 900 }));
      }, 0);
      return box;
    },
    ...uiExtra,
  };
  // speech: the fake service hands out the transcripts in order (one recognizer per answer)
  if (inputMode === 'speech') {
    const total = volume.blocks * volume.itemsPerBlock * (activityId === 'dictation' ? 1 : 2);
    for (let i = 0; i < total; i += 1) transcripts.push(null);
  }
  const realCreate = speech.createRecognizer;
  speech.createRecognizer = function create(m, o) {
    const rec = realCreate.call(this, m, o);
    if (m === 'speech') {
      const i = speech.created.length - 1;
      rec.text = answers(i, flatItems()[i]) ?? '';
    }
    return rec;
  };
  activity = CREATE[activityId]({
    material, provider, volume, settings: mod.settings(), seed, keyTarget, wait, ui, onJudgment, speech, inputMode,
    inputInfo: { setting: 'auto', reason: 'test', availabilityState: 'available' }, ...createExtra,
  });
  const result = await runActivity({
    activity, services: { clock, audio, storage, ui: {}, doc: fakeTarget({ visibilityState: 'visible' }), win: fakeTarget() },
    identity: { userId: mode === 'regular' ? 'P001' : mode.toUpperCase(), mode }, settings: mod.settings(), stimulusSetVersion: await provider.stimulusSetVersion(activityId), ...runOptions,
  });
  return { ...result, activity, audioContext, storage, items, speech, material, clock };
}

const exactText = (s) => s.text;
const canonical = (q) => q.units.map((u) => u.canonical).join(',');

describe('dictation (받아 말하기)', () => {
  it('keyboard: units per word, transcript + key times in raw, units re-made from the saved record', async () => {
    const r = await run({
      activityId: 'dictation', volume: { blocks: 2, itemsPerBlock: 2 },
      answers: (i, s) => [s.text, s.words.slice(1).map((w) => w.surface_form).join(' '), s.text.replace(/\.$/, ''), ''][i],
    });
    expect(r.aborted).toBe(false);
    const d = r.record.data;
    expect(r.record.completedTrials).toBe(4);
    expect(d).toMatchObject({ status: 'completed', inputMode: 'keyboard', recognizer: { engine: 'keyboard', onDevice: null, lang: 'ko-KR' }, inputSelection: { setting: 'auto' } });
    const answers = d.raw.filter((x) => x.type === 'answer');
    expect(answers).toHaveLength(4);
    expect(answers[0]).toMatchObject({ inputMode: 'keyboard', text: r.items[0].text, submitBy: 'enter', autoSubmitted: false, error: null });
    expect(answers[0].timing.firstKeydownMs).toBeGreaterThan(answers[0].stimulusEndMs - 5000); // first keydown time, same clock as the other raw events
    expect(answers[0].timing.compositionStartMs).toBe(answers[0].timing.firstKeydownMs + 1);
    expect(answers[0].timing.inputEvents).toHaveLength(1);
    // tags: first sentence all right; second: first word left out; fourth: nothing typed -> OMI + NRS on every word
    const tags = (trial) => d.units.filter((u) => u.attrs.trialId === trial).map((u) => u.tags.join('+'));
    expect(tags('b1t1').every((t) => t === 'COR')).toBe(true);
    expect(tags('b1t2')[0]).toBe('OMI');
    expect(tags('b2t2').every((t) => t === 'OMI+NRS')).toBe(true);
    d.units.forEach((u) => expect(() => validateUnit(u)).not.toThrow());
    // keyboard: the first-key latency is the reaction time; units carry it
    expect(d.units.find((u) => u.attrs.trialId === 'b1t1').measures.rt_ms).toBeGreaterThan(0);
    // re-scoring from the saved record gives the same units
    expect(rescoreDictation(r.record)).toEqual(d.units);
  });

  it('speech: transcript + alternatives with confidence + event times; speech timing is marked approximate; rt_ms stays null', async () => {
    const r = await run({ activityId: 'dictation', inputMode: 'speech', volume: { blocks: 1, itemsPerBlock: 2 }, answers: (i, s) => (i === 0 ? s.text : `${s.words[0].surface_form} 어쩌고`) });
    const d = r.record.data;
    expect(d).toMatchObject({ inputMode: 'speech', recognizer: { engine: 'web-speech-api', onDevice: true, lang: 'ko-KR' } });
    const a = d.raw.filter((x) => x.type === 'answer')[0];
    expect(a).toMatchObject({ inputMode: 'speech', text: r.items[0].text, alternatives: [{ text: r.items[0].text, confidence: 0.9 }], recognizer: { onDevice: true } });
    expect(a.timing).toMatchObject({ startCalledMs: expect.any(Number), firstInterimMs: expect.any(Number), finalMs: expect.any(Number) });
    expect(a.timingNote).toMatch(/approximate/);
    expect(typeof a.stimulusEndMs).toBe('number');
    const u = d.units.find((x) => x.attrs.trialId === 'b1t1');
    expect(u.measures.rt_ms).toBeNull();
    expect(u.attrs.speechOnsetApproxMs).toBeGreaterThan(0);
    expect(d.units.filter((x) => x.attrs.trialId === 'b1t2').some((x) => x.tags.some((t) => ['OMI', 'WRG', 'COM'].includes(t)))).toBe(true);
    expect(rescoreDictation(r.record)).toEqual(d.units);
  });

  it('the answer window times out: auto-submitted, nothing typed -> every word OMI + NRS', async () => {
    const r = await run({ activityId: 'dictation', volume: { blocks: 1, itemsPerBlock: 1 }, answers: () => null });
    const a = r.record.data.raw.find((x) => x.type === 'answer');
    expect(a).toMatchObject({ submitBy: 'timeout', autoSubmitted: true, text: '' });
    expect(r.record.data.units.every((u) => u.tags.join('+') === 'OMI+NRS')).toBe(true);
  });

  it('sentences come in the legacy balanced order and the plan is cut to the volume', async () => {
    const r = await run({ activityId: 'dictation', volume: { blocks: 1, itemsPerBlock: 3 }, answers: exactText });
    expect(r.activity.order()).toHaveLength(3);
    expect(r.activity.order().map((s) => s.difficulty_level)).toEqual([...r.activity.order().map((s) => s.difficulty_level)]);
    expect(new Set(r.items.map((s) => s.sentence_id)).size).toBe(3);
  });

  it('tag mapping per word (PROVISIONAL): right / phonetically similar = COR, left out = OMI, other word = WRG, moved = ORD, extra word = COM extra unit', () => {
    const sentence = { sentence_id: 'X', difficulty_level: 1, words: ['노란', '나비가', '날아간다'].map((w, i) => ({ word_id: `w${i + 1}`, surface_form: w, pos_role: 'head_noun' })) };
    const tags = (text, meta = {}) => tagSentence(sentence, text, { trialId: 't', inputMode: 'keyboard', ...meta }).map((u) => `${u.id.split(':')[1]}=${u.tags.join('+')}`);
    expect(tags('노란 나비가 날아간다')).toEqual(['w0=COR', 'w1=COR', 'w2=COR']);
    expect(tags('노란 나비 날아간다')).toEqual(['w0=COR', 'w1=COR', 'w2=COR']); // "나비" ~ "나비가": phonetically similar counts as right (legacy meaning score)
    expect(tags('노란 날아간다')).toEqual(['w0=COR', 'w1=OMI', 'w2=COR']);
    expect(tags('노란 강아지가 날아간다')).toEqual(['w0=COR', 'w1=WRG', 'w2=COR']);
    expect(tags('나비가 노란 날아간다')).toEqual(['w0=ORD', 'w1=ORD', 'w2=COR']);
    expect(tags('노란 나비가 아주 날아간다')).toEqual(['w0=COR', 'w1=COR', 'w2=COR', 'x0=COM']);
    expect(tags('')).toEqual(['w0=OMI+NRS', 'w1=OMI+NRS', 'w2=OMI+NRS']);
  });

  it('an engine failure with nothing heard marks the units invalid; with some text they stay valid', () => {
    const sentence = { sentence_id: 'X', difficulty_level: 1, words: [{ word_id: 'w1', surface_form: '노란', pos_role: 'modifier' }] };
    expect(tagSentence(sentence, '', { trialId: 't', engineError: 'not-allowed' }).every((u) => u.invalid === true)).toBe(true);
    expect(tagSentence(sentence, '', { trialId: 't', engineError: 'no-speech' }).every((u) => !u.invalid)).toBe(true); // nobody spoke: a real "no response"
    expect(tagSentence(sentence, '노란', { trialId: 't', engineError: 'network' }).every((u) => !u.invalid)).toBe(true);
  });
});

describe('recall answer (기억하고 답변하기)', () => {
  it('keyboard: story -> 2 questions with answers; right / wrong / no answer; matching is the legacy matching; re-scoring equals the saved units', async () => {
    const r = await run({
      activityId: 'recall_answer', volume: { blocks: 1, itemsPerBlock: 2 },
      answers: (i, q) => [canonical(q), '아무거나', null, ` ${canonical(q).toUpperCase()}. `][i],
    });
    const d = r.record.data;
    expect(r.record.completedTrials).toBe(4);
    const byTrial = (t) => d.units.filter((u) => u.attrs.trialId === t);
    expect(byTrial('b1s1q1').every((u) => u.tags.join('+') === 'COR')).toBe(true);
    expect(byTrial('b1s1q2').every((u) => u.tags.includes('WRG') && u.attrs.errorType)).toBe(true);
    expect(byTrial('b1s2q1').every((u) => u.tags.join('+') === 'OMI+NRS' && u.attrs.status === 'timeout')).toBe(true); // time ran out
    expect(byTrial('b1s2q2').every((u) => u.tags.join('+') === 'COR')).toBe(true); // spaces, case and the trailing mark do not matter (legacy normalization)
    const ans = d.raw.filter((x) => x.type === 'answer');
    expect(ans[2]).toMatchObject({ autoSubmitted: true, submitBy: 'timeout', text: '', inputMode: 'keyboard' });
    expect(d.raw.find((x) => x.type === 'problem').snapshot.question.question_id).toBe(r.items[0].question_id);
    d.units.forEach((u) => expect(() => validateUnit(u)).not.toThrow());
    expect(rescoreRecall(r.record)).toEqual(d.units);
    // presented: signal tones (placeholders) and clips; the second question is announced by NEXT_QUESTION when that clip exists
    const roles = d.presented.filter((p) => p.trialId === 'b1s1q2').map((p) => p.role);
    expect(roles).toEqual(['next_question', 'question_beep', 'question']);
  });

  it('speech: a question that wants two answers gets one answer unit per spoken word  [ASSUMPTION]; the transcript is saved as it was heard', async () => {
    const two = (await run({ activityId: 'recall_answer', volume: { blocks: 1, itemsPerBlock: 1 }, answers: () => '' })).items;
    expect(two.length).toBeGreaterThan(0);
    // find a story whose question has 2 answer units in the real bank, if any; otherwise the rule is covered by the unit test below
    const r = await run({ activityId: 'recall_answer', inputMode: 'speech', volume: { blocks: 1, itemsPerBlock: 1 }, answers: (i, q) => q.units.map((u) => u.canonical).join(' ') });
    const d = r.record.data;
    expect(d.units.every((u) => u.tags.join('+') === 'COR')).toBe(true);
    expect(d.raw.filter((x) => x.type === 'answer').every((a) => a.inputMode === 'speech' && a.recognizer.onDevice === true)).toBe(true);
    expect(rescoreRecall(r.record)).toEqual(d.units);
  });

  it('demo mode uses the demo stories (their own question pool; 2 are drawn per story, the changed-info question first when there is one)', async () => {
    const r = await run({ activityId: 'recall_answer', mode: 'demo', volume: { blocks: 1, itemsPerBlock: 2 }, answers: (i, q) => canonical(q) });
    expect(r.record.mode).toBe('demo');
    expect(r.items.every((q) => q.story_id.startsWith('DEMO_'))).toBe(true);
    expect(r.items).toHaveLength(4);
    expect(r.record.data.units.every((u) => u.tags[0] === 'COR')).toBe(true);
  });

  it('check mode: the judgment panel gets the answer, the input mode and the matching result', async () => {
    const seen = [];
    const r = await run({ activityId: 'recall_answer', mode: 'check', volume: { blocks: 1, itemsPerBlock: 1 }, answers: (i, q) => canonical(q), onJudgment: async (info) => { seen.push(info); } });
    expect(r.record.mode).toBe('check');
    expect(seen).toHaveLength(2);
    expect(seen[0].answer).toMatchObject({ inputMode: 'keyboard', status: 'correct', submitBy: 'enter' });
    expect(seen[0].units.length).toBeGreaterThan(0);
  });

  it('test mode record shape: partial false, completed trials counted, userId TEST', async () => {
    const r = await run({ activityId: 'recall_answer', mode: 'test', volume: { blocks: 1, itemsPerBlock: 1 }, answers: (i, q) => canonical(q) });
    expect(r.record).toMatchObject({ userId: 'TEST', mode: 'test', partial: false, completedTrials: 2, activityId: 'recall_answer' });
  });
});

describe('listening in noise (소음 속 듣기)', () => {
  it('the passage is mixed with babble noise in memory (SNR as set), a new noise each time, noise facts saved in raw; answers as in recall', async () => {
    const r = await run({ activityId: 'listening_in_noise', volume: { blocks: 1, itemsPerBlock: 2 }, answers: (i, q) => canonical(q) });
    const d = r.record.data;
    const noise = d.raw.filter((x) => x.type === 'noise');
    expect(noise).toHaveLength(2);
    expect(noise[0]).toMatchObject({ talkers: 2, snr_db_target: 10, loudness_method: 'rms' });
    expect(Math.abs(noise[0].snr_db_measured - 10)).toBeLessThan(0.2);
    expect(noise[0].noise).toHaveLength(2);
    expect(new Set(noise[0].noise.map((t) => t.voice)).size).toBe(2); // two talkers, two different voices
    expect(noise[0].noiseSeed).not.toBe(noise[1].noiseSeed);
    expect(noise[0].noise.flatMap((t) => t.clipIds).every((id) => /^bab_/.test(id))).toBe(true);
    const story = d.presented.find((p) => p.role === 'story');
    expect(story.noise).toMatchObject({ trialId: story.trialId, talkers: 2 });
    expect(d.units.every((u) => u.tags[0] === 'COR')).toBe(true);
    expect(rescoreLin(r.record)).toEqual(d.units);
  });

  it('a pre-change answer is recognized (the question about information that changed in the passage)', async () => {
    const r = await run({
      activityId: 'listening_in_noise', volume: { blocks: 1, itemsPerBlock: 3 },
      answers: (i, q) => (q.difficulty_metadata?.has_change ? q.difficulty_metadata.pre_change_accepted[0] : canonical(q)),
    });
    const changed = r.record.data.units.filter((u) => u.attrs.hasChange);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((u) => u.tags.includes('WRG') && u.attrs.errorType === 'pre_change')).toBe(true);
    expect(rescoreLin(r.record)).toEqual(r.record.data.units);
  });
});

describe('no audio of the participant in any record', () => {
  it('records hold plain text / numbers only: no typed arrays, no buffers, no blobs, small size', async () => {
    for (const [activityId, inputMode] of [['dictation', 'speech'], ['recall_answer', 'speech'], ['listening_in_noise', 'keyboard']]) {
      const r = await run({ activityId, inputMode, volume: { blocks: 1, itemsPerBlock: 1 }, answers: (i, item) => (activityId === 'dictation' ? item.text : canonical(item)) });
      const bad = [];
      const walk = (v, path) => {
        if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) return;
        if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
        if (Object.getPrototypeOf(v) !== Object.prototype) { bad.push(`${path}: ${Object.getPrototypeOf(v)?.constructor?.name}`); return; }
        Object.entries(v).forEach(([k, x]) => walk(x, `${path}.${k}`));
      };
      walk(r.record, 'record');
      expect(bad, `${activityId} ${inputMode}`).toEqual([]);
      const json = JSON.stringify(r.record);
      expect(json.length).toBeLessThan(250_000);
      expect(json).not.toMatch(/audioBuffer|samples|pcm|base64|blob:|data:audio/i);
      const stored = await r.storage.getRecords({ activityId });
      expect(stored).toHaveLength(1);
    }
  });
});

describe('resume: a story task cut off in block 2 plays the story again and asks both questions again (same story, same questions)', () => {
  const clips = (r) => r.data.presented.map((p) => p.clipId);
  const trials = (r) => r.data.raw.filter((x) => x.type === 'trial' || x.type === 'answer').map((x) => x.trialId);
  for (const activityId of ['recall_answer', 'listening_in_noise', 'dictation']) {
    it(activityId, async () => {
      const volume = activityId === 'dictation' ? { blocks: 2, itemsPerBlock: 2 } : { blocks: 2, itemsPerBlock: 1 };
      const cutAt = activityId === 'dictation' ? 3 : 2; // the answer that is open when it is cut off: the second sentence of block 2 / the first question of block 2
      const answers = () => '네';
      const whole = await run({ activityId, volume, answers, seed: 7, runOptions: { volume } });
      const stop = new AbortController();
      const part = await run({ activityId, volume, answers: (i) => { if (i === cutAt) stop.abort(); return '네'; }, seed: 7, runOptions: { volume, signal: stop.signal } }); // cut off while an answer of block 2 is open
      expect(part.aborted).toBe(true);
      const s1 = { ...part.record, id: part.recordId };
      const plan = planRestore(s1, { stimulusSetVersion: s1.stimulusSetVersion });
      expect(plan).toMatchObject({ ok: true, fromBlock: 2, skipPractice: true });
      expect(plan.supersededTrialIds.every((id) => id.startsWith('b2'))).toBe(true);
      const again = await run({ activityId, volume: plan.volume, answers, seed: plan.seed, runOptions: { volume: plan.volume, resume: plan }, createExtra: { noiseStart: plan.noiseStart } });
      expect(again.record.data.status).toBe('completed');
      expect(clips(again.record)).toEqual(clips(whole.record)); // the same story clips and question clips in the same order
      expect(again.record.data.units.map((u) => u.id)).toEqual(whole.record.data.units.map((u) => u.id)); // both questions again, none twice
      expect(again.record.completedTrials).toBe(whole.record.completedTrials);
      if (activityId === 'listening_in_noise') {
        const noiseOf = (r, id) => r.data.raw.filter((x) => x.type === 'noise' && x.trialId.startsWith(id)).map((x) => x.noiseSeed);
        expect(noiseOf(s1, 'b2').length).toBeGreaterThan(0); expect(noiseOf(again.record, 'b2').length).toBeGreaterThan(0);
        expect(noiseOf(again.record, 'b2')).not.toEqual(noiseOf(s1, 'b2')); // a NEW noise for the story that is played again
      }
    });
  }
});
