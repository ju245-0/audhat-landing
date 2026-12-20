// One answer-input state per SESSION of a speech activity: which input is in use now, how many recognition errors happened in a row, and whether the
// participant has already read the "keyboard takes over" notice. PURE (no DOM, no storage). The activities create one and pass it to captureAnswer().
// Rules (src/config/inputFallback.json): permission denied / on-device Korean recognition missing -> keyboard at once; other errors -> keyboard after
// `consecutiveErrorLimit` in a row; never a remote recognition service. Each switch is recorded once as the raw event { type: 'inputMethod', fallback: true, reason }.
import fallbackConfig from '../config/inputFallback.json';

export const SWITCH_REASONS = Object.freeze(['permission_denied', 'unsupported', 'on_device_unavailable', 'repeated_errors']);
/** Recognition error codes that mean "this browser will not listen": the keyboard takes over at once. */
export const IMMEDIATE_ERRORS = Object.freeze({ 'not-allowed': 'permission_denied', 'service-not-allowed': 'permission_denied', 'language-not-supported': 'on_device_unavailable' });

/** The switch reason of a start-of-session choice (chooseInput's reason), or null when the keyboard was simply the setting. */
export function reasonOfSelection(reason) {
  if (reason === 'permission_denied') return 'permission_denied';
  if (reason === 'on_device_unsupported') return 'unsupported';
  if (typeof reason === 'string' && reason.startsWith('on_device_')) return 'on_device_unavailable';
  return null;
}

export function createInputSession({ mode, inputInfo = {}, config = fallbackConfig } = {}) {
  let current = mode;
  let failures = 0;
  const initial = mode === 'keyboard' ? reasonOfSelection(inputInfo.reason) : null;
  let pendingNotice = initial;
  return {
    get mode() { return current; },
    /** Why the session STARTED in the keyboard although speech was wanted (null = not a fallback). */
    initialReason: initial,
    errorLimit: Math.max(1, Number.isInteger(config.consecutiveErrorLimit) ? config.consecutiveErrorLimit : 2),
    listeningText: config.listening,
    get failures() { return failures; },
    noteSpeechHeard() { failures = 0; },
    /** Count one recognition error; returns the number in a row. */
    noteError() { failures += 1; return failures; },
    /** Switch to the keyboard for the rest of the session. true only the FIRST time (so the event and the notice happen once). */
    switchToKeyboard(reason) {
      if (current === 'keyboard') return false;
      current = 'keyboard'; pendingNotice = reason; return true;
    },
    /** The notice text for the next answer box, once; null afterwards. */
    takeNotice() {
      if (!pendingNotice) return null;
      const text = config.notices?.[pendingNotice] ?? null;
      pendingNotice = null;
      return text;
    },
  };
}

/** The raw event of a switch (same type as the start-of-session choice). */
export const switchEvent = ({ reason, atMs, trialId, setting = null }) => ({ type: 'inputMethod', mode: 'keyboard', reason, setting, fallback: true, midSession: true, atMs, trialId });
