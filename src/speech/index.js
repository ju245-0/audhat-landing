// Speech input module: ONE small interface for "how the participant answers" with two implementations.
//
//   recognizer = {
//     kind: 'speech' | 'keyboard',
//     info() -> { engine, onDevice, lang },
//     start({ onInterim(text), onFinal(text), onError(error) }),
//     finish() -> Promise<result>,       // stop listening / typing and give the result
//     abort(), result()
//   }
//   result = { inputMode, text, alternatives:[{text,confidence}], segments, recognizer, timing, timingNote, error }
//
// The activity never knows which engine it has. chooseInput() decides from the setting (src/config/inputMethod.json or the test-mode override)
// and from the availability check. Cloud recognition is never an option: when on-device recognition is not usable, the keyboard is used.
import inputConfig from '../config/inputMethod.json';
import { SPEECH_ENGINE, checkMicrophonePermission, checkOnDeviceAvailability, createWebSpeechRecognizer, installLanguagePack } from './webSpeech.js';
import { KEYBOARD_ENGINE, createKeyboardRecognizer } from './keyboard.js';

export { OnDeviceUnavailableError, SPEECH_ENGINE, TIMING_NOTE, checkMicrophonePermission, checkOnDeviceAvailability, createWebSpeechRecognizer, installLanguagePack } from './webSpeech.js';
export { KEYBOARD_ENGINE, createKeyboardRecognizer } from './keyboard.js';

export const INPUT_METHODS = Object.freeze(['auto', 'speech', 'keyboard']);
export const INPUT_METHOD_LABEL = Object.freeze({ auto: '자동(가능하면 음성, 아니면 키보드)', speech: '음성(가능할 때)', keyboard: '키보드' });

/** { mode: 'speech'|'keyboard', reason } from the setting and an availability result ({usable}). Never returns anything but these two. */
export function chooseInput({ setting = inputConfig.method, availability = null, permission = null } = {}) {
  if (!INPUT_METHODS.includes(setting)) throw new RangeError(`unknown input method "${setting}"`);
  if (setting === 'keyboard') return { mode: 'keyboard', reason: 'setting_keyboard' };
  if (availability?.usable && permission === 'denied') return { mode: 'keyboard', reason: 'permission_denied' }; // the browser already blocks the microphone
  if (availability?.usable) return { mode: 'speech', reason: setting === 'auto' ? 'auto_on_device_available' : 'setting_speech' };
  return { mode: 'keyboard', reason: `on_device_${availability?.state ?? 'unchecked'}` };
}

/**
 * What the app hands to the activities: availability check, install, and a recognizer factory.
 * createRecognizer('speech') / createRecognizer('keyboard', { element }).
 */
export function createSpeechInput({ win = globalThis.window, config = inputConfig, now, wait } = {}) {
  let cached = null;
  return {
    config,
    async availability({ refresh = false } = {}) {
      if (!cached || refresh) cached = await checkOnDeviceAvailability({ win, lang: config.lang });
      return cached;
    },
    /** 'granted' | 'denied' | 'prompt' | 'unknown'; asked fresh every time (the participant may have changed it). Never opens the microphone. */
    permission() { return checkMicrophonePermission({ win }); },
    async install(onProgress) {
      cached = await installLanguagePack({ win, lang: config.lang, onProgress, pollMs: config.installPollMs, maxPolls: config.installMaxPolls, wait });
      return cached;
    },
    /** { engine, onDevice, lang } of the recognizer a mode would use (nothing is created or started). */
    info(mode) {
      if (mode === 'speech') return { engine: SPEECH_ENGINE, onDevice: true, lang: config.lang };
      if (mode === 'keyboard') return { engine: KEYBOARD_ENGINE, onDevice: null, lang: config.lang };
      throw new RangeError(`unknown input mode "${mode}"`);
    },
    createRecognizer(mode, { element } = {}) {
      if (mode === 'speech') return createWebSpeechRecognizer({ win, lang: config.lang, now, stopWaitMs: config.stopWaitMs, wait });
      if (mode === 'keyboard') return createKeyboardRecognizer({ element, now, lang: config.lang });
      throw new RangeError(`unknown input mode "${mode}"`);
    },
  };
}
