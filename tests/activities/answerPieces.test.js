// Pieces of the text / speech activities: the answer capture (Enter / button / timeout / abort / IME), the speech-to-units rule, the babble
// noise mix, and the counselor view of an answer.
import { describe, expect, it } from 'vitest';
import { captureAnswer, isSubmitEnter, keyboardLatencyMs, latenciesOf, scoringText, speechOnsetApproxMs } from '../../src/activities/answerCapture.js';
import { mixPassage, rms } from '../../src/activities/qa/noiseMix.js';
import { PyRandom } from '../../src/stimuli/pyRandom.js';
import { answerView, trialDetails } from '../../src/counselor/data.js';
import babbleBank from '../../src/stimuli/legacy/listening_in_noise.bank.json';
import linSettings from '../../src/stimuli/legacy/listening_in_noise.settings.json';
import { fakeClock, fakeTarget, keyEvent } from './fakes.js';
import { fakeSpeechService } from '../speech/fakes.js';

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('Enter that submits', () => {
  it('Enter and NumpadEnter, but not while an IME composes (that Enter only confirms the composition), not auto-repeat', () => {
    expect(isSubmitEnter({ code: 'Enter' })).toBe(true);
    expect(isSubmitEnter({ code: 'NumpadEnter' })).toBe(true);
    expect(isSubmitEnter({ code: 'Enter', isComposing: true })).toBe(false);
    expect(isSubmitEnter({ code: 'Enter', keyCode: 229 })).toBe(false);
    expect(isSubmitEnter({ code: 'Enter', repeat: true })).toBe(false);
    expect(isSubmitEnter({ code: 'KeyA' })).toBe(false);
  });
});

