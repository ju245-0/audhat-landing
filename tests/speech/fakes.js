// Test doubles for src/speech/: a fake Web Speech API (SpeechRecognition constructor with the static available / install) and a fake
// "speech input service". Like a browser, every method refuses to run with a foreign `this` (TypeError "Illegal invocation").
import { strict } from '../activities/fakes.js';

/** A result list like the browser's: results[i] = [{transcript, confidence}, ...] with .isFinal */
export const resultList = (segments) => Object.assign(segments.map((seg) => Object.assign(seg.alternatives.map((a) => ({ transcript: a.text, confidence: a.confidence ?? 0 })), { isFinal: Boolean(seg.isFinal) })), {});

/**
 * @param {object} o  { availability: 'available'|'downloadable'|'downloading'|'unavailable', installTo, hasAvailable, hasInstall }
 * returns { Ctor, instances, calls } ; Ctor is what window.SpeechRecognition would be
 */
export function fakeSpeechRecognition({ availability = 'available', installTo = 'available', hasAvailable = true, hasInstall = true } = {}) {
  const instances = [];
  const calls = { available: [], install: [] };
  let state = availability;
  class FakeRecognition {
    constructor() {
      instances.push(this);
      this.started = false; this.stopped = false; this.aborted = false;
      this.start = strict(this, () => { this.started = true; this.onstart?.(); });
      this.stop = strict(this, () => { this.stopped = true; this.onend?.(); });
      this.abort = strict(this, () => { this.aborted = true; this.onend?.(); });
    }

    /** test helper: the engine reports results */
    emit(segments) { this.onresult?.({ results: resultList(segments) }); }

    emitError(code) { this.onerror?.({ error: code }); }
  }
  if (hasAvailable) FakeRecognition.available = strict(FakeRecognition, async (options) => { calls.available.push(options); return state; });
  if (hasInstall) FakeRecognition.install = strict(FakeRecognition, async (options) => { calls.install.push(options); state = installTo; return installTo === 'available'; });
  return { Ctor: FakeRecognition, instances, calls, setState(s) { state = s; } };
}

/** A window-like object holding the fake constructor */
export const fakeWindowWith = (Ctor) => ({ SpeechRecognition: Ctor });

/**
 * Fake "speech input service" (the object src/speech/index.js createSpeechInput() returns) for the activities: info(mode), createRecognizer(mode, {element}).
 * transcripts: texts handed out one by one as the answers; speech answers get timing like a real recognizer.
 * Methods are strict (this must be the service / the recognizer).
 */
export function fakeSpeechService({ transcripts = [], available = 'available', alternatives = null, now = () => 0 } = {}) {
  const created = [];
  let next = 0;
  const service = {
    availabilityState: available,
    created,
    info: strict(null, () => null),
  };
  service.availability = strict(service, async () => ({ state: available, usable: available === 'available', canInstall: available === 'downloadable', message: `fake ${available}` }));
  service.install = strict(service, async () => service.availability());
  service.info = strict(service, (mode) => (mode === 'speech' ? { engine: 'web-speech-api', onDevice: true, lang: 'ko-KR' } : { engine: 'keyboard', onDevice: null, lang: 'ko-KR' }));
  service.createRecognizer = strict(service, (mode, { element } = {}) => {
    const rec = { kind: mode, started: false, finished: false, aborted: false, handlers: null };
    const info = service.info(mode);
    const state = { startMs: null, firstKeydownMs: null, compositionStartMs: null, inputEvents: [] };
    rec.start = strict(rec, (h) => {
      rec.started = true; rec.handlers = h; state.startMs = now();
      if (mode === 'keyboard') {
        element.addEventListener('keydown', (e) => { if (state.firstKeydownMs === null && e.code !== 'Enter') state.firstKeydownMs = e.timeStamp; });
        element.addEventListener('compositionstart', (e) => { if (state.compositionStartMs === null) state.compositionStartMs = e.timeStamp; });
        element.addEventListener('input', (e) => { state.inputEvents.push({ timeStamp: e.timeStamp, inputType: e.inputType ?? null }); h.onInterim?.(element.value); });
      }
    });
    rec.result = strict(rec, () => {
      const text = mode === 'keyboard' ? String(element.value ?? '') : (rec.text ?? '');
      return mode === 'keyboard'
        ? { inputMode: 'keyboard', text, alternatives: [], segments: [], recognizer: info, timing: { startCalledMs: state.startMs, firstKeydownMs: state.firstKeydownMs, compositionStartMs: state.compositionStartMs, inputEvents: state.inputEvents.map((x) => ({ ...x })) }, timingNote: null, error: null }
        : { inputMode: 'speech', text, alternatives: alternatives ?? (text ? [{ text, confidence: 0.9 }] : []), segments: text ? [{ isFinal: true, alternatives: alternatives ?? [{ text, confidence: 0.9 }] }] : [], recognizer: info,
          timing: { startCalledMs: state.startMs, startedMs: state.startMs, audioStartMs: null, speechStartMs: null, firstInterimMs: text ? state.startMs + 700 : null, firstResultMs: text ? state.startMs + 700 : null, finalMs: text ? state.startMs + 1500 : null, endedMs: null },
          timingNote: 'speech timing is approximate (recognizer latency); it is not a precise reaction time', error: rec.error ?? null };
    });
    rec.finish = strict(rec, async () => { rec.finished = true; return rec.result(); });
    rec.abort = strict(rec, () => { rec.aborted = true; });
    rec.info = strict(rec, () => info);
    if (mode === 'speech') {
      const text = transcripts[next] ?? '';
      next += 1;
      rec.text = text;
    }
    created.push(rec);
    return rec;
  });
  return service;
}
