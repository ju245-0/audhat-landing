// Six-key pad. The pad is read by event.code (the physical key, not the typed character), top-row digits and the numeric
// keypad alike. In order 4, 1, 5, 2, 6, 3 the keys are: bu bd t s wu wd.
// Voice reaction: O = pad key 5 ("t"), X = pad key 2 ("s").
export const PAD_KEYS = Object.freeze(['bu', 'bd', 't', 's', 'wu', 'wd']);
export const PAD_DIGITS = Object.freeze([4, 1, 5, 2, 6, 3]); // same order as PAD_KEYS

const CODE_TO_PAD = {};
PAD_DIGITS.forEach((digit, i) => {
  CODE_TO_PAD[`Digit${digit}`] = PAD_KEYS[i];
  CODE_TO_PAD[`Numpad${digit}`] = PAD_KEYS[i];
});

/** Pad key name for a keyboard event (by event.code), or null when it is not one of the six keys. */
export function padKeyOf(event) {
  return CODE_TO_PAD[event?.code] ?? null;
}

/**
 * Decides whether a keydown is a NEW physical press. A key that was released (keyup seen) and pressed again is always a new press, even if the
 * browser or keyboard flags that keydown with repeat = true; a held key (no keyup in between) that sends auto-repeat counts once; a key whose
 * keyup was lost (focus change) and that is pressed again without the repeat flag is a new press. Window blur forgets what is held.
 * The press time is still event.timeStamp (nothing here touches timing).
 */
export function createPressGate(target) {
  const state = new Map(); // event.code -> 'down' | 'up'
  const onKeyUp = (event) => { state.set(event.code, 'up'); };
  const onBlur = () => { state.clear(); };
  target.addEventListener('keyup', onKeyUp);
  target.addEventListener('blur', onBlur);
  return {
    isNewPress(event) {
      const before = state.get(event.code);
      state.set(event.code, 'down');
      return before === 'up' ? true : !event.repeat;
    },
    stop() { target.removeEventListener('keyup', onKeyUp); target.removeEventListener('blur', onBlur); },
  };
}

/**
 * Listen for pad keys. Each press calls onKey({ key, code, timeStamp }) with event.timeStamp (same clock as performance.now()).
 * Two presses with a release between are two responses; OS auto-repeat of a held key counts once (see createPressGate).
 * preventDefault() is called on the six keys only. Returns { stop() }.
 */
export function createKeyCapture({ target = globalThis.window, onKey }) {
  const gate = createPressGate(target);
  const handler = (event) => {
    const key = padKeyOf(event);
    if (key === null) return;
    event.preventDefault();
    if (!gate.isNewPress(event)) return;
    onKey({ key, code: event.code, timeStamp: event.timeStamp });
  };
  target.addEventListener('keydown', handler);
  return { stop: () => { target.removeEventListener('keydown', handler); gate.stop(); } };
}

/**
 * For future text-input activities: records when typing started. firstKeydown counts even while an IME composes
 * (the first keydown is the first sign of a response); compositionstart and every input event time are kept too.
 */
export function createTextInputCapture(element) {
  const log = { firstKeydownMs: null, compositionStartMs: null, inputEvents: [] };
  const onKeydown = (e) => { if (log.firstKeydownMs === null) log.firstKeydownMs = e.timeStamp; };
  const onComposition = (e) => { if (log.compositionStartMs === null) log.compositionStartMs = e.timeStamp; };
  const onInput = (e) => log.inputEvents.push({ timeStamp: e.timeStamp, inputType: e.inputType ?? null });
  element.addEventListener('keydown', onKeydown);
  element.addEventListener('compositionstart', onComposition);
  element.addEventListener('input', onInput);
  return {
    log,
    stop() {
      element.removeEventListener('keydown', onKeydown);
      element.removeEventListener('compositionstart', onComposition);
      element.removeEventListener('input', onInput);
    },
  };
}

/**
 * Capture extra keys by event.code besides (or instead of) the pad, for activities that use Space / Enter.
 * codes: { Space: 'space', Enter: 'enter' }  ->  onKey({ key: 'space', code, timeStamp }). Auto-repeat ignored; preventDefault on used keys.
 */
export function createCodeCapture({ target = globalThis.window, codes, onKey }) {
  const gate = createPressGate(target);
  const handler = (event) => {
    const key = codes[event?.code];
    if (key === undefined) return;
    event.preventDefault();
    if (!gate.isNewPress(event)) return;
    onKey({ key, code: event.code, timeStamp: event.timeStamp });
  };
  target.addEventListener('keydown', handler);
  return { stop: () => { target.removeEventListener('keydown', handler); gate.stop(); } };
}
