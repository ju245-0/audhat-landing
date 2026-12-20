// Speech -> keyboard fallback hardening: permission denied, unsupported, on-device missing, repeated errors. Fake recognizers only; no browser.
import { describe, expect, it } from 'vitest';
import { captureAnswer } from '../../src/activities/answerCapture.js';
import { IMMEDIATE_ERRORS, createInputSession, reasonOfSelection, switchEvent } from '../../src/activities/inputSession.js';
import { OnDeviceUnavailableError, chooseInput } from '../../src/speech/index.js';
import fallbackConfig from '../../src/config/inputFallback.json';
import { fakeClock, fakeTarget, keyEvent } from './fakes.js';
import { fakeSpeechService } from '../speech/fakes.js';

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});
const NOTICE = fallbackConfig.notices;

function setup({ mode = 'speech', inputInfo = { setting: 'auto', reason: 'auto_on_device_available' }, config } = {}) {
  const keyTarget = fakeTarget(); const clock = fakeClock(100);
  const speech = fakeSpeechService({ transcripts: [], now: () => clock.now() });
  const element = fakeTarget({ value: '' });
  const opened = [];
  const box = { element, setInterim() {}, setStatus(t) { box.status = t; }, onSubmit(cb) { box.submit = cb; }, close() {} };
  const ui = { openAnswer: (o) => { opened.push(o); return box; } };
  const input = createInputSession({ mode, inputInfo, ...(config ? { config } : {}) });
  const switches = [];
  const ask = () => captureAnswer({ ui, speech, mode: input.mode, maxMs: 10000, keyTarget, clock, wait: never, input, onSwitch: (sw) => switches.push(switchEvent({ ...sw, trialId: 't1' })) });
  const speechRecs = () => speech.created.filter((r) => r.kind === 'speech');
  const typeAndEnter = (text) => { element.value = text; keyTarget.dispatch(keyEvent('Enter', { timeStamp: 900 })); };
  return { keyTarget, clock, speech, element, opened, input, switches, ask, speechRecs, typeAndEnter };
}

describe('permission denied', () => {
  it('not-allowed during the answer: the SAME call carries on in the keyboard, the notice shows once, the switch is recorded once, one answer comes back', async () => {
    const t = setup();
    const p = t.ask(); await sleep();
    expect(t.opened.map((o) => o.mode)).toEqual(['speech']);
    t.speechRecs()[0].handlers.onError({ code: 'not-allowed' });
    await sleep();
    expect(t.speechRecs()[0].aborted).toBe(true);
    expect(t.opened.map((o) => o.mode)).toEqual(['speech', 'keyboard']);
    expect(t.opened[0].notice).toBeNull(); expect(t.opened[1].notice).toBe('마이크를 사용할 수 없어 키보드로 입력합니다.');
    t.typeAndEnter('사과');
    const a = await p;
    expect(a).toMatchObject({ mode: 'keyboard', switched: { reason: 'permission_denied' }, submitBy: 'enter', result: { inputMode: 'keyboard', text: '사과' } });
    expect(t.switches).toHaveLength(1);
    expect(t.switches[0]).toMatchObject({ type: 'inputMethod', mode: 'keyboard', reason: 'permission_denied', fallback: true, trialId: 't1' });
    expect(t.input.mode).toBe('keyboard');
    // the next trial: keyboard from the start, no second notice, no second event, no speech recognizer
    const p2 = t.ask(); await sleep();
    expect(t.opened.at(-1)).toMatchObject({ mode: 'keyboard', notice: null });
    t.typeAndEnter('배'); const b = await p2;
    expect(b).toMatchObject({ mode: 'keyboard', switched: null, result: { text: '배' } });
    expect(t.switches).toHaveLength(1); expect(t.speechRecs()).toHaveLength(1);
  });
  it('service-not-allowed is the same; language-not-supported is "on-device not available"', async () => {
    expect(IMMEDIATE_ERRORS['service-not-allowed']).toBe('permission_denied');
    const t = setup(); const p = t.ask(); await sleep();
    t.speechRecs()[0].handlers.onError({ code: 'language-not-supported' }); await sleep(); t.typeAndEnter('x');
    expect((await p).switched.reason).toBe('on_device_unavailable');
  });
  it('words already heard are kept: a late error does not throw the answer away', async () => {
    const t = setup(); const p = t.ask(); await sleep();
    const rec = t.speechRecs()[0]; rec.text = '노란 나비'; rec.handlers.onInterim('노란 나비'); rec.handlers.onError({ code: 'not-allowed' });
    await sleep(); expect(t.input.mode).toBe('speech'); expect(t.opened).toHaveLength(1);
    t.keyTarget.dispatch(keyEvent('Enter', { timeStamp: 500 }));
    expect(await p).toMatchObject({ mode: 'speech', switched: null, result: { text: '노란 나비' } });
  });
});

