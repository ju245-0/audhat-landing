// M2 of the resume bundle: the pure rules of src/flow/resume.js (planRestore, supersededSessionIds, dropSuperseded, foldDays, foldRecords).
import { describe, expect, it } from 'vitest';
import { createAudioPlayback, runActivity } from '../../src/activities/framework/index.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { dropSuperseded, foldDays, foldRecords, planRestore, supersededSessionIds } from '../../src/flow/resume.js';
import { fakeAudioContext, fakeClock, fakeTarget } from '../activities/fakes.js';

const VOLUME = { blocks: 3, itemsPerBlock: 2 };
const problem = (ctx, id) => ctx.runProblem(id, async () => {
  ctx.recorder.addUnit({ id: `${id}:k0`, tags: ['HIT'], measures: { rt_ms: 400 }, attrs: { trialId: id } });
  ctx.recorder.addRaw({ type: 'trial', trialId: id }); ctx.recorder.addPresented({ trialId: id, clipId: `c-${id}` }); ctx.completeTrial();
});
const fake = (hook) => ({
  id: 'instruction_key', blockCount: () => 3,
  async load(ctx) { ctx.recorder.set('sessionSeed', 7); },
  async practice(ctx) { await hook?.(ctx, -1, 0); await problem(ctx, 'practice1'); },
  async runBlock(ctx, b) { for (let j = 1; j <= 2; j += 1) { await hook?.(ctx, b, j); await problem(ctx, `b${b + 1}t${j}`); } },
});
/** a real S1 produced by the runner: cut off (aborted) where `stopAt(b, j)` says (b = -1: in the practice) */
async function cutOff(stopAt, { stimulusSetVersion = 'v1' } = {}) {
  const stop = new AbortController(); const storage = createMemoryStorage();
  const services = { clock: fakeClock(1000), audio: createAudioPlayback({ audioContext: fakeAudioContext() }), storage, ui: {}, doc: fakeTarget({ visibilityState: 'visible' }), win: fakeTarget() };
  const out = await runActivity({ activity: fake((ctx, b, j) => { if (stopAt(b, j)) stop.abort(); }), services, identity: { userId: 'P1', mode: 'regular' }, volume: VOLUME, stimulusSetVersion, signal: stop.signal });
  return { ...out.record, id: out.recordId };
}

