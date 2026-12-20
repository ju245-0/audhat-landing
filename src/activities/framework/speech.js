// Port of legacy clip_store.speech_bounds_ms: the part of a clip that is not leading / trailing silence.
// samples: Float32Array (mono, or the first channel); returns { startMs, endMs }. Silence only -> the whole clip.
export function speechBoundsMs(samples, sampleRate, thresholdDb = -40, frameMs = 10) {
  const n = samples.length;
  const totalMs = (n * 1000) / sampleRate;
  let peak = 0;
  for (let i = 0; i < n; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
  if (n === 0 || peak === 0) return { startMs: 0, endMs: totalMs };
  const frame = Math.max(1, Math.trunc((sampleRate * frameMs) / 1000));
  const cut = peak * 10 ** (thresholdDb / 20);
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i += frame) {
    let m = 0;
    const end = Math.min(n, i + frame);
    for (let j = i; j < end; j += 1) m = Math.max(m, Math.abs(samples[j]));
    if (m >= cut) { if (first < 0) first = i; last = i; }
  }
  return { startMs: (first * 1000) / sampleRate, endMs: Math.min(totalMs, ((last + frame) * 1000) / sampleRate) };
}
