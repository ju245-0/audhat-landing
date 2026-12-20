// src/speech/: availability check, language-pack install, the Web Speech recognizer (processLocally = true, ALWAYS), the keyboard recognizer,
// and the choice between them. Fakes refuse a foreign `this` like the browser does.
import { describe, expect, it } from 'vitest';
import {
  INPUT_METHODS, OnDeviceUnavailableError, chooseInput, checkOnDeviceAvailability, createKeyboardRecognizer, createSpeechInput, createWebSpeechRecognizer, installLanguagePack,
} from '../../src/speech/index.js';
import { fakeClock, fakeTarget, keyEvent } from '../activities/fakes.js';
import { fakeSpeechRecognition, fakeWindowWith } from './fakes.js';

describe('availability check (never starts listening)', () => {
  it('asks for Korean AND on-device only; maps the four browser answers', async () => {
    for (const state of ['available', 'downloadable', 'downloading', 'unavailable']) {
      const f = fakeSpeechRecognition({ availability: state });
      const a = await checkOnDeviceAvailability({ win: fakeWindowWith(f.Ctor), lang: 'ko-KR' });
      expect(a.state).toBe(state);
      expect(a.usable).toBe(state === 'available');
      expect(a.canInstall).toBe(state === 'downloadable' || state === 'downloading');
      expect(f.calls.available).toEqual([{ langs: ['ko-KR'], processLocally: true }]);
      expect(f.instances).toHaveLength(0); // nothing was created, so nothing could listen
      expect(a.message).toMatch(/[가-힣]/);
    }
  });
  it('no Web Speech API -> unsupported; no available() (cannot tell) -> unverifiable; both mean NOT usable', async () => {
    expect((await checkOnDeviceAvailability({ win: {} })).state).toBe('unsupported');
    const f = fakeSpeechRecognition({ hasAvailable: false });
    const a = await checkOnDeviceAvailability({ win: fakeWindowWith(f.Ctor) });
    expect(a).toMatchObject({ state: 'unverifiable', usable: false });
    expect(a.message).toContain('키보드');
  });
  it('an error inside available() is "unverifiable", not a crash', async () => {
    const f = fakeSpeechRecognition();
    f.Ctor.available = async () => { throw new Error('boom'); };
    expect((await checkOnDeviceAvailability({ win: fakeWindowWith(f.Ctor) })).usable).toBe(false);
  });
});

describe('language pack install', () => {
  it('installs for Korean on-device, reports progress, ends with the final state', async () => {
    const f = fakeSpeechRecognition({ availability: 'downloadable', installTo: 'available' });
    const seen = [];
    const final = await installLanguagePack({ win: fakeWindowWith(f.Ctor), onProgress: (state, text) => seen.push([state, text]), wait: async () => {}, pollMs: 1 });
    expect(f.calls.install).toEqual([{ langs: ['ko-KR'], processLocally: true }]);
    expect(final).toMatchObject({ state: 'available', usable: true });
    expect(seen[0][0]).toBe('downloading');
    expect(seen.at(-1)[0]).toBe('available');
    expect(seen.every(([, text]) => /[가-힣]/.test(text))).toBe(true);
  });
  it('a failed install reports the state the browser then has', async () => {
    const f = fakeSpeechRecognition({ availability: 'downloadable', installTo: 'unavailable' });
    const final = await installLanguagePack({ win: fakeWindowWith(f.Ctor), wait: async () => {}, pollMs: 1 });
    expect(final).toMatchObject({ state: 'unavailable', usable: false });
  });
});

