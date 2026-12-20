// Test doubles for the framework: fake clock, fake AudioContext, fake keyboard events, fake document/window.
// The fakes are STRICT like a browser: a method called with the wrong `this` throws TypeError("Illegal invocation").
// (Real browser APIs such as setTimeout, performance.now, fetch, AudioContext methods and addEventListener do exactly that, and the
// earlier loose fakes hid a bug that made every activity fail in Chrome.)
const illegal = () => new TypeError('Illegal invocation');

/** Wrap method `fn` so that it only works when called on `owner` (like a DOM / Web Audio method). */
export function strict(owner, fn) {
  return function strictMethod(...args) {
    if (this !== owner) throw illegal();
    return fn(...args);
  };
}

/** Function that only works when called bare or on globalThis (like window.setTimeout / fetch). */
export function strictGlobalFn(fn) {
  return function strictGlobal(...args) {
    if (this !== undefined && this !== globalThis) throw illegal();
    return fn(...args);
  };
}

export function fakeClock(start = 0) {
  let t = start;
  const clock = {};
  // like performance.now: the clock object is NOT the owner; the owner is the (hidden) performance object, so only arrow-bound calls work
  const perf = {};
  perf.now = strict(perf, () => t);
  clock.now = () => perf.now();
  clock.advance = (ms) => { t += ms; };
  clock.set = (ms) => { t = ms; };
  return clock;
}

/** A performance-like object whose now() needs this === the object. */
export function strictPerformance(read = () => 123) {
  const perf = {};
  perf.now = strict(perf, read);
  return perf;
}

export function fakeAudioContext({ state = 'running', resumeTo = 'running' } = {}) {
  const started = [];
  const ctx = { state, currentTime: 10, sampleRate: 48000, baseLatency: 0.01, outputLatency: 0.04, destination: {}, outputStamp: { contextTime: 10, performanceTime: 5000 }, started };
  ctx.getOutputTimestamp = strict(ctx, () => ctx.outputStamp);
  ctx.resume = strict(ctx, async () => { ctx.state = resumeTo; });
  ctx.createBufferSource = strict(ctx, () => {
    const s = { buffer: null, onended: null };
    s.connect = strict(s, () => {});
    s.start = strict(s, (when) => { s.when = when; started.push(s); });
    s.stop = strict(s, () => { s.stopped = true; });
    return s;
  });
  ctx.createOscillator = strict(ctx, () => {
    const o = { frequency: { value: 0 } };
    o.connect = strict(o, () => {});
    o.start = strict(o, (when) => { o.when = when; started.push(o); });
    o.stop = strict(o, (when) => { o.stopWhen = when; });
    return o;
  });
  ctx.createGain = strict(ctx, () => { const g = { gain: { value: 1 } }; g.connect = strict(g, () => {}); return g; });
  // step 7 (noise mixing): an AudioBuffer made in memory (never from a microphone)
  ctx.createBuffer = strict(ctx, (channels, length, sampleRate) => {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    const b = { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate };
    b.getChannelData = strict(b, (i) => data[i]);
    b.copyToChannel = strict(b, (src, i) => { data[i].set(src); });
    return b;
  });
  return ctx;
}

export const fakeBuffer = (durationS) => ({ duration: durationS });

/** Minimal keyboard event: { code, repeat, timeStamp, preventDefault }. */
export function keyEvent(code, { repeat = false, timeStamp = 0 } = {}) {
  const e = { type: 'keydown', code, repeat, timeStamp, defaultPrevented: false };
  e.preventDefault = () => { e.defaultPrevented = true; };
  return e;
}

/** A target that records listeners and lets a test dispatch plain event objects. addEventListener needs this === the target. */
export function fakeTarget(extra = {}) {
  const listeners = {};
  const target = Object.assign({
    dispatch(event) { for (const fn of [...(listeners[event.type] ?? [])]) fn(event); },
    count(type) { return listeners[type]?.size ?? 0; },
  }, extra);
  target.addEventListener = strict(target, (type, fn) => { (listeners[type] ??= new Set()).add(fn); });
  target.removeEventListener = strict(target, (type, fn) => { listeners[type]?.delete(fn); });
  return target;
}
