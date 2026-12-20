// Num Lock notice. A keyboard cannot be asked for its Num Lock state on its own: the state is only readable from a key event
// (getModifierState('NumLock')). So the notice is shown only when a numeric-keypad DIGIT key arrives while Num Lock is off, which is
// certain evidence (the key then reports "ArrowLeft", "Clear" ... instead of the digit). Keyboards without a keypad never trigger it.
// The six-key pad is read by event.code, so the press itself is still recorded; the notice only tells the participant.
export const NUMLOCK_NOTICE = '숫자 키패드의 Num Lock이 꺼져 있어요. 누른 키는 기록되지만, Num Lock을 켜 두면 더 안전해요.';

/** True when this key event proves that Num Lock is off (a keypad digit that did not produce a digit). */
export function numLockOffEvidence(event) {
  if (!/^Numpad[0-9]$/.test(event?.code ?? '')) return false;
  if (/^[0-9]$/.test(event.key ?? '')) return false; // a digit came out: Num Lock is on (or the platform has none)
  return typeof event.getModifierState === 'function' && event.getModifierState('NumLock') === false;
}

/** Calls show(text) at most once per activity (reset() allows it again) while isActive() is true. */
export function installNumLockNotice({ win = globalThis.window, isActive, show }) {
  if (!win?.addEventListener) return { stop() {}, reset() {} };
  let shown = false;
  const onKey = (event) => {
    if (shown || !isActive() || !numLockOffEvidence(event)) return;
    shown = true; show(NUMLOCK_NOTICE);
  };
  win.addEventListener('keydown', onKey, true);
  return { reset() { shown = false; }, stop() { win.removeEventListener('keydown', onKey, true); } };
}
