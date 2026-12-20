// Babble noise under the passage (소음 속 듣기). Port of legacy_python/activities/listening_in_noise/mixer.py (rules unchanged), on Float32Array.
// Flow: each noise talker = clips of ONE voice joined with random pauses -> talkers are summed -> passage and noise are RMS-normalized ->
// the noise is put `snrDb` below the passage RMS -> the mix is scaled down as a whole when it would clip (SNR is kept).
// Pure functions: the sample rate and the random generator (PyRandom) are passed in. The mix lives in memory only (nothing is saved).
export const dbToGain = (db) => 10 ** (db / 20);

export function rms(x) {
  if (x.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < x.length; i += 1) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}

export function normalizeRms(x, targetDbfs) {
  const r = rms(x);
  if (r === 0) return x;
  const k = dbToGain(targetDbfs) / r;
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 1) out[i] = x[i] * k;
  return out;
}

const concat = (parts) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

const uniform = (rng, a, b) => a + (b - a) * rng.random();

/** One talker: clips of the same voice joined at random (never the same sentence twice in a row) until `length` samples are filled. */
export function buildTalker(clips, length, rng, { sampleRate, gapMs, targetRmsDbfs }) {
  const parts = [];
  const used = [];
  let total = 0;
  let last = null;
  while (total < length) {
    const pool = clips.filter((c) => c.clipId !== last);
    const clip = rng.choice(pool.length > 0 ? pool : clips);
    const gap = new Float32Array(Math.trunc((sampleRate * uniform(rng, gapMs[0], gapMs[1])) / 1000));
    parts.push(normalizeRms(clip.samples, targetRmsDbfs), gap);
    used.push(clip.clipId);
    total += parts[parts.length - 2].length + gap.length;
    last = clip.clipId;
  }
  const sig = concat(parts);
  const start = rng.randbelow(Math.max(1, sig.length - length + 1)); // a different part every time
  return [sig.slice(start, start + length), used];
}

/** `talkers` people speaking at once; voices are given out in turn (more talkers than voices: the same voice with other sentences). */
export function buildBabble(clips, talkers, length, voices, rng, opts) {
  const byVoice = Object.fromEntries(voices.map((v) => [v, clips.filter((c) => c.voice === v)]));
  const missing = voices.filter((v) => byVoice[v].length === 0);
  if (missing.length > 0) throw new RangeError(`no babble clips for voice: ${missing.join(', ')}`);
  const order = [...voices];
  rng.shuffle(order);
  const layers = [];
  const info = [];
  for (let k = 0; k < talkers; k += 1) {
    const voice = order[k % order.length];
    const [sig, ids] = buildTalker(byVoice[voice], length, rng, opts);
    layers.push(normalizeRms(sig, opts.targetRmsDbfs));
    info.push({ talker: k, voice, clipIds: ids });
  }
  const babble = new Float32Array(length);
  for (const layer of layers) for (let i = 0; i < length; i += 1) babble[i] += layer[i];
  return [babble, info];
}

/**
 * passage: Float32Array; clips: [{ clipId, voice, samples }]; babble = settings.babble ({ talkers, snrDb, voices, leadInMs, tailMs, gapMs, targetRmsDbfs, peakLimit }).
 * Returns { samples, meta }; meta is raw data (noise level, measured SNR, which noise sentences were used).
 */
export function mixPassage(passage, clips, babble, rng, sampleRate, passageVoice = null) {
  if (passageVoice && babble.voices.includes(passageVoice)) throw new RangeError(`the noise voices contain the passage voice (${passageVoice})`);
  if (babble.voices.length === 0) throw new RangeError('no noise voices');
  if (babble.talkers < 1) throw new RangeError('talkers must be at least 1');
  const lead = Math.trunc((sampleRate * babble.leadInMs) / 1000);
  const tail = Math.trunc((sampleRate * babble.tailMs) / 1000);
  const speech = normalizeRms(passage, babble.targetRmsDbfs);
  const full = new Float32Array(lead + speech.length + tail);
  full.set(speech, lead);
  const opts = { sampleRate, gapMs: babble.gapMs, targetRmsDbfs: babble.targetRmsDbfs };
  const [raw, talkerInfo] = buildBabble(clips, babble.talkers, full.length, babble.voices, rng, opts);
  let noise = normalizeRms(raw, babble.targetRmsDbfs);
  const k = (rms(speech) / (rms(noise) || 1)) * dbToGain(-babble.snrDb);
  const scaled = new Float32Array(noise.length);
  for (let i = 0; i < noise.length; i += 1) scaled[i] = noise[i] * k;
  noise = scaled;
  const out = new Float32Array(full.length);
  let peak = 0;
  for (let i = 0; i < out.length; i += 1) { out[i] = full[i] + noise[i]; peak = Math.max(peak, Math.abs(out[i])); }
  let gain = 1;
  if (peak > babble.peakLimit) { gain = babble.peakLimit / peak; for (let i = 0; i < out.length; i += 1) out[i] *= gain; }
  const meta = {
    talkers: babble.talkers, snr_db_target: babble.snrDb, snr_db_measured: 20 * Math.log10(rms(speech) / rms(noise)), peak_gain: gain,
    lead_in_ms: (lead * 1000) / sampleRate, tail_ms: (tail * 1000) / sampleRate, loudness_method: 'rms', target_rms_dbfs: babble.targetRmsDbfs, noise: talkerInfo,
  };
  return { samples: out, meta };
}
