// Raw events for the report: page away (with length), unload marker, input-method fallback; crash-safety checkpoints; leave guard; Num Lock notice.
import { describe, expect, it } from 'vitest';
import { createAudioPlayback, runActivity } from '../../src/activities/framework/index.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { installLeaveGuard } from '../../src/ui/leaveGuard.js';
import { NUMLOCK_NOTICE, installNumLockNotice, numLockOffEvidence } from '../../src/ui/numLockNotice.js';
import { fakeAudioContext, fakeClock, fakeTarget } from './fakes.js';

const make = (mode = 'regular') => {
  const doc = fakeTarget({ visibilityState: 'visible' }); const win = fakeTarget(); const clock = fakeClock(1000);
  const storage = createMemoryStorage();
  return { doc, win, clock, storage, services: { clock, audio: createAudioPlayback({ audioContext: fakeAudioContext() }), storage, ui: {}, doc, win }, identity: { userId: 'P001', mode } };
};
const oneProblem = (hook) => ({
  id: 'voice_reaction', blockCount: () => 2,
  async runBlock(ctx, b) {
    await ctx.runProblem(`p${b}`, async () => { await hook?.(ctx, b); ctx.recorder.addUnit({ id: `u${b}`, tags: ['HIT'], measures: { rt_ms: 400 }, attrs: {} }); ctx.completeTrial(); });
  },
});

describe('page away events (all modes, any screen)', () => {
  it('hidden then visible: one pageAway with the reason, start and the length away; a blur + hidden is ONE absence reported as hidden', async () => {
    const m = make('test');
    const { record } = await runActivity({ activity: oneProblem(async (ctx, b) => {
      if (b !== 0) return;
      m.doc.visibilityState = 'hidden'; m.doc.dispatch({ type: 'visibilitychange' }); m.win.dispatch({ type: 'blur' });
      m.clock.advance(2500);
      m.doc.visibilityState = 'visible'; m.doc.dispatch({ type: 'visibilitychange' });
    }), services: m.services, identity: m.identity, captureFailure: true });
    const away = record.data.raw.filter((r) => r.type === 'pageAway');
    expect(away).toHaveLength(1);
    expect(away[0]).toMatchObject({ reason: 'hidden', awayMs: 2500, returned: true, trialId: 'p0' });
    expect(record.data.eventLog).toBe('v1');
  });
  it('blur then focus (window only) is an absence with reason blur', async () => {
    const m = make('test');
    const { record } = await runActivity({ activity: oneProblem(async (ctx, b) => { if (b === 1) { m.win.dispatch({ type: 'blur' }); m.clock.advance(700); m.win.dispatch({ type: 'focus' }); } }), services: m.services, identity: m.identity });
    expect(record.data.raw.filter((r) => r.type === 'pageAway')).toEqual([expect.objectContaining({ reason: 'blur', awayMs: 700, returned: true, trialId: 'p1' })]);
  });
  it('an absence that never ends is written when the activity ends (returned: false, no length)', async () => {
    const m = make('test');
    const { record } = await runActivity({ activity: oneProblem(async (ctx, b) => { if (b === 1) m.win.dispatch({ type: 'blur' }); }), services: m.services, identity: m.identity });
    expect(record.data.raw.filter((r) => r.type === 'pageAway')).toEqual([expect.objectContaining({ returned: false, awayMs: null })]);
  });
  it('pagehide writes an unload marker with the trial; the listeners are removed afterwards', async () => {
    const m = make('test');
    const { record } = await runActivity({ activity: oneProblem(async (ctx, b) => { if (b === 1) m.win.dispatch({ type: 'pagehide' }); }), services: m.services, identity: m.identity });
    expect(record.data.raw.filter((r) => r.type === 'unload')).toEqual([expect.objectContaining({ trialId: 'p1' })]);
    expect([m.win.count('pagehide'), m.win.count('focus'), m.win.count('blur'), m.doc.count('visibilitychange')]).toEqual([0, 0, 0, 0]);
  });
  it('no device or browser fingerprint is added by these events', async () => {
    const m = make('test');
    const { record } = await runActivity({ activity: oneProblem(async (ctx, b) => { if (b === 0) { m.win.dispatch({ type: 'blur' }); m.win.dispatch({ type: 'focus' }); m.win.dispatch({ type: 'pagehide' }); } }), services: m.services, identity: m.identity });
    const allowed = ['type', 'reason', 'startMs', 'awayMs', 'returned', 'atMs', 'trialId'];
    const events = record.data.raw.filter((x) => ['pageAway', 'unload'].includes(x.type));
    expect(events.length).toBeGreaterThan(0);
    for (const r of events) expect(Object.keys(r).every((k) => allowed.includes(k))).toBe(true);
    expect(JSON.stringify(record.data.raw)).not.toMatch(/userAgent|navigator|screen|platform/);
  });
});

