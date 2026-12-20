// Two-tab guard: heartbeat, day lock, recovery that never touches a live day. Heartbeats and locks are simulated; times are fixed numbers.
import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../../src/storage/index.js';
import { FLOW_KIND, newFlowRecord, recoverAbandoned } from '../../src/flow/flowRecords.js';
import { LIVENESS, dayLockHeld, heartbeatFresh, lockNameOf, makeIsLive, tryAcquireDayLock } from '../../src/flow/dayLiveness.js';
import { runActivity } from '../../src/activities/framework/index.js';
import { runSession } from '../../src/flow/sessionFlow.js';

const T0 = Date.parse('2026-12-03T10:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const dayAt = (id, beatMs, userId = 'P001') => { const r = newFlowRecord({ id, userId, mode: 'regular', now: new Date(beatMs), plan: [{ activityId: 'voice_reaction', name: 'x' }] }); r.data.heartbeatAt = iso(beatMs); return r; };
const checkpoint = (id, dayId) => ({ id, userId: 'P001', activityId: 'voice_reaction', sessionId: `s-${id}`, kind: 'session', mode: 'regular', recordedAt: iso(T0), partial: true, completedTrials: 1,
  data: { status: 'in_progress', units: [{ id: 'u1', tags: ['HIT'] }], raw: [], presented: [], flow: { dailySessionId: dayId, order: 1 } } });

// a fake Web Locks: exclusive, ifAvailable
const fakeLocks = () => {
  const held = new Set();
  return {
    held,
    request(name, opts, cb) {
      if (held.has(name)) return Promise.resolve(cb(null));
      held.add(name);
      return Promise.resolve(cb({ name })).finally(() => held.delete(name));
    },
    async query() { return { held: [...held].map((name) => ({ name })) }; },
  };
};

describe('config', () => {
  it('the thresholds live in config: heartbeat 10 s, stale after 30 s, Korean message', () => {
    expect(LIVENESS.heartbeatIntervalMs).toBe(10000); expect(LIVENESS.staleAfterMs).toBe(30000);
    expect(LIVENESS.blockedMessage).toBe('다른 창에서 진행 중이에요');
  });
});

describe('heartbeat freshness', () => {
  it('fresh under the threshold, stale at or over it; no heartbeat falls back to the start time (an older record)', () => {
    expect(heartbeatFresh(dayAt('A', T0), T0 + 29999)).toBe(true);
    expect(heartbeatFresh(dayAt('A', T0), T0 + 30000)).toBe(false);
    const old = dayAt('B', T0); delete old.data.heartbeatAt; old.data.startedAt = iso(T0 - 3600000);
    expect(heartbeatFresh(old, T0)).toBe(false);
    expect(heartbeatFresh({ data: {} }, T0)).toBe(false);
  });
});

describe('recovery never touches a live day', () => {
  const setup = async () => {
    const storage = createMemoryStorage();
    await storage.saveRecord(dayAt('LIVE', T0 - 5000)); await storage.saveRecord(checkpoint('rec-live', 'LIVE'));
    await storage.saveRecord(dayAt('STALE', T0 - 120000)); await storage.saveRecord(checkpoint('rec-stale', 'STALE'));
    return storage;
  };
  const status = async (storage, id) => (await storage.getRecords({ ids: [id] }))[0].data.status;
  it('a fresh heartbeat protects the day and its session checkpoint; a stale one is interrupted with its checkpoint', async () => {
    const storage = await setup();
    const n = await recoverAbandoned(storage, 'P001', 'regular', { now: new Date(T0), isLive: makeIsLive({ nowMs: T0 }) });
    expect(n).toBe(2);
    expect([await status(storage, 'LIVE'), await status(storage, 'rec-live')]).toEqual(['in_progress', 'in_progress']);
    expect([await status(storage, 'STALE'), await status(storage, 'rec-stale')]).toEqual(['interrupted', 'interrupted']);
    expect((await storage.getRecords({ ids: ['STALE'] }))[0].data.interruptedReason).toBe('tab_closed_or_crashed');
  });
  it('a held lock protects even a stale heartbeat (a throttled background tab); without it the stale day is interrupted', async () => {
    const storage = await setup();
    expect(await recoverAbandoned(storage, 'P001', 'regular', { isLive: makeIsLive({ nowMs: T0, othersHoldLock: true }) })).toBe(0);
    expect(await status(storage, 'STALE')).toBe('in_progress');
    expect(await recoverAbandoned(storage, 'P001', 'regular', { isLive: makeIsLive({ nowMs: T0, othersHoldLock: false }) })).toBe(2);
    expect(await status(storage, 'STALE')).toBe('interrupted');
  });
  it('without isLive the old behaviour is kept (everything unfinished is interrupted)', async () => {
    const storage = await setup();
    expect(await recoverAbandoned(storage, 'P001', 'regular')).toBe(4);
  });
});

describe('the day lock', () => {
  it('the second taker is refused until the first releases; the query shows who holds it', async () => {
    const locks = fakeLocks(); const name = lockNameOf('P001');
    expect(name).toBe('audhat-day:P001');
    const a = await tryAcquireDayLock(locks, name);
    expect(a).toMatchObject({ ok: true, supported: true });
    expect(await dayLockHeld(locks, name)).toBe(true);
    const b = await tryAcquireDayLock(locks, name);
    expect(b.ok).toBe(false);
    a.release(); await new Promise((r) => setTimeout(r, 0));
    expect(await dayLockHeld(locks, name)).toBe(false);
    expect((await tryAcquireDayLock(locks, name)).ok).toBe(true);
  });
  it('another participant has its own lock; no Web Locks = ok and nothing held (the heartbeat decides)', async () => {
    const locks = fakeLocks();
    await tryAcquireDayLock(locks, lockNameOf('P001'));
    expect((await tryAcquireDayLock(locks, lockNameOf('P002'))).ok).toBe(true);
    expect(await tryAcquireDayLock(null, 'x')).toMatchObject({ ok: true, supported: false });
    expect(await dayLockHeld(null, 'x')).toBe(false);
  });
});

describe('the running day writes the heartbeat; a normal single-tab flow is unchanged', () => {
  const tinyActivity = { id: 'voice_reaction', blockCount: () => 1, async runBlock(ctx) { await ctx.runProblem('p0', async () => {}); ctx.recorder.addUnit({ id: 'u0', tags: ['HIT'], measures: { rt_ms: 400 }, attrs: {} }); ctx.completeTrial(); } };
  it('a tick stamps data.heartbeatAt on the stored day while it is in progress; the timer is cleared at the end; the day ends completed', async () => {
    const storage = createMemoryStorage();
    let tick = null; let cleared = false; let clockMs = T0;
    const timers = { set: (fn) => { tick = fn; return 7; }, clear: (id) => { cleared = id === 7; } };
    let beatSeen = null;
    const out = await runSession({
      mode: 'regular', userId: 'P001', entries: [{ activityId: 'voice_reaction' }], preference: { todays: ['voice_reaction'], chosen: 'voice_reaction' }, storage, nameOf: () => 'x',
      prepare: async () => ({ volume: { blocks: 1, itemsPerBlock: 1 }, estimatedSeconds: 60 }), rng: () => 0, newId: () => 'FLOWHB', now: () => new Date(clockMs), heartbeatMs: 10000, timers,
      ui: { showActivityStart: async () => {}, showBlockEnd: async () => { clockMs = T0 + 12000; tick(); await new Promise((r) => setTimeout(r, 5)); beatSeen = (await storage.getRecords({ ids: ['FLOWHB'] }))[0].data.heartbeatAt; },
        askParticipation: async () => 4, askDailyEvaluation: async () => 'ok', showResultsReady: async () => {}, showResults: async () => {}, showActivityError: async () => {} },
      runEntry: async (entry, prepared, hooks) => runActivity({ activity: tinyActivity, services: { clock: { now: () => 1000 }, storage, ui: { blockEnd: hooks.blockEnd } }, identity: { userId: 'P001', mode: 'regular' }, signal: hooks.signal, extraData: hooks.extraData, captureFailure: true }),
    });
    expect(out.status).toBe('completed');
    expect(beatSeen).toBe(iso(T0 + 12000));
    expect(cleared).toBe(true);
    const [flow] = await storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.status).toBe('completed');
  });
  it('heartbeatMs 0 (test / demo / check) starts no timer', async () => {
    let started = false;
    const storage = createMemoryStorage();
    await runSession({ mode: 'test', userId: 'TEST', entries: [{ activityId: 'voice_reaction' }], storage, nameOf: () => 'x', prepare: async () => ({ volume: { blocks: 1, itemsPerBlock: 1 }, estimatedSeconds: 60 }), rng: () => 0, newId: () => 'F2',
      heartbeatMs: 0, timers: { set: () => { started = true; return 1; }, clear() {} },
      ui: { showActivityStart: async () => {}, showBlockEnd: async () => {}, askParticipation: async () => 4, showResults: async () => {}, showResultsReady: async () => {}, askDailyEvaluation: async () => '' },
      runEntry: async (e, p, hooks) => runActivity({ activity: tinyActivity, services: { clock: { now: () => 1000 }, storage, ui: { blockEnd: hooks.blockEnd } }, identity: { userId: 'TEST', mode: 'test' }, signal: hooks.signal, extraData: hooks.extraData, captureFailure: true }) });
    expect(started).toBe(false);
  });
});