describe('unsupported / on-device Korean recognition missing', () => {
  it('a recognizer that cannot be created or started switches within the same call (reason unsupported), without any other recognizer', async () => {
    const t = setup();
    const made = [];
    t.speech.createRecognizer = (mode, o) => { made.push(mode); if (mode === 'speech') throw new OnDeviceUnavailableError('unsupported'); return fakeSpeechService({ now: () => 0 }).createRecognizer(mode, o); };
    const p = t.ask(); await sleep(); t.typeAndEnter('귤');
    const a = await p;
    expect(a).toMatchObject({ mode: 'keyboard', switched: { reason: 'unsupported' } });
    expect(made).toEqual(['speech', 'keyboard']); // exactly one attempt in speech, then the keyboard; nothing remote
    expect(t.opened[1].notice).toBe(NOTICE.unsupported);
  });
  it('the session starts in the keyboard (availability said no): notice once on the first answer only, no speech recognizer is ever created', async () => {
    const t = setup({ mode: 'keyboard', inputInfo: { setting: 'auto', reason: 'on_device_unavailable' } });
    expect(t.input.initialReason).toBe('on_device_unavailable');
    const p = t.ask(); await sleep(); t.typeAndEnter('a'); await p;
    const p2 = t.ask(); await sleep(); t.typeAndEnter('b'); await p2;
    expect(t.opened.map((o) => o.notice)).toEqual([NOTICE.on_device_unavailable, null]);
    expect(t.speech.created.every((r) => r.kind === 'keyboard')).toBe(true);
    expect(t.switches).toHaveLength(0); // the start-of-session choice is recorded by the activity itself (reason normalized by initialReason)
  });
  it('the keyboard as a plain setting gets no notice', async () => {
    const t = setup({ mode: 'keyboard', inputInfo: { setting: 'keyboard', reason: 'setting_keyboard' } });
    const p = t.ask(); await sleep(); t.typeAndEnter('a'); await p;
    expect(t.opened[0].notice).toBeNull(); expect(t.input.initialReason).toBeNull();
  });
  it('chooseInput: availability no -> keyboard (any unusable state); microphone permission denied -> keyboard; nothing ever picks a remote service', () => {
    for (const state of ['unsupported', 'unverifiable', 'unavailable', 'downloadable', 'downloading']) expect(chooseInput({ setting: 'auto', availability: { state, usable: false } }).mode).toBe('keyboard');
    expect(chooseInput({ setting: 'auto', availability: { state: 'available', usable: true }, permission: 'denied' })).toEqual({ mode: 'keyboard', reason: 'permission_denied' });
    expect(chooseInput({ setting: 'auto', availability: { state: 'available', usable: true }, permission: 'prompt' }).mode).toBe('speech');
    expect(chooseInput({ setting: 'auto', availability: { state: 'available', usable: true }, permission: 'unknown' }).mode).toBe('speech');
    expect(reasonOfSelection('permission_denied')).toBe('permission_denied');
    expect(reasonOfSelection('on_device_unsupported')).toBe('unsupported');
    expect(reasonOfSelection('on_device_unverifiable')).toBe('on_device_unavailable');
    expect(reasonOfSelection('setting_keyboard')).toBeNull(); expect(reasonOfSelection('auto_on_device_available')).toBeNull();
  });
});