describe('crash safety (regular mode): checkpoints and the final record share one id', () => {
  it('a checkpoint is saved at every block end as in_progress (never final); the final record replaces it', async () => {
    const m = make();
    const seen = [];
    const original = m.storage.saveRecord.bind(m.storage);
    m.storage.saveRecord = async (r) => { seen.push([r.id, r.data.status, r.completedTrials]); return original(r); };
    const out = await runActivity({ activity: oneProblem(), services: m.services, identity: m.identity });
    expect(seen.map((s) => s[1])).toEqual(['in_progress', 'in_progress', 'completed']);
    expect(new Set(seen.map((s) => s[0])).size).toBe(1);
    expect(seen.map((s) => s[2])).toEqual([1, 2, 2]);
    expect((await m.storage.getRecords({ kind: 'session' }))).toHaveLength(1);
    expect(out.recordId).toBe(seen[0][0]);
  });
  it('closing the page mid-activity (hidden / pagehide) leaves the trials so far as an in_progress record', async () => {
    const m = make();
    let stored = null;
    await runActivity({ activity: oneProblem(async (ctx, b) => { if (b === 1) { m.win.dispatch({ type: 'pagehide' }); await new Promise((r) => setTimeout(r, 5)); stored = (await m.storage.getRecords({ kind: 'session' }))[0]; } }), services: m.services, identity: m.identity });
    expect(stored.data.status).toBe('in_progress'); expect(stored.partial).toBe(true);
    expect(stored.data.units.map((u) => u.id)).toEqual(['u0']);
    expect(stored.data.raw.some((r) => r.type === 'unload')).toBe(true);
  });
  it('test / demo / check modes keep no checkpoint records', async () => {
    for (const mode of ['test', 'demo', 'check']) {
      const m = make(mode); const statuses = [];
      const original = m.storage.saveRecord.bind(m.storage);
      m.storage.saveRecord = async (r) => { statuses.push(r.data.status); return original(r); };
      await runActivity({ activity: oneProblem(), services: m.services, identity: m.identity });
      expect(statuses, mode).toEqual(['completed']);
    }
  });
  it('처음으로 (shouldSave false) removes the checkpoint instead of leaving an in-progress record', async () => {
    const m = make();
    await runActivity({ activity: oneProblem(), services: m.services, identity: m.identity, shouldSave: () => false });
    expect(await m.storage.getRecords({ kind: 'session' })).toHaveLength(0);
  });
});

describe('leave guard', () => {
  it('asks the browser prompt only while busy', () => {
    const win = fakeTarget(); let busy = false;
    const guard = installLeaveGuard({ win, isBusy: () => busy });
    const ev = () => ({ type: 'beforeunload', defaultPrevented: false, returnValue: undefined, preventDefault() { this.defaultPrevented = true; } });
    const idle = ev(); win.dispatch(idle);
    expect(idle.defaultPrevented).toBe(false);
    busy = true; const running = ev(); win.dispatch(running);
    expect(running.defaultPrevented).toBe(true); expect(running.returnValue).toBe('');
    guard.stop(); expect(win.count('beforeunload')).toBe(0);
  });
});

describe('Num Lock notice', () => {
  const key = (code, k, numLock) => ({ type: 'keydown', code, key: k, getModifierState: (n) => (n === 'NumLock' ? numLock : false) });
  it('only a keypad digit that did not produce a digit proves Num Lock is off', () => {
    expect(numLockOffEvidence(key('Numpad4', 'ArrowLeft', false))).toBe(true);
    expect(numLockOffEvidence(key('Numpad5', 'Clear', false))).toBe(true);
    expect(numLockOffEvidence(key('Numpad4', '4', true))).toBe(false);
    expect(numLockOffEvidence(key('Digit4', '4', false))).toBe(false); // a laptop top row never triggers it
    expect(numLockOffEvidence(key('Numpad4', 'ArrowLeft', true))).toBe(false); // the state says on: not evidence
    expect(numLockOffEvidence({ code: 'Numpad4', key: 'ArrowLeft' })).toBe(false); // no getModifierState: unknown
  });
  it('shows once per activity, only while an activity runs; reset allows it again', () => {
    const win = fakeTarget(); let active = false; const shown = [];
    const n = installNumLockNotice({ win, isActive: () => active, show: (t) => shown.push(t) });
    win.dispatch(key('Numpad4', 'ArrowLeft', false)); expect(shown).toEqual([]);
    active = true; win.dispatch(key('Numpad4', 'ArrowLeft', false)); win.dispatch(key('Numpad1', 'End', false));
    expect(shown).toEqual([NUMLOCK_NOTICE]);
    n.reset(); win.dispatch(key('Numpad2', 'ArrowDown', false)); expect(shown).toHaveLength(2);
    n.stop(); expect(win.count('keydown')).toBe(0);
  });
});
