// Audio playback on the audio clock. Sounds are scheduled with source.start(when); setTimeout is never used for stimulus timing.
//
//   const audio = createAudioPlayback({ audioContext });
//   await audio.unlock();                       // ONLY from a click handler; throws AudioNotRunningError if the context is not running
//   const t0 = audio.now() + 0.1;
//   const a = audio.playAt(bufferA, t0);        // { when, stop() }
//   audio.ctxToPerfMs(a.when)                   // onset on the performance.now() clock
import { AudioNotRunningError } from './clock.js';

export function createAudioPlayback({ audioContext, userGestureActive } = {}) {
  const ctx = audioContext;
  if (!ctx) throw new TypeError('audioContext is required');
  // Optional extra check that we are inside a click. The default trusts the caller when the browser has no userActivation API.
  const gestureOk = userGestureActive ?? (() => globalThis.navigator?.userActivation?.isActive ?? true);
  const live = new Set();

  return {
    ctx,
    now: () => ctx.currentTime,

    /** resume() from a user click, then refuse to go on unless the context really runs. */
    async unlock() {
      if (!gestureOk()) throw new AudioNotRunningError('no user gesture');
      if (ctx.state !== 'running') await ctx.resume();
      if (ctx.state !== 'running') throw new AudioNotRunningError(ctx.state);
    },
    assertRunning() {
      if (ctx.state !== 'running') throw new AudioNotRunningError(ctx.state);
    },

    /** Audio-clock time -> performance.now() clock, using the time the sound actually leaves the device (getOutputTimestamp). */
    ctxToPerfMs(ctxTime) {
      const stamp = ctx.getOutputTimestamp?.();
      if (!stamp || !Number.isFinite(stamp.contextTime) || !Number.isFinite(stamp.performanceTime) || stamp.performanceTime === 0) return null;
      return stamp.performanceTime + (ctxTime - stamp.contextTime) * 1000;
    },

    /** Schedule a decoded buffer to start at audio-clock time `when` (seconds). */
    playAt(buffer, when) {
      this.assertRunning();
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const handle = { when, source, ended: false };
      source.onended = () => { handle.ended = true; live.delete(handle); };
      source.start(when);
      live.add(handle);
      return { when, stop: () => { try { source.stop(); } catch { /* already ended */ } } };
    },

    /** A short beep made by WebAudio (no file). Returns the schedule time. */
    beepAt(when, { frequency = 880, durationMs = 200, gain = 0.2 } = {}) {
      this.assertRunning();
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.frequency.value = frequency;
      amp.gain.value = gain;
      osc.connect(amp);
      amp.connect(ctx.destination);
      osc.start(when);
      osc.stop(when + durationMs / 1000);
      return { when, stop: () => { try { osc.stop(); } catch { /* already ended */ } } };
    },

    /**
     * Schedule buffers one after another with `gapMs` of silence between them, starting at `startWhen`.
     * Returns [{ when, durationS }] (audio-clock). The length of each buffer is its real decoded length.
     */
    playSequence(buffers, startWhen, gapMs) {
      let when = startWhen;
      return buffers.map((buffer) => {
        const handle = this.playAt(buffer, when);
        const entry = { when, durationS: buffer.duration, stop: handle.stop };
        when += buffer.duration + gapMs / 1000;
        return entry;
      });
    },

    /** Stop everything that is playing or scheduled (pause, abort, restart). */
    stopAll() {
      for (const h of [...live]) { try { h.source.stop(); } catch { /* not started or already ended */ } live.delete(h); }
    },

    /** What the output is like (saved in every record). Missing values are null. */
    env() {
      const stamp = ctx.getOutputTimestamp?.();
      return {
        sampleRate: ctx.sampleRate ?? null,
        baseLatency: ctx.baseLatency ?? null,
        outputLatency: ctx.outputLatency ?? null,
        contextState: ctx.state,
        hasOutputTimestamp: Boolean(stamp && stamp.performanceTime),
      };
    },
  };
}