describe('Web Speech recognizer', () => {
  const setup = (opts = {}) => {
    const f = fakeSpeechRecognition(opts);
    const clock = fakeClock(1000);
    const rec = createWebSpeechRecognizer({ win: fakeWindowWith(f.Ctor), lang: 'ko-KR', now: () => clock.now(), wait: async () => {} });
    return { f, clock, rec };
  };
  it('ALWAYS starts with processLocally = true, Korean, interim results on', () => {
    const { f, rec } = setup();
    rec.start({});
    const inst = f.instances[0];
    expect(inst.processLocally).toBe(true);
    expect(inst.lang).toBe('ko-KR');
    expect(inst.interimResults).toBe(true);
    expect(inst.started).toBe(true);
  });
  it('collects text, alternatives with confidence, and the times of the events (performance clock)', async () => {
    const { f, clock, rec } = setup();
    const interim = []; const finals = [];
    rec.start({ onInterim: (t) => interim.push(t), onFinal: (t) => finals.push(t) });
    clock.advance(300);
    f.instances[0].emit([{ isFinal: false, alternatives: [{ text: '노란 나', confidence: 0 }] }]);
    clock.advance(500);
    f.instances[0].emit([{ isFinal: true, alternatives: [{ text: '노란 나비가 날아간다', confidence: 0.91 }, { text: '노란 나비가 날아간다.', confidence: 0.4 }] }]);
    clock.advance(100);
    const r = await rec.finish();
    expect(interim).toEqual(['노란 나']);
    expect(finals).toEqual(['노란 나비가 날아간다']);
    expect(r).toMatchObject({ inputMode: 'speech', text: '노란 나비가 날아간다', recognizer: { engine: 'web-speech-api', onDevice: true, lang: 'ko-KR' } });
    expect(r.alternatives).toEqual([{ text: '노란 나비가 날아간다', confidence: 0.91 }, { text: '노란 나비가 날아간다.', confidence: 0.4 }]);
    expect(r.timing).toMatchObject({ startCalledMs: 1000, startedMs: 1000, firstInterimMs: 1300, finalMs: 1800 });
    expect(r.timingNote).toMatch(/approximate/);
    expect(f.instances[0].stopped).toBe(true);
  });
  it('an engine error is kept in the result and reported to the handler', async () => {
    const { f, rec } = setup();
    const errors = [];
    rec.start({ onError: (e) => errors.push(e.code) });
    f.instances[0].emitError('not-allowed');
    expect(errors).toEqual(['not-allowed']);
    expect((await rec.finish()).error.code).toBe('not-allowed');
  });
  it('abort throws the answer away', () => {
    const { f, rec } = setup();
    rec.start({});
    rec.abort();
    expect(f.instances[0].aborted).toBe(true);
  });
  it('no Web Speech API -> OnDeviceUnavailableError (never anything else)', () => {
    const rec = createWebSpeechRecognizer({ win: {} });
    expect(() => rec.start({})).toThrow(OnDeviceUnavailableError);
  });
});

describe('keyboard recognizer', () => {
  const setup = () => {
    const element = fakeTarget({ value: '' });
    const clock = fakeClock(10);
    const rec = createKeyboardRecognizer({ element, now: () => clock.now() });
    return { element, rec };
  };
  const ev = (type, extra) => ({ type, timeStamp: 0, ...extra });
  it('first key time = the first keydown, also while an IME composes; Enter / modifiers do not count; compositionstart and every input kept', async () => {
    const { element, rec } = setup();
    rec.start({});
    element.dispatch(ev('keydown', { code: 'ShiftLeft', key: 'Shift', timeStamp: 100 }));
    element.dispatch(ev('keydown', { code: 'KeyG', key: 'Process', isComposing: true, timeStamp: 250 }));
    element.dispatch(ev('compositionstart', { timeStamp: 251 }));
    element.value = '가';
    element.dispatch(ev('input', { inputType: 'insertCompositionText', timeStamp: 260 }));
    element.dispatch(ev('keydown', { code: 'KeyK', key: 'Process', timeStamp: 400 }));
    element.value = '가나';
    element.dispatch(ev('input', { inputType: 'insertCompositionText', timeStamp: 410 }));
    const r = await rec.finish();
    expect(r).toMatchObject({ inputMode: 'keyboard', text: '가나', recognizer: { engine: 'keyboard' } });
    expect(r.timing.firstKeydownMs).toBe(250);
    expect(r.timing.compositionStartMs).toBe(251);
    expect(r.timing.firstInputMs).toBe(260);
    expect(r.timing.inputEvents).toEqual([{ timeStamp: 260, inputType: 'insertCompositionText' }, { timeStamp: 410, inputType: 'insertCompositionText' }]);
  });
  it('after finish() the field is no longer listened to', async () => {
    const { element, rec } = setup();
    rec.start({});
    await rec.finish();
    expect(element.count('keydown')).toBe(0);
    expect(element.count('input')).toBe(0);
  });
  it('needs a text field', () => {
    expect(() => createKeyboardRecognizer({})).toThrow(TypeError);
  });
});

