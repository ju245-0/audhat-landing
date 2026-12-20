// Small helpers shared by the stream-style activities (cheongbaek flags, shape switch, instruction key, song word).
import { raceAbort } from './framework/index.js';

/** presented[] entries from played script events (scheduledMs and onsetPerfMs are what the audio clock gave). */
export function presentedOf(trialId, events, shaOf = () => null) {
  return events.map((e) => ({
    trialId, role: e.role, index: e.index ?? null, clipId: e.clipId ?? null, sha256: e.clipId ? shaOf(e.clipId) : null,
    placeholder: e.clipId ? undefined : true, scheduledMs: e.scheduledMs, onsetPerfMs: e.onsetPerfMs,
  })).map((p) => { if (p.placeholder === undefined) delete p.placeholder; return p; });
}

/** Onset numbers (onsetPerfMs ?? scheduledMs) of one role in one trial, ordered by index: what scoring and re-scoring both use. */
export function onsetsOf(presented, trialId, role) {
  return presented
    .filter((p) => p.trialId === trialId && p.role === role)
    .sort((a, b) => a.index - b.index)
    .map((p) => p.onsetPerfMs ?? p.scheduledMs);
}

export const pressesOf = (raw, trialId) => raw.filter((r) => r.type === 'press' && r.trialId === trialId).map((r) => ({ key: r.key, timeStamp: r.timeStamp }));

/** Add the presses of a finished trial to raw (every pad key, also the ones that are not answers). */
export function addPressesRaw(ctx, trialId, presses) {
  for (const p of presses) ctx.recorder.addRaw({ type: 'press', trialId, key: p.key, timeStamp: p.timeStamp });
}

/** ui calls that wait for a click must not outlive an abort. */
export const guarded = (promise, signal) => raceAbort(promise, signal);

/** The clip table the stream activities need from the provider: { has(id), durationMs(id), sha256(id) }. */
export function clipTable(clips) {
  const byId = new Map(clips.map((c) => [c.id, c]));
  return { has: (id) => byId.has(id) && (byId.get(id).bytes ?? 1) > 0, durationMs: (id) => byId.get(id)?.duration_ms ?? null, sha256: (id) => byId.get(id)?.sha256 ?? null, ids: () => [...byId.keys()] };
}