describe('planRestore', () => {
  it('cut off in block 2: copies the practice + block 1 exactly, replaces block 2 (copy + replaced = everything S1 held)', async () => {
    const s1 = await cutOff((b, j) => b === 1 && j === 2);
    const plan = planRestore(s1, { stimulusSetVersion: 'v1' });
    expect(plan).toMatchObject({ ok: true, fromScratch: false, fromBlock: 2, skipPractice: true, seed: 7, volume: VOLUME, of: s1.sessionId });
    expect(plan.restore.units.map((u) => u.id)).toEqual(['practice1:k0', 'b1t1:k0', 'b1t2:k0']);
    expect(plan.restore.completedTrials).toBe(3);
    expect(plan.supersededTrialIds).toEqual(['b2t1', 'b2t2']); // the problem that was just starting counts too
    expect(plan.supersededCounts).toEqual({ units: 1, raw: 1, presented: 1 });
    expect(plan.restore.units.length + plan.supersededCounts.units).toBe(s1.data.units.length);
    expect(plan.restore.raw.length + plan.supersededCounts.raw).toBe(s1.data.raw.length);
    expect(plan.restore.presented.length + plan.supersededCounts.presented).toBe(s1.data.presented.length);
    expect(plan.restorePoints).toHaveLength(2); // the points up to the end of block 1
    expect(plan.restore.units).not.toBe(s1.data.units); // a copy: S1 is never touched
  });
  it('cut off in block 1 (a single-block activity is the same): the practice is kept, block 1 starts over', async () => {
    const s1 = await cutOff((b, j) => b === 0 && j === 2);
    const plan = planRestore(s1, { stimulusSetVersion: 'v1' });
    expect(plan).toMatchObject({ ok: true, fromScratch: false, fromBlock: 1, skipPractice: true, restorePoints: [] });
    expect(plan.restore.units.map((u) => u.id)).toEqual(['practice1:k0']);
    expect(plan.supersededTrialIds).toEqual(['b1t1', 'b1t2']);
  });
  it('cut off during the practice: from scratch, S1 is replaced entirely (same seed / volume / settings)', async () => {
    const s1 = await cutOff((b) => b === -1);
    const plan = planRestore(s1, { stimulusSetVersion: 'v1' });
    expect(plan).toMatchObject({ ok: true, fromScratch: true, fromBlock: 1, restore: null, skipPractice: false, seed: 7 });
    expect(plan.supersededCounts).toEqual({ units: s1.data.units.length, raw: s1.data.raw.length, presented: s1.data.presented.length });
  });
  it('all blocks were done (cut off after the last block): nothing to run again', async () => {
    const s1 = await cutOff((b, j) => b === 2 && j === 2);
    expect(planRestore(s1, { stimulusSetVersion: 'v1' }).fromBlock).toBe(3);
    const done = { ...s1, data: { ...s1.data, resumeState: { ...s1.data.resumeState, blocksCompleted: 3, currentBlock: 0, restorePoints: [...s1.data.resumeState.restorePoints, s1.data.resumeState.restorePoints[2]] } } };
    expect(planRestore(done, { stimulusSetVersion: 'v1' })).toMatchObject({ ok: true, fromBlock: 4, supersededTrialIds: [] });
  });
  it('the noise counter starts after every noise the cut-off session already made (a new noise at every playback)', async () => {
    const s1 = await cutOff((b, j) => b === 1 && j === 2);
    s1.data.raw.push({ type: 'noise', trialId: 'x' }, { type: 'noise', trialId: 'y' });
    expect(planRestore(s1, { stimulusSetVersion: 'v1' }).noiseStart).toBe(2);
  });
  it('refuses what cannot be continued, with the reason; the whole S1 is then replaced', async () => {
    const s1 = await cutOff((b, j) => b === 1 && j === 2);
    const bad = (mutate) => { const c = structuredClone(s1); mutate(c); return planRestore(c, { stimulusSetVersion: 'v1' }); };
    expect(bad((c) => { delete c.data.resumeState; })).toMatchObject({ ok: false, fallback: 'no_resume_state', supersededCounts: { units: 4 } }); // an old record
    expect(bad((c) => { delete c.data.volume; }).fallback).toBe('no_volume');
    expect(bad((c) => { delete c.data.sessionSeed; }).fallback).toBe('no_seed');
    expect(bad((c) => { delete c.data.settings; }).fallback).toBe('no_settings');
    expect(planRestore(s1, { stimulusSetVersion: 'v2' }).fallback).toBe('stimulus_set_changed');
    expect(bad((c) => { c.data.resumeState.restorePoints[1].units = 99; }).fallback).toBe('inconsistent_state');
    expect(bad((c) => { c.data.resumeState.restorePoints[1].units = 0; }).fallback).toBe('inconsistent_state'); // counts must not shrink
    expect(bad((c) => { c.data.resumeState.blockCount = 5; }).fallback).toBe('inconsistent_state');
    expect(planRestore(null).ok).toBe(false);
  });
  it('the cut is by count, so it holds for every activity\'s trial ids and unit shapes (8 activities)', () => {
    const shapes = {
      voice_reaction: ['p1', 'p2', 'p3', 'p4'], instruction_key: ['b1t1', 'b1t2', 'b2t1', 'b2t2'], cheongbaek_flags: ['b1', 'b2', 'b3', 'b4'], shape_direction_switch: ['b1', 'b2', 'b3', 'b4'],
      song_word: ['s1', 's2', 's3', 's4'], dictation: ['b1t1', 'b1t2', 'b2t1', 'b2t2'], recall_answer: ['b1s1:story', 'b1s1q1', 'b1s1q2', 'b2s1:story', 'b2s1q1', 'b2s1q2'], listening_in_noise: ['b1s1:story', 'b1s1q1', 'b1s1q2', 'b2s1:story', 'b2s1q1', 'b2s1q2'],
    };
    for (const [activityId, ids] of Object.entries(shapes)) {
      const half = ids.length / 2;
      const mk = (list) => list.flatMap((id) => [{ id: `${id}:a`, attrs: { trialId: id } }, { id: `${id}:b`, attrs: { trialId: id } }]);
      const units = mk(ids); const raw = ids.map((id) => ({ type: 'trial', trialId: id })); const presented = ids.map((id) => ({ trialId: id, clipId: id }));
      const s1 = { kind: 'session', activityId, sessionId: `S-${activityId}`, stimulusSetVersion: 'v', data: { sessionSeed: 3, settings: {}, volume: { blocks: 2, itemsPerBlock: 1 }, units, raw, presented, resumeState: { version: 1, blockCount: 2, currentBlock: 2, blocksCompleted: 1,
        restorePoints: [{ units: 0, raw: 0, presented: 0, completedTrials: 0 }, { units: half * 2, raw: half, presented: half, completedTrials: half }], practiceTrialIds: [], blockTrialIds: { 1: ids.slice(0, half), 2: ids.slice(half) } } } };
      const plan = planRestore(s1, { stimulusSetVersion: 'v' });
      expect(plan.ok, activityId).toBe(true);
      expect([...plan.restore.units, ...units.slice(plan.restore.units.length)].map((u) => u.id), activityId).toEqual(units.map((u) => u.id));
      expect(plan.restore.units.length + plan.supersededCounts.units, activityId).toBe(units.length);
      expect(plan.supersededTrialIds, activityId).toEqual(ids.slice(half));
      expect(plan.restore.units.every((u) => ids.slice(0, half).includes(u.attrs.trialId)), activityId).toBe(true);
    }
  });
});

