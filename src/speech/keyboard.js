// Keyboard implementation of the recognizer interface (src/speech/index.js): the participant types the answer in a text field.
// "First key time" = the first keydown (also while an IME composes; Enter / Tab / modifier keys do not count). compositionstart and every
// input event time are kept too. All times are event.timeStamp (same clock as performance.now()).
export const KEYBOARD_ENGINE = 'keyboard';
const IGNORED_FIRST_KEYS = new Set(['Enter', 'NumpadEnter', 'Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Escape']);

export function createKeyboardRecognizer({ element, now = () => globalThis.performance.now(), lang = 'ko-KR' } = {}) {
  if (!element) throw new TypeError('element (the text field) is required');
  const timing = { startCalledMs: null, firstKeydownMs: null, compositionStartMs: null, firstInputMs: null, inputEvents: [], endedMs: null };
  let handlers = {};
  let stop = () => {};
  const api = {
    kind: 'keyboard',
    info: () => ({ engine: KEYBOARD_ENGINE, onDevice: null, lang }),
    start(h = {}) {
      handlers = h;
      const onKeydown = (e) => {
        if (timing.firstKeydownMs === null && !IGNORED_FIRST_KEYS.has(e.code) && !IGNORED_FIRST_KEYS.has(e.key)) timing.firstKeydownMs = e.timeStamp;
      };
      const onComposition = (e) => { if (timing.compositionStartMs === null) timing.compositionStartMs = e.timeStamp; };
      const onInput = (e) => {
        if (timing.firstInputMs === null) timing.firstInputMs = e.timeStamp;
        timing.inputEvents.push({ timeStamp: e.timeStamp, inputType: e.inputType ?? null });
        handlers.onInterim?.(element.value);
      };
      element.addEventListener('keydown', onKeydown);
      element.addEventListener('compositionstart', onComposition);
      element.addEventListener('input', onInput);
      stop = () => {
        element.removeEventListener('keydown', onKeydown);
        element.removeEventListener('compositionstart', onComposition);
        element.removeEventListener('input', onInput);
      };
      timing.startCalledMs = now();
    },
    result() {
      return {
        inputMode: 'keyboard', text: String(element.value ?? ''), alternatives: [], segments: [], recognizer: api.info(),
        timing: { ...timing, inputEvents: timing.inputEvents.map((x) => ({ ...x })) }, timingNote: null, error: null,
      };
    },
    async finish() {
      timing.endedMs = now();
      stop();
      const r = api.result();
      handlers.onFinal?.(r.text);
      return r;
    },
    abort() { stop(); },
  };
  return api;
}
