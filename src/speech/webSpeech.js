// On-device speech recognition through the Web Speech API. PRIVACY RULES (checked by tools/checkPrivacy.mjs):
//   - recognition is ALWAYS started with processLocally = true. Cloud recognition is never used, never a fallback.
//   - no audio is recorded, buffered, saved, exported or sent anywhere: the browser listens to the microphone itself and gives us TEXT only.
//   - only the recognized text (with alternatives and confidence when given) and the TIMES of the events are kept.
// Timing meaning: all times are performance.now() milliseconds (same clock as key events). The times of recognizer events (first interim,
// final) include the recognizer's own latency, so they are APPROXIMATE speech timing, NOT a precise reaction time.
export const SPEECH_ENGINE = 'web-speech-api';
export const TIMING_NOTE = 'speech timing is approximate (recognizer latency); it is not a precise reaction time';

export class OnDeviceUnavailableError extends Error {
  constructor(state) { super(`On-device Korean speech recognition is not available (${state}).`); this.name = 'OnDeviceUnavailableError'; this.state = state; }
}

const recognitionConstructor = (win) => win?.SpeechRecognition ?? win?.webkitSpeechRecognition ?? null;

const MESSAGE = {
  unsupported: '이 브라우저는 음성 인식을 지원하지 않아요. 키보드로 입력합니다.',
  unverifiable: '이 브라우저에서는 기기 안 음성 인식을 확인할 수 없어요. 키보드로 입력합니다.',
  unavailable: '한국어 기기 내 음성 인식을 쓸 수 없어요. 키보드로 입력합니다.',
  downloadable: '한국어 음성 인식 언어 팩을 설치할 수 있어요. 아래 버튼을 눌러 설치해 주세요.',
  downloading: '한국어 언어 팩을 내려받는 중이에요. 잠시 기다려 주세요.',
  available: '한국어 기기 내 음성 인식을 쓸 수 있어요.',
};

const describe = (state) => ({ state, usable: state === 'available', canInstall: state === 'downloadable' || state === 'downloading', message: MESSAGE[state] ?? MESSAGE.unavailable });

/**
 * Is on-device recognition for `lang` usable in this browser? Never starts listening and never touches the microphone.
 * state: 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unverifiable' | 'unsupported'.
 * When the browser cannot tell (no static available()), the answer is 'unverifiable' = NOT usable: the keyboard is used (never cloud).
 */
export async function checkOnDeviceAvailability({ win = globalThis.window, lang = 'ko-KR' } = {}) {
  const Ctor = recognitionConstructor(win);
  if (!Ctor) return describe('unsupported');
  if (typeof Ctor.available !== 'function') return describe('unverifiable');
  try {
    const state = await Ctor.available({ langs: [lang], processLocally: true });
    return describe(['available', 'downloadable', 'downloading', 'unavailable'].includes(state) ? state : 'unavailable');
  } catch {
    return describe('unverifiable');
  }
}

/**
 * The browser's microphone permission state WITHOUT touching the microphone: 'granted' | 'denied' | 'prompt' | 'unknown' (no Permissions API / not answerable).
 * Only 'denied' is acted on (the keyboard is used from the start); anything else lets the first answer ask.
 */