describe('captureAnswer', () => {
  const setup = (mode = 'keyboard', transcripts = ['안녕']) => {
    const keyTarget = fakeTarget();
    const clock = fakeClock(100);
    const speech = fakeSpeechService({ transcripts, now: () => clock.now() });
    const element = fakeTarget({ value: '' });
    const box = { element, setInterim() {}, setStatus() {}, onSubmit(cb) { box.submit = cb; }, close() { box.closed = true; }, closed: false };
    const ui = { openAnswer: () => box };
    return { keyTarget, clock, speech, element, box, ui, mode };
  };
  it('Enter ends the answer and returns the result of the recognizer; the box is closed and the Enter listener removed', async () => {
    const t = setup();
    const never = () => new Promise(() => {});
    const p = captureAnswer({ ui: t.ui, speech: t.speech, mode: 'keyboard', maxMs: 10000, keyTarget: t.keyTarget, clock: t.clock, wait: never });
    await sleep();
    t.element.value = '사과';
    t.keyTarget.dispatch(keyEvent('Enter', { timeStamp: 555 }));
    const a = await p;
    expect(a).toMatchObject({ submitBy: 'enter', submitMs: 555, autoSubmitted: false, result: { inputMode: 'keyboard', text: '사과' } });
    expect(t.box.closed).toBe(true);
    expect(t.keyTarget.count('keydown')).toBe(0);
  });
  it('the screen button ends it too; the timeout auto-submits whatever is there', async () => {
    const t = setup();
    const never = () => new Promise(() => {});
    const p = captureAnswer({ ui: t.ui, speech: t.speech, mode: 'keyboard', maxMs: 10000, keyTarget: t.keyTarget, clock: t.clock, wait: never });
    await sleep(); t.element.value = '배'; t.box.submit();
    expect((await p)).toMatchObject({ submitBy: 'button', result: { text: '배' } });
    const t2 = setup();
    const a = await captureAnswer({ ui: t2.ui, speech: t2.speech, mode: 'keyboard', maxMs: 10000, keyTarget: t2.keyTarget, clock: t2.clock, wait: async (ms) => t2.clock.advance(ms) });
    expect(a).toMatchObject({ submitBy: 'timeout', autoSubmitted: true, submitMs: 10100 });
  });
  it('an abort throws the answer away: the recognizer is aborted, the box closed, the abort reason re-thrown', async () => {
    const t = setup('speech', ['x']);
    const ac = new AbortController();
    const wait = (ms, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    const p = captureAnswer({ ui: t.ui, speech: t.speech, mode: 'speech', maxMs: 10000, keyTarget: t.keyTarget, clock: t.clock, wait, signal: ac.signal });
    await sleep();
    ac.abort(new Error('interrupted'));
    await expect(p).rejects.toThrow('interrupted');
    expect(t.speech.created[0].aborted).toBe(true);
    expect(t.box.closed).toBe(true);
    expect(t.keyTarget.count('keydown')).toBe(0);
  });
  it('keyboard needs the text field of the answer box', async () => {
    const t = setup();
    await expect(captureAnswer({ ui: {}, speech: t.speech, mode: 'keyboard', maxMs: 1, keyTarget: t.keyTarget, clock: t.clock })).rejects.toThrow(TypeError);
  });
});

describe('speech to answer units  [ASSUMPTION]', () => {
  it('a speech transcript of exactly as many words as answer units becomes one unit per word; commas, other counts and the keyboard stay as they are', () => {
    expect(scoringText('사과 우유', 2, 'speech')).toBe('사과,우유');
    expect(scoringText('사과, 우유', 2, 'speech')).toBe('사과, 우유');
    expect(scoringText('빨간 사과 우유', 2, 'speech')).toBe('빨간 사과 우유');
    expect(scoringText('사과 우유', 1, 'speech')).toBe('사과 우유');
    expect(scoringText('사과 우유', 2, 'keyboard')).toBe('사과 우유');
  });
});

describe('latencies', () => {
  it('keyboard: first keydown minus the end of the stimulus (exact); speech: first interim minus the end (approximate); never mixed', () => {
    const kb = { inputMode: 'keyboard', timing: { firstKeydownMs: 3500 } };
    const sp = { inputMode: 'speech', timing: { firstInterimMs: 4200, firstResultMs: 4100 } };
    expect(keyboardLatencyMs(kb, 3000)).toBe(500);
    expect(keyboardLatencyMs(sp, 3000)).toBeNull();
    expect(speechOnsetApproxMs(sp, 3000)).toBe(1200);
    expect(speechOnsetApproxMs(kb, 3000)).toBeNull();
    expect(keyboardLatencyMs({ inputMode: 'keyboard', timing: { firstKeydownMs: null } }, 3000)).toBeNull();
    expect(latenciesOf({ inputMode: 'keyboard', timing: { firstKeydownMs: 3500 }, stimulusEndMs: 3000 })).toEqual({ rtMs: 500, speechOnsetApproxMs: null });
  });
});

describe('babble noise mix (port of legacy mixer.py)', () => {
  const SR = 8000;
  const tone = (n, seed) => Float32Array.from({ length: n }, (_, i) => 0.4 * Math.sin((i + seed) / (5 + (seed % 7))));
  const clips = ['ko-KR-SunHiNeural', 'ko-KR-HyunsuMultilingualNeural'].flatMap((voice, v) => Array.from({ length: 4 }, (_, k) => ({ clipId: `c${v}${k}`, voice, samples: tone(SR * 2 + k * 300, v * 10 + k) })));
  const passage = tone(SR * 5, 3);
  const mix = (seed, babble = linSettings.babble) => mixPassage(passage, clips, babble, new PyRandom(seed), SR, 'ko-KR-InJoonNeural');
  it('the noise sits snr dB under the passage, with lead-in and tail around it', () => {
    for (const snr of [0, 5, 10]) {
      const { samples, meta } = mix(1, { ...linSettings.babble, snrDb: snr });
      expect(Math.abs(meta.snr_db_measured - snr)).toBeLessThan(1e-6);
      expect(samples.length).toBe(Math.trunc(SR * 1.5) + passage.length + Math.trunc(SR * 0.8));
      expect(meta.lead_in_ms).toBe(1500);
    }
  });
  it('the same seed gives the same noise, another seed another noise; the mix never clips (peak limit keeps the SNR)', () => {
    const a = mix(11); const b = mix(11); const c = mix(12);
    expect(Array.from(a.samples.slice(5000, 5010))).toEqual(Array.from(b.samples.slice(5000, 5010)));
    expect(JSON.stringify(a.meta.noise)).toBe(JSON.stringify(b.meta.noise));
    expect(JSON.stringify(a.meta.noise)).not.toBe(JSON.stringify(c.meta.noise));
    for (const m of [a, c]) expect(Math.max(...m.samples.map(Math.abs))).toBeLessThanOrEqual(0.98 + 1e-6);
    const hot = mix(2, { ...linSettings.babble, snrDb: -20, peakLimit: 0.5 });
    expect(Math.max(...hot.samples.map(Math.abs))).toBeLessThanOrEqual(0.5 + 1e-6);
    expect(hot.meta.peak_gain).toBeLessThan(1);
    expect(Math.abs(hot.meta.snr_db_measured + 20)).toBeLessThan(1e-6);
  });
  it('talkers use different voices in turn; the passage voice is never a noise voice; bad settings are refused', () => {
    const m = mix(3);
    expect(m.meta.noise.map((t) => t.voice).sort()).toEqual(['ko-KR-HyunsuMultilingualNeural', 'ko-KR-SunHiNeural']);
    expect(() => mixPassage(passage, clips, { ...linSettings.babble, voices: ['ko-KR-InJoonNeural'] }, new PyRandom(1), SR, 'ko-KR-InJoonNeural')).toThrow(RangeError);
    expect(() => mixPassage(passage, clips, { ...linSettings.babble, talkers: 0 }, new PyRandom(1), SR)).toThrow(RangeError);
    expect(() => mixPassage(passage, clips.filter((c) => c.voice !== 'ko-KR-SunHiNeural'), linSettings.babble, new PyRandom(1), SR)).toThrow(/no babble clips/);
    expect(rms(new Float32Array(0))).toBe(0);
  });
  it('the babble sentences of the bank are the 24 legacy sentences (clips exist for both voices)', () => {
    expect(babbleBank.babble_sentences).toHaveLength(24);
  });
});

describe('counselor view of an answer (text only)', () => {
  const dictation = {
    activityId: 'dictation',
    data: {
      units: [], presented: [{ trialId: 'b1t1', role: 'sentence', index: 1, onsetPerfMs: 1000 }],
      raw: [
        { type: 'problem', trialId: 'b1t1', sentence: { sentence_id: 'S1', text: '노란 나비가 날아간다.', words: ['노란', '나비가', '날아간다'].map((w, i) => ({ word_id: `w${i + 1}`, surface_form: w, pos_role: 'head_noun' })) } },
        { type: 'answer', trialId: 'b1t1', inputMode: 'speech', recognizer: { engine: 'web-speech-api', onDevice: true, lang: 'ko-KR' }, text: '노란 날아간다', scoredText: '노란 날아간다', alternatives: [{ text: '노란 날아간다', confidence: 0.8 }, { text: '노란 날아 간다', confidence: 0.3 }], submitBy: 'enter', autoSubmitted: false, timingNote: 'approximate', error: null },
      ],
    },
  };
  it('shows the input mode, the transcript with other candidates, and the word-level matching of dictation', () => {
    const v = answerView(dictation, 'b1t1');
    expect(v).toMatchObject({ kind: 'dictation', inputModeKo: '음성(기기 안 인식)', engine: 'web-speech-api', onDevice: true, text: '노란 날아간다', original: '노란 나비가 날아간다.' });
    expect(v.errors).toEqual([{ type: 'omission', subType: null, original: '나비가', said: null }]);
    expect(v.wordMatchRate).toBeCloseTo(2 / 3, 10);
    expect(v.alternatives).toHaveLength(2);
    expect(trialDetails(dictation).find((t) => t.trialId === 'b1t1').answer.text).toBe('노란 날아간다');
    expect(answerView(dictation, 'nope')).toBeNull();
  });
  it('shows the question, the expected answer and the legacy matching of a story question', () => {
    const question = { question_id: 'Q', story_id: 'S', order_in_block: 1, question_type: 'basic', answer_category: 'object', question_text: '무엇인가요?', units: [{ unit_id: 'u1', canonical: '사과', accepted: ['사과'], pending_accepted: [] }], confusables: [], input_error_candidates: [], difficulty_metadata: {} };
    const rec = { activityId: 'recall_answer', data: { units: [], presented: [], raw: [
      { type: 'problem', trialId: 'b1s1q1', snapshot: { question, story: { story_id: 'S', text: 't', info_units: [{ forms: ['사과'] }], difficulty_metadata: {} } } },
      { type: 'answer', trialId: 'b1s1q1', inputMode: 'keyboard', recognizer: { engine: 'keyboard', onDevice: null }, text: '사자', scoredText: '사자', alternatives: [], submitBy: 'timeout', autoSubmitted: false, error: null },
    ] } };
    const v = answerView(rec, 'b1s1q1');
    expect(v).toMatchObject({ kind: 'qa', inputModeKo: '키보드', questionText: '무엇인가요?', expected: ['사과'], text: '사자' });
    expect(v.match.status).toBe('incorrect');
  });
});
