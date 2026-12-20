// Shared activity framework: one clock, six-key pad, audio-clock scheduling, record building, and the lifecycle runner.
export {
  AudioNotRunningError, InterruptedError, SessionAbortError, SkipProblemError, abortableWait, createClock, raceAbort,
} from './clock.js';
export { PAD_DIGITS, PAD_KEYS, createCodeCapture, createKeyCapture, createPressGate, createTextInputCapture, padKeyOf } from './keypad.js';
export { createAudioPlayback } from './audio.js';
export { createInputDot } from './inputDot.js';
export {
  buildSessionRecord, collectEnv, createRecorder, measureTimerResolution, newSessionId,
} from './recorder.js';
export { runActivity, watchInterruptions } from './runner.js';
export { speechBoundsMs } from './speech.js';
export { playScript } from './scriptPlayer.js';