describe('repeated recognition errors', () => {
  it('the limit comes from the config (default 2); errors in a row switch to the keyboard, with a bounded number of retries', async () => {
    expect(fallbackConfig.consecutiveErrorLimit).toBe(2);
    const t = setup();
    const p = t.ask(); await sleep();
    t.speechRecs()[0].handlers.onError({ code: 'no-speech' }); await sleep();
    expect(t.input.mode).toBe('speech'); expect(t.speechRecs()).toHaveLength(2); expect(t.speechRecs()[0].aborted).toBe(true); // one retry
    t.speechRecs()[1].handlers.onError({ code: 'audio-capture' }); await sleep();
    expect(t.input.mode).toBe('keyboard'); expect(t.opened.at(-1)).toMatchObject({ mode: 'keyboard', notice: NOTICE.repeated_errors });
    t.typeAndEnter('감'); const a = await p;
    expect(a.switched.reason).toBe('repeated_errors'); expect(t.speechRecs()).toHaveLength(2); // never a third attempt
    // late events of replaced recognizers are ignored
    t.speechRecs()[0].handlers.onError({ code: 'network' }); t.speechRecs()[1].handlers.onError({ code: 'network' });
    expect(t.switches).toHaveLength(1);
  });
  it('a hundred errors cannot loop: at most the limit many recognizers', async () => {
    const t = setup(); const p = t.ask(); await sleep();
    for (let i = 0; i < 100; i += 1) t.speechRecs().at(-1).handlers.onError({ code: 'aborted' });
    await sleep(); expect(t.speechRecs().length).toBeLessThanOrEqual(2); expect(t.input.mode).toBe('keyboard');
    t.typeAndEnter('x'); await p;
  });
  it('words heard in between reset the count; a bigger limit in the config is honored', async () => {
    const t = setup({ config: { ...fallbackConfig, consecutiveErrorLimit: 3 } });
    expect(t.input.errorLimit).toBe(3);
    const p = t.ask(); await sleep();
    t.speechRecs()[0].handlers.onError({ code: 'no-speech' }); await sleep();
    expect(t.input.failures).toBe(1);
    t.speechRecs()[1].handlers.onInterim('아'); expect(t.input.failures).toBe(0);
    t.speechRecs()[1].text = '아'; t.keyTarget.dispatch(keyEvent('Enter', { timeStamp: 300 }));
    expect(await p).toMatchObject({ mode: 'speech', switched: null });
  });
  it('the count carries over to the next trial of the same session', async () => {
    const t = setup();
    const p = t.ask(); await sleep();
    t.speechRecs()[0].handlers.onError({ code: 'no-speech' }); await sleep(); // 1 error, retry
    t.keyTarget.dispatch(keyEvent('Enter', { timeStamp: 300 })); await p; // the trial ends with nothing heard
    const p2 = t.ask(); await sleep();
    t.speechRecs().at(-1).handlers.onError({ code: 'no-speech' }); await sleep(); // the 2nd in a row -> keyboard
    expect(t.input.mode).toBe('keyboard'); t.typeAndEnter('y'); expect((await p2).switched.reason).toBe('repeated_errors');
  });
});

describe('without an input session nothing changes (old behavior)', () => {
  it('a recognizer error only shows a status line; there is no switch', async () => {
    const keyTarget = fakeTarget(); const clock = fakeClock(100);
    const speech = fakeSpeechService({ transcripts: [], now: () => clock.now() });
    const box = { element: null, setInterim() {}, setStatus(t) { box.status = t; }, onSubmit() {}, close() {} };
    const p = captureAnswer({ ui: { openAnswer: () => box }, speech, mode: 'speech', maxMs: 10000, keyTarget, clock, wait: never });
    await sleep(); speech.created[0].handlers.onError({ code: 'not-allowed' });
    expect(box.status).toContain('not-allowed'); keyTarget.dispatch(keyEvent('Enter', { timeStamp: 5 }));
    expect(await p).toMatchObject({ mode: 'speech', switched: null });
  });
});
