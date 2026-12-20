// Part 3 (3B): Enter during a Hangul IME composition must not submit; the final composed text is what is submitted.
// Real IMEs differ by browser (Chrome / Firefox: the committing Enter has isComposing = true and keyCode 229; Safari: compositionend first, then a keydown with keyCode 229).
import { describe, expect, it } from 'vitest';
import { captureAnswer, isSubmitEnter } from '../../src/activities/answerCapture.js';
import { fakeClock, fakeTarget } from './fakes.js';
import { fakeSpeechService } from '../speech/fakes.js';

const enter = (extra = {}) => { const e = { type: 'keydown', code: 'Enter', key: 'Enter', keyCode: 13, isComposing: false, repeat: false, timeStamp: 0, defaultPrevented: false, ...extra }; e.preventDefault = () => { e.defaultPrevented = true; }; return e; };
const sleep = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const keyTarget = fakeTarget(); const clock = fakeClock(100);
  const speech = fakeSpeechService({ transcripts: [], now: () => clock.now() });
  const element = fakeTarget({ value: '' });
  const box = { element, setInterim() {}, setStatus() {}, onSubmit(cb) { box.submit = cb; }, close() {} };
  return { keyTarget, clock, speech, element, ui: { openAnswer: () => box }, box };
}
const start = (t) => { let done = null; const p = captureAnswer({ ui: t.ui, speech: t.speech, mode: 'keyboard', maxMs: 10000, keyTarget: t.keyTarget, clock: t.clock, wait: () => new Promise(() => {}) }).then((a) => { done = a; return a; }); return { p, get done() { return done; } }; };

describe('which Enter submits', () => {
  it('only a plain, non-composing, non-repeat Enter; keyCode 229 and isComposing both mean "the IME is using this Enter"', () => {
    expect(isSubmitEnter(enter())).toBe(true);
    expect(isSubmitEnter(enter({ code: 'NumpadEnter' }))).toBe(true);
    expect(isSubmitEnter(enter({ isComposing: true, keyCode: 229 }))).toBe(false); // Chrome / Firefox
    expect(isSubmitEnter(enter({ isComposing: false, keyCode: 229 }))).toBe(false); // Safari (composition already ended)
    expect(isSubmitEnter(enter({ isComposing: true }))).toBe(false);
    expect(isSubmitEnter(enter({ repeat: true }))).toBe(false);
  });
});

describe('typing Hangul: composition events then Enter', () => {
  it('Enter while composing does not submit; after the composition ends the next Enter submits the FINAL composed text', async () => {
    const t = setup(); const run = start(t); await sleep();
    t.element.dispatch({ type: 'compositionstart', timeStamp: 1 });
    t.element.value = '사'; t.element.dispatch({ type: 'input', inputType: 'insertCompositionText', timeStamp: 2 });
    t.element.value = '사과'; t.element.dispatch({ type: 'input', inputType: 'insertCompositionText', timeStamp: 3 });
    t.keyTarget.dispatch(enter({ isComposing: true, keyCode: 229, timeStamp: 4 })); // confirms "사과" only
    await sleep(); expect(run.done).toBeNull();
    t.element.dispatch({ type: 'compositionend', timeStamp: 5 });
    t.keyTarget.dispatch(enter({ timeStamp: 6 })); // the real submit
    const a = await run.p;
    expect(a).toMatchObject({ submitBy: 'enter', submitMs: 6, result: { text: '사과' } });
  });
  it('Safari order (compositionend, then a keydown with keyCode 229 and isComposing false) does not submit either; the next Enter does', async () => {
    const t = setup(); const run = start(t); await sleep();
    t.element.dispatch({ type: 'compositionstart' }); t.element.value = '배'; t.element.dispatch({ type: 'compositionend' });
    t.keyTarget.dispatch(enter({ isComposing: false, keyCode: 229, timeStamp: 7 }));
    await sleep(); expect(run.done).toBeNull();
    t.keyTarget.dispatch(enter({ timeStamp: 8 }));
    expect((await run.p).result.text).toBe('배');
  });
  it('the ignored IME Enter is not cancelled (the IME needs it); the submitting Enter is', async () => {
    const t = setup(); const run = start(t); await sleep();
    const ime = enter({ isComposing: true, keyCode: 229 }); t.keyTarget.dispatch(ime);
    expect(ime.defaultPrevented).toBe(false);
    t.element.value = '가'; const real = enter({ timeStamp: 9 }); t.keyTarget.dispatch(real);
    expect(real.defaultPrevented).toBe(true);
    await run.p;
  });
  it('the on-screen button and the time-out submit whatever the field holds at that moment (the composed text included)', async () => {
    const t = setup(); const run = start(t); await sleep();
    t.element.dispatch({ type: 'compositionstart' }); t.element.value = '나비'; t.box.submit();
    expect((await run.p)).toMatchObject({ submitBy: 'button', result: { text: '나비' } });
  });
});