export async function checkMicrophonePermission({ win = globalThis.window } = {}) {
  try {
    const status = await win?.navigator?.permissions?.query?.({ name: 'microphone' });
    return ['granted', 'denied', 'prompt'].includes(status?.state) ? status.state : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Install the on-device language pack. MUST be called from a click handler (browsers require a user gesture).
 * onProgress(state, message) is called with 'downloading' while it runs and with the final state. Resolves with the final availability.
 */
export async function installLanguagePack({ win = globalThis.window, lang = 'ko-KR', onProgress = () => {}, pollMs = 1000, maxPolls = 900, wait = (ms) => new Promise((r) => globalThis.setTimeout(r, ms)) } = {}) {
  const Ctor = recognitionConstructor(win);
  if (!Ctor || typeof Ctor.install !== 'function') return checkOnDeviceAvailability({ win, lang });
  let finished = false;
  const installing = Promise.resolve(Ctor.install({ langs: [lang], processLocally: true })).catch(() => false).finally(() => { finished = true; });
  onProgress('downloading', MESSAGE.downloading);
  for (let i = 0; i < maxPolls && !finished; i += 1) {
    await Promise.race([installing, wait(pollMs)]);
    if (finished) break;
    const now = await checkOnDeviceAvailability({ win, lang });
    onProgress(now.state, now.message);
    if (now.usable) break;
  }
  const final = await checkOnDeviceAvailability({ win, lang });
  onProgress(final.state, final.message);
  return final;
}

/**
 * The recognizer (interface: see src/speech/index.js). One object per answer.
 *   start({ onInterim(text), onFinal(text), onError(error) })
 *   finish() -> Promise<result>        asks the engine to end and resolves with everything it heard
 *   abort()                            throws the answer away
 *   result()                           the current result (does not wait)
 * result = { inputMode:'speech', text, alternatives:[{text,confidence}], segments, recognizer:{engine,onDevice,lang}, timing, timingNote, error }
 */
export function createWebSpeechRecognizer({ win = globalThis.window, lang = 'ko-KR', now = () => globalThis.performance.now(), stopWaitMs = 2500, wait = (ms) => new Promise((r) => globalThis.setTimeout(r, ms)) } = {}) {
  const timing = { startCalledMs: null, startedMs: null, audioStartMs: null, speechStartMs: null, firstInterimMs: null, firstResultMs: null, finalMs: null, endedMs: null };
  let rec = null;
  let segments = [];
  let error = null;
  let handlers = {};
  let ended = Promise.resolve();
  let endResolve = () => {};

  const best = (seg) => seg.alternatives[0]?.text ?? '';
  const text = () => segments.map(best).join(' ').replace(/\s+/g, ' ').trim();
  const lastFinal = () => [...segments].reverse().find((s) => s.isFinal) ?? null;
  const api = {
    kind: 'speech',
    info: () => ({ engine: SPEECH_ENGINE, onDevice: true, lang }),
    start(h = {}) {
      handlers = h;
      const Ctor = recognitionConstructor(win);
      if (!Ctor) throw new OnDeviceUnavailableError('unsupported');
      rec = new Ctor();
      rec.processLocally = true; // REQUIRED: cloud recognition is forbidden. The caller has checked availability for this language.
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 3;
      ended = new Promise((resolve) => { endResolve = resolve; });
      rec.onstart = () => { timing.startedMs = now(); };
      rec.onaudiostart = () => { timing.audioStartMs = now(); };
      rec.onspeechstart = () => { if (timing.speechStartMs === null) timing.speechStartMs = now(); };
      rec.onresult = (event) => {
        const t = now();
        segments = [];
        for (let i = 0; i < event.results.length; i += 1) {
          const r = event.results[i];
          const alternatives = [];
          for (let k = 0; k < r.length; k += 1) alternatives.push({ text: String(r[k].transcript ?? '').trim(), confidence: Number.isFinite(r[k].confidence) ? r[k].confidence : null });
          segments.push({ isFinal: Boolean(r.isFinal), alternatives });
        }
        if (timing.firstResultMs === null) timing.firstResultMs = t;
        const latest = segments[segments.length - 1];
        if (latest && !latest.isFinal && timing.firstInterimMs === null && best(latest) !== '') timing.firstInterimMs = t;
        if (latest?.isFinal) { timing.finalMs = t; handlers.onFinal?.(text()); } else handlers.onInterim?.(text());
      };
      rec.onerror = (event) => {
        error = { code: String(event?.error ?? 'unknown'), message: event?.message ?? null, atMs: now() };
        handlers.onError?.(error);
      };
      rec.onend = () => { timing.endedMs = now(); endResolve(); };
      timing.startCalledMs = now();
      rec.start();
    },
    result() {
      const f = lastFinal();
      return {
        inputMode: 'speech', text: text(), alternatives: (f ?? segments[segments.length - 1])?.alternatives.map((a) => ({ ...a })) ?? [],
        segments: segments.map((s) => ({ isFinal: s.isFinal, alternatives: s.alternatives.map((a) => ({ ...a })) })),
        recognizer: api.info(), timing: { ...timing }, timingNote: TIMING_NOTE, error,
      };
    },
    async finish() {
      if (rec) {
        try { rec.stop(); } catch { /* not started or already ended */ }
        await Promise.race([ended, wait(stopWaitMs)]);
      }
      return api.result();
    },
    abort() {
      if (rec) { try { rec.abort(); } catch { /* already ended */ } }
      endResolve();
    },
  };
  return api;
}
