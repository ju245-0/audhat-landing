// Is a day (flow record) alive in some tab? PURE helpers plus a small Web Locks adapter that takes the lock API as a parameter (tests pass a fake).
// Heartbeat = data.heartbeatAt (written by the running tab). A record without one (older record) counts from its start time, so it goes stale as before.
import config from '../config/dayLiveness.json';

export const LIVENESS = Object.freeze({ ...config });

/** Last sign of life of a day record, in ms since the epoch (NaN when unknown). */
export const heartbeatOf = (record) => Date.parse(record?.data?.heartbeatAt ?? record?.data?.startedAt ?? record?.recordedAt ?? '');

/** True when the heartbeat is younger than staleAfterMs. Unknown time counts as stale (an unreadable record must not block forever). */
export function heartbeatFresh(record, nowMs, staleAfterMs = LIVENESS.staleAfterMs) {
  const t = heartbeatOf(record);
  return Number.isFinite(t) && nowMs - t < staleAfterMs;
}

export const lockNameOf = (userId, prefix = LIVENESS.lockPrefix) => `${prefix}${userId}`;

/**
 * Try to take the exclusive day lock of one participant. Resolves { ok: true, release() } or { ok: false }.
 * `supported: false` (no Web Locks): ok is true and nothing is held, the heartbeat is then the only signal.
 */
export function tryAcquireDayLock(locks, name) {
  if (!locks?.request) return Promise.resolve({ ok: true, supported: false, release() {} });
  return new Promise((resolve) => {
    locks.request(name, { ifAvailable: true }, (lock) => {
      if (!lock) { resolve({ ok: false, supported: true }); return undefined; }
      return new Promise((release) => { resolve({ ok: true, supported: true, release: () => release() }); }); // held until release()
    }).catch(() => resolve({ ok: true, supported: false, release() {} }));
  });
}

/** True when some tab holds the lock (false when Web Locks are missing: the heartbeat decides then). */
export async function dayLockHeld(locks, name) {
  if (!locks?.query) return false;
  try { return ((await locks.query()).held ?? []).some((l) => l.name === name); } catch { return false; }
}

/**
 * The `isLive(record)` for recoverAbandoned: alive when the heartbeat is fresh OR another tab holds the lock.
 * `othersHoldLock` is a boolean the caller worked out (false when THIS tab holds the lock: nobody else can run a day then).
 */
export const makeIsLive = ({ nowMs, othersHoldLock = false, staleAfterMs = LIVENESS.staleAfterMs }) => (record) => othersHoldLock || heartbeatFresh(record, nowMs, staleAfterMs);
