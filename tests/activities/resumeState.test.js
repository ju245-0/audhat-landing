// M1 of the resume bundle: the runner writes data.volume / data.clockOrigin / data.resumeState into every regular-mode session record
// (checkpoints, final and forced records), and saves one checkpoint right after the activity was loaded.
import { describe, expect, it } from 'vitest';
import { createAudioPlayback, runActivity } from '../../src/activities/framework/index.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { fakeAudioContext, fakeClock, fakeTarget } from './fakes.js';

const make = (mode = 'regular') => {
  const doc = fakeTarget({ visibilityState: 'visible' }); const win = fakeTarget(); const clock = fakeClock(1000);
  const storage = createMemoryStorage();
  return { doc, win, clock, storage, services: { clock, audio: createAudioPlayback({ audioContext: fakeAudioContext() }), storage, ui: {}, doc, win }, identity: { userId: 'P001', mode } };
};
const VOLUME = { blocks: 3, itemsPerBlock: 2 };
/** 1 practice problem, then 3 blocks of 2 problems each; every problem makes one unit, one raw event, one presented clip and one completed trial. */
const fake = (hook) => ({
  id: 'instruction_key', blockCount: () => 3,
  async load(ctx) { ctx.recorder.set('sessionSeed', 7); },
  async practice(ctx) { await problem(ctx, 'practice1'); },
  async runBlock(ctx, b) { for (let j = 1; j <= 2; j += 1) { await hook?.(ctx, b, j); await problem(ctx, `b${b + 1}t${j}`); } },
});
const problem = (ctx, id) => ctx.runProblem(id, async () => {
  ctx.recorder.addUnit({ id: `${id}:k0`, tags: ['HIT'], measures: { rt_ms: 400 }, attrs: { trialId: id } });
  ctx.recorder.addRaw({ type: 'trial', trialId: id }); ctx.recorder.addPresented({ trialId: id, clipId: `c-${id}` }); ctx.completeTrial();
});
const sessions = async (m) => m.storage.getRecords({ kind: 'session' });

describe('resumeState (regular mode)', () => {
  it('saves a checkpoint right after load: nothing is recorded yet, currentBlock 0, the volume and the clock origin are there', async () => {
    const m = make(); const seen = [];
    const original = m.storage.saveRecord.bind(m.storage);
    m.storage.saveRecord = async (r) => { seen.push({ status: r.data.status, why: r.data.checkpointReason, rs: r.data.resumeState }); return original(r); };
    await runActivity({ activity: fake(), services: m.services, identity: m.identity, volume: VOLUME });
    expect(seen[0]).toMatchObject({ status: 'in_progress', why: 'loaded' });
    expect(seen[0].rs).toMatchObject({ version: 1, blockCount: 3, currentBlock: 0, blocksCompleted: 0, restorePoints: [], practiceTrialIds: [], blockTrialIds: {} });
    expect(seen.map((s) => s.why)).toEqual(['loaded', 'block_end', 'block_end', 'block_end', undefined]);
    const [rec] = await sessions(m);
    expect(rec.data.volume).toEqual(VOLUME);
    expect(rec.data.clockOrigin === null || typeof rec.data.clockOrigin === 'number').toBe(true);
  });

  it('a checkpoint in the middle of block 2 says: block 2 running, block 1 completed, with the counts at the start of block 1 and the end of block 1', async () => {
    const m = make(); let stored = null;
    await runActivity({
      activity: fake(async (ctx, b, j) => { if (b === 1 && j === 2) { m.win.dispatch({ type: 'pagehide' }); await new Promise((r) => setTimeout(r, 5)); stored = (await sessions(m))[0]; } }),
      services: m.services, identity: m.identity, volume: VOLUME,
    });
    const rs = stored.data.resumeState;
    expect(rs).toMatchObject({ currentBlock: 2, blocksCompleted: 1, blockCount: 3 });
    expect(rs.restorePoints).toEqual([
      { units: 1, raw: 1, presented: 1, completedTrials: 1 }, // [0] block 1 started: only the practice problem is recorded
      { units: 3, raw: 3, presented: 3, completedTrials: 3 }, // [1] block 1 ended
    ]);
    expect(rs.practiceTrialIds).toEqual(['practice1']);
    expect(rs.blockTrialIds).toEqual({ 1: ['b1t1', 'b1t2'], 2: ['b2t1'] });
    expect(stored.data.status).toBe('in_progress');
    expect(stored.data.units.map((u) => u.id)).toEqual(['practice1:k0', 'b1t1:k0', 'b1t2:k0', 'b2t1:k0']);
  });

  it('the final record of a finished session has every restore point; an aborted one keeps where it stopped', async () => {
    const done = make();
    const out = await runActivity({ activity: fake(), services: done.services, identity: done.identity, volume: VOLUME });
    expect(out.record.data.resumeState).toMatchObject({ currentBlock: 0, blocksCompleted: 3, blockCount: 3 });
    expect(out.record.data.resumeState.restorePoints.map((p) => p.completedTrials)).toEqual([1, 3, 5, 7]);
    const cut = make(); const stop = new AbortController();
    const res = await runActivity({ activity: fake((ctx, b, j) => { if (b === 1 && j === 2) stop.abort(); }), services: cut.services, identity: cut.identity, volume: VOLUME, signal: stop.signal });
    expect(res.aborted).toBe(true);
    expect(res.record.data.resumeState).toMatchObject({ currentBlock: 2, blocksCompleted: 1 });
    expect(res.record.data.status).toBe('aborted'); expect(res.record.partial).toBe(true);
  });

  it('without a volume (test / demo / check, old callers) nothing new is written and there is no "loaded" checkpoint', async () => {
    const m = make(); const why = [];
    const original = m.storage.saveRecord.bind(m.storage);
    m.storage.saveRecord = async (r) => { why.push(r.data.checkpointReason); return original(r); };
    const out = await runActivity({ activity: fake(), services: m.services, identity: m.identity });
    expect(why).not.toContain('loaded');
    expect(out.record.data.resumeState).toBeUndefined(); expect(out.record.data.volume).toBeUndefined();
  });
});
