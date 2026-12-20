// One clock for the whole app: performance.now() (milliseconds, high resolution, monotonic).
// Key events carry event.timeStamp, which is on the same time origin, so key times and clock times can be subtracted directly.
// Audio onsets come from AudioContext scheduling converted with getOutputTimestamp() (see audio.js).
export function createClock(now = () => globalThis.performance.now()) {
  return { now };
}

export class SessionAbortError extends Error {
  constructor(reason = 'aborted') { super(`Session aborted: ${reason}`); this.name = 'SessionAbortError'; this.reason = reason; }
}

/** The current attempt was cut short (tab hidden / window blurred); the framework restarts it. */
export class InterruptedError extends Error {
  constructor(reason = 'interrupted') { super(`Interrupted: ${reason}`); this.name = 'InterruptedError'; this.reason = reason; }
}

/** The tester skipped the current problem (test / demo mode). The problem is recorded as skipped and has no scoring unit. */
export class SkipProblemError extends Error {
  constructor() { super('Problem skipped'); this.name = 'SkipProblemError'; }
}

export class AudioNotRunningError extends Error {
  constructor(state) { super(`Audio is not running (state: ${state}). Start from a button click and allow sound.`); this.name = 'AudioNotRunningError'; this.state = state; }
}

/**
 * Wait `ms` milliseconds, or reject when `signal` aborts. For pauses BETWEEN things (for example the wait between problems).
 * Never use this for stimulus timing: sounds are scheduled on the audio clock (audio.js).
 */
// Arrow wrappers, NOT `{ set: setTimeout }`: calling timers.set(...) would call setTimeout with this = timers, and browsers throw
// TypeError "Illegal invocation" for that (this was the bug that made every activity fail at start in Chrome).
export function abortableWait(ms, signal, timers = { set: (...args) => setTimeout(...args), clear: (...args) => clearTimeout(...args) }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const onAbort = () => { timers.clear(id); reject(signal.reason); };
    const id = timers.set(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Settle with `promise`, or reject as soon as `signal` aborts (screens that wait for a click must not outlive an abort). */
export function raceAbort(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