const sess = (sessionId, of = null, resumedAt = null) => ({ kind: 'session', sessionId, id: `rec-${sessionId}`, data: of ? { resume: { of, resumedAt } } : {} });
describe('supersededSessionIds / dropSuperseded', () => {
  it('a continued session is replaced by its continuation; a chain S1 <- S2 <- S3 leaves only S3', () => {
    const records = [sess('S1'), sess('S2', 'S1', '2026-12-10T01:00'), sess('S3', 'S2', '2026-12-10T02:00'), sess('S9')];
    expect([...supersededSessionIds(records)].sort()).toEqual(['S1', 'S2']);
    expect(dropSuperseded(records).map((r) => r.sessionId)).toEqual(['S3', 'S9']);
    expect(records).toHaveLength(4); // nothing is removed from the input
  });
  it('two tabs / devices continue the same S1: only the one that resumed first counts; what continued the loser is out too', () => {
    const records = [sess('S1'), sess('A', 'S1', '2026-12-10T01:00'), sess('B', 'S1', '2026-12-10T01:05'), sess('B2', 'B', '2026-12-10T02:00')];
    expect([...supersededSessionIds(records)].sort()).toEqual(['B', 'B2', 'S1']);
    expect(dropSuperseded(records).map((r) => r.sessionId)).toEqual(['A']);
  });
  it('without any continuation the same array is returned; non-session records pass through', () => {
    const records = [sess('S1'), { kind: 'flow', id: 'F1', data: {} }];
    expect(dropSuperseded(records)).toBe(records);
    expect(dropSuperseded([...records, sess('S2', 'S1')]).map((r) => r.id)).toEqual(['F1', 'rec-S2']);
  });
});

const flow = (id, startedAt, extra = {}, plan = []) => ({ kind: 'flow', id, sessionId: id, data: { day: '2026-12-10', startedAt, status: 'in_progress', plan, ...extra } });
describe('foldDays / foldRecords', () => {
  it('a chain F1 -> F2 -> F3 becomes ONE day: the id and start of the first, the status / plan of the last', () => {
    const f1 = flow('F1', '2026-12-10T01:00', { status: 'interrupted' }, [{ order: 1, status: 'completed' }]);
    const f2 = flow('F2', '2026-12-10T02:00', { status: 'interrupted', continues: 'F1', rootId: 'F1' }, [{ order: 1, status: 'completed' }]);
    const f3 = flow('F3', '2026-12-10T03:00', { status: 'completed', continues: 'F2', rootId: 'F1', dailyEvaluation: { text: 'x' } }, [{ order: 1, status: 'completed' }, { order: 2, status: 'completed' }]);
    const other = flow('G1', '2026-12-11T01:00', { status: 'completed', day: '2026-12-11' });
    const out = foldDays([f1, other, f3, f2, { kind: 'session', id: 'x' }]);
    expect(out.map((r) => r.id)).toEqual(['F1', 'G1', 'x']);
    expect(out[0].data).toMatchObject({ status: 'completed', startedAt: '2026-12-10T01:00', rootId: 'F1', chainIds: ['F1', 'F2', 'F3'] });
    expect(out[0].data.plan).toHaveLength(2);
    expect(out[1]).toBe(other);
  });
  it('a day without a chain is returned as is', () => {
    const f = flow('F1', '2026-12-10T01:00');
    expect(foldDays([f])[0]).toBe(f);
  });
  it('foldRecords = fold the days AND drop the superseded sessions (what every reader starts with)', () => {
    const out = foldRecords([flow('F1', 'a'), flow('F2', 'b', { continues: 'F1', rootId: 'F1' }), sess('S1'), sess('S2', 'S1')]);
    expect(out.map((r) => r.id)).toEqual(['F1', 'rec-S2']);
  });
});