describe('choosing the input (cloud recognition is never an option)', () => {
  const avail = (state) => ({ state, usable: state === 'available' });
  it('auto: speech only when on-device is available, otherwise the keyboard', () => {
    expect(chooseInput({ setting: 'auto', availability: avail('available') }).mode).toBe('speech');
    for (const s of ['downloadable', 'downloading', 'unavailable', 'unverifiable', 'unsupported']) expect(chooseInput({ setting: 'auto', availability: avail(s) })).toMatchObject({ mode: 'keyboard', reason: `on_device_${s}` });
    expect(chooseInput({ setting: 'auto', availability: null }).mode).toBe('keyboard');
  });
  it('speech setting: still the keyboard when on-device is not available; keyboard setting: always the keyboard', () => {
    expect(chooseInput({ setting: 'speech', availability: avail('available') }).mode).toBe('speech');
    expect(chooseInput({ setting: 'speech', availability: avail('unavailable') }).mode).toBe('keyboard');
    expect(chooseInput({ setting: 'keyboard', availability: avail('available') }).mode).toBe('keyboard');
  });
  it('every method gives only speech or keyboard; unknown methods are refused', () => {
    for (const setting of INPUT_METHODS) for (const s of ['available', 'unavailable']) expect(['speech', 'keyboard']).toContain(chooseInput({ setting, availability: avail(s) }).mode);
    expect(() => chooseInput({ setting: 'cloud', availability: avail('available') })).toThrow(RangeError);
  });
  it('the default method (src/config/inputMethod.json) is auto', () => {
    expect(chooseInput({ availability: avail('available') }).reason).toBe('auto_on_device_available');
  });
});

describe('createSpeechInput (what the app gives the activities)', () => {
  it('availability is cached until refresh; info() and createRecognizer() for both modes; unknown mode refused', async () => {
    const f = fakeSpeechRecognition({ availability: 'available' });
    const input = createSpeechInput({ win: fakeWindowWith(f.Ctor), now: () => 5, wait: async () => {} });
    await input.availability(); await input.availability();
    expect(f.calls.available).toHaveLength(1);
    await input.availability({ refresh: true });
    expect(f.calls.available).toHaveLength(2);
    expect(input.info('speech')).toEqual({ engine: 'web-speech-api', onDevice: true, lang: 'ko-KR' });
    expect(input.info('keyboard')).toEqual({ engine: 'keyboard', onDevice: null, lang: 'ko-KR' });
    expect(input.createRecognizer('speech').kind).toBe('speech');
    expect(input.createRecognizer('keyboard', { element: fakeTarget({ value: '' }) }).kind).toBe('keyboard');
    expect(() => input.createRecognizer('cloud')).toThrow(RangeError);
    expect(() => input.info('cloud')).toThrow(RangeError);
  });
  it('a recognizer made by the service starts on-device (processLocally true)', () => {
    const f = fakeSpeechRecognition();
    const input = createSpeechInput({ win: fakeWindowWith(f.Ctor), wait: async () => {} });
    input.createRecognizer('speech').start({});
    expect(f.instances[0].processLocally).toBe(true);
  });
});

// keep the unused helper import honest
void keyEvent;
