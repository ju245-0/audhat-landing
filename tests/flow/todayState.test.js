// The three states of the 오늘의 활동 screen (pure rule) and continuing an interrupted day: a NEW day record that points at the interrupted one (completed rows kept).
import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../../src/storage/index.js';
import { INTERRUPTED_REASON, USER_ABORT_REASON, recoverAbandoned, todayState } from '../../src/flow/flowRecords.js';
import { runSession } from '../../src/flow/sessionFlow.js';
import { foldDays } from '../../src/flow/resume.js';
import { SessionAbortError } from '../../src/activities/framework/clock.js';

const DAY = '2026-12-10';
const row = (order, activityId, status, sessionId = null) => ({ order, activityId, name: activityId, status, sessionId, participation: null, plannedBlocks: 2, plannedItemsPerBlock: 1 });
const day = (id, status, plan, over = {}) => ({ id, userId: 'P1', activityId: 'daily_flow', sessionId: id, kind: 'flow', recordedAt: `${DAY}T03:00:00.000Z`, mode: 'regular',
  data: { status, startedAt: `${DAY}T03:00:00.000Z`, endedAt: null, mode: 'regular', day: DAY, plan, preference: { todays: plan.map((p) => p.activityId), chosen: plan[0].activityId }, dailyEvaluation: null, resultsViewedAt: null, ...over } });
const cut = (id, plan, over = {}) => day(id, 'interrupted', plan, { interruptedReason: INTERRUPTED_REASON, ...over });

describe('todayState', () => {
  const three = (s1, s2, s3) => [row(1, 'a', s1, s1 === 'completed' ? 'S1' : null), row(2, 'b', s2, s2 === 'aborted' ? 'S2' : null), row(3, 'c', s3)];
  it('nothing recorded today: normal', () => expect(todayState([], DAY)).toEqual({ state: 'normal' }));
  it('a completed day record of today: done (it beats everything else)', () => {
    expect(todayState([day('F1', 'completed', three('completed', 'completed', 'completed'))], DAY).state).toBe('done');
    expect(todayState([cut('F2', three('completed', 'aborted', 'not_run')), day('F1', 'completed', three('completed', 'completed', 'completed'))], DAY).state).toBe('done');
  });
  it('a completed day of ANOTHER day does not count', () => {
    expect(todayState([{ ...day('F1', 'completed', three('completed', 'completed', 'completed')), data: { ...day('F1', 'completed', three('completed', 'completed', 'completed')).data, day: '2026-12-09' } }], DAY).state).toBe('normal');
  });
  it('cut off by a closed tab with an activity cut midway: resume, at the first row not completed (the interrupted one is NOT counted as completed)', () => {
    const r = todayState([cut('F1', three('completed', 'aborted', 'not_run'))], DAY);
    expect(r.state).toBe('resume');
    expect(r.next).toMatchObject({ order: 2, activityId: 'b' });
  });
  it('cut off between activities (some completed, the rest not run): resume at the next one', () => {
    expect(todayState([cut('F1', three('completed', 'not_run', 'not_run'))], DAY).next.order).toBe(2);
  });
  it('a failed activity counts as tried and is skipped; with nothing left the day can still be closed (resume with next = null)', () => {
    expect(todayState([cut('F1', three('completed', 'failed', 'aborted'))], DAY).next.order).toBe(3);
    expect(todayState([cut('F1', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'failed')])], DAY)).toMatchObject({ state: 'resume', next: null });
  });
  it('the 중단 button (interruptedReason user_abort, status aborted or interrupted) is resumable too (decision D1)', () => {
    const user = (status) => day('F1', status, three('completed', 'aborted', 'not_run'), { interruptedReason: USER_ABORT_REASON, abortedBy: 'user' });
    expect(todayState([user('aborted')], DAY)).toMatchObject({ state: 'resume', next: { order: 2 } });
    expect(todayState([user('interrupted')], DAY).state).toBe('resume');
  });
  it('an older record without any reason (made before this rule) is NOT resumable: the list stays as it is', () => {
    expect(todayState([day('F1', 'interrupted', three('completed', 'aborted', 'not_run'))], DAY).state).toBe('normal');
    expect(todayState([day('F1', 'aborted', three('completed', 'aborted', 'not_run'))], DAY).state).toBe('normal');
  });
  it('left before the first activity started (the 중단 button on the first start screen): nothing to resume, normal', () => {
    expect(todayState([day('F1', 'aborted', three('not_run', 'not_run', 'not_run'), { interruptedReason: USER_ABORT_REASON })], DAY).state).toBe('normal');
  });
  it('after a continued day was cut again, the NEWEST day record of the chain decides and is the one handed back (the next one continues IT)', () => {
    const f1 = cut('F1', three('completed', 'aborted', 'not_run'));
    const f2 = day('F2', 'aborted', three('completed', 'aborted', 'not_run'), { interruptedReason: USER_ABORT_REASON, continues: 'F1', rootId: 'F1', startedAt: `${DAY}T05:00:00.000Z` });
    expect(todayState([f1, f2], DAY).record.id).toBe('F2');
  });
  it('closed before anything ran (nothing completed, nothing cut midway): normal', () => {
    expect(todayState([cut('F1', three('not_run', 'not_run', 'not_run'))], DAY).state).toBe('normal');
  });
  it('only the NEWEST day record of the day decides', () => {
    const older = cut('F1', three('completed', 'aborted', 'not_run'));
    const newer = day('F2', 'aborted', three('not_run', 'not_run', 'not_run'), { startedAt: `${DAY}T05:00:00.000Z` });
    expect(todayState([older, newer], DAY).state).toBe('normal');
  });
});

describe('recovery turns a closed tab into the resume state', () => {
  it('an in_progress day with a session checkpoint becomes interrupted; the activity row points at the cut session, the rest is not_run', async () => {
    const storage = createMemoryStorage();
    await storage.saveRecord(day('F1', 'in_progress', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'pending'), row(3, 'c', 'pending')]));
    await storage.saveRecord({ id: 'rec-S2', userId: 'P1', activityId: 'b', sessionId: 'S2', kind: 'session', recordedAt: `${DAY}T03:10:00.000Z`, mode: 'regular', data: { status: 'in_progress', flow: { dailySessionId: 'F1', order: 2 } } });
    await recoverAbandoned(storage, 'P1', 'regular');
    const r = todayState(await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' }), DAY);
    expect(r.state).toBe('resume');
    expect(r.next).toMatchObject({ order: 2, status: 'aborted', sessionId: 'S2' });
    expect(r.record.data.plan.map((p) => p.status)).toEqual(['completed', 'aborted', 'not_run']);
  });
});

describe('runSession with resume (a NEW day record continues the interrupted one)', () => {
  const ui = () => ({ showActivityStart: async () => {}, showBlockEnd: async () => {}, askParticipation: async () => 4, askDailyEvaluation: async () => 'ok', showResultsReady: async () => {}, showResults: async () => {} });
  const run = (storage, old, over = {}) => runSession({
    mode: 'regular', userId: 'P1', storage, resume: old, ui: ui(), entries: old.data.plan.map((p) => ({ activityId: p.activityId, volume: { blocks: 2, itemsPerBlock: 1 } })), nameOf: (id) => id,
    prepare: async (e) => ({ volume: e.volume, estimatedSeconds: 60 }), rng: () => 0, now: () => new Date(Date.UTC(2026, 11, 10, 8, 0, 0)), ...over,
  });
  it('writes a new day record F2 (continues F1, rootId F1): completed rows copied and not run again, the cut one and the rest run, the sessions point at F1; F1 is left as it was', async () => {
    const storage = createMemoryStorage();
    const old = cut('F1', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'aborted', 'S2'), row(3, 'c', 'not_run')]);
    await storage.saveRecord(old);
    const ran = []; const seen = [];
    const out = await run(storage, old, {
      ui: { ...ui(), showActivityStart: async (i) => { seen.push(i.activityId); } },
      runEntry: async (entry, prepared, hooks) => { ran.push([entry.activityId, hooks.extraData.flow, hooks.resumeOf]); return { record: { data: { evaluation: { participation: 3 } } }, aborted: false, sessionId: `N-${entry.activityId}` }; },
    });
    expect(out.status).toBe('completed');
    expect(out.flowId).not.toBe('F1');
    expect(ran).toEqual([['b', { dailySessionId: 'F1', order: 2 }, 'S2'], ['c', { dailySessionId: 'F1', order: 3 }, null]]); // 'a' is not run again; b continues the cut session S2
    expect(seen).toEqual(['b', 'c']);
    const days = await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' });
    expect(days).toHaveLength(2);
    const f1 = days.find((d) => d.id === 'F1'); const f2 = days.find((d) => d.id === out.flowId);
    expect(f1.data).toEqual(old.data); // the interrupted day record is never changed (it may already be on the server)
    const d = f2.data;
    expect(d).toMatchObject({ status: 'completed', continues: 'F1', rootId: 'F1', day: DAY });
    expect(d.interruptedReason).toBeUndefined();
    expect(d.plan.map((p) => [p.status, p.sessionId])).toEqual([['completed', 'S1'], ['completed', 'N-b'], ['completed', 'N-c']]);
    expect(d.plan[1].previousSessionIds).toEqual(['S2']); // the old partial session stays on record
    expect(d.resumes).toHaveLength(1);
    expect(d.resumes[0]).toMatchObject({ fromOrder: 2, of: 'F1' });
    expect(todayState(days, DAY).state).toBe('done'); // back to state 1
    const folded = foldDays(days);
    expect(folded).toHaveLength(1); expect(folded[0]).toMatchObject({ id: 'F1' }); expect(folded[0].data.status).toBe('completed');
  });
  it('left again with 중단: user_abort on the new day record, resumable again (no limit), and the next one continues the newest', async () => {
    const storage = createMemoryStorage();
    const old = cut('F1', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'aborted', 'S2')]);
    await storage.saveRecord(old);
    const out = await run(storage, old, { runEntry: async () => ({ record: { data: {} }, aborted: true, sessionId: 'N' }) });
    expect(out.status).toBe('aborted');
    const days = await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' });
    const state = todayState(days, DAY);
    expect(state.state).toBe('resume');
    expect(state.record.id).toBe(out.flowId);
    expect(state.record.data).toMatchObject({ status: 'aborted', interruptedReason: USER_ABORT_REASON, abortedBy: 'user', continues: 'F1', rootId: 'F1' });
    const out3 = await run(storage, state.record, { runEntry: async (e, p, hooks) => ({ record: { data: { evaluation: { participation: 2 } } }, aborted: false, sessionId: `Z-${hooks.resumeOf}` }) });
    expect(out3.status).toBe('completed');
    const f3 = (await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' })).find((d) => d.id === out3.flowId);
    expect(f3.data).toMatchObject({ continues: out.flowId, rootId: 'F1' });
    expect(f3.data.plan[1].sessionId).toBe('Z-N'); // continues the session N that the second run cut off
    expect(f3.data.plan[1].previousSessionIds).toEqual(['S2', 'N']);
  });
  it('a plain day (no resume) stopped with 중단 is marked user_abort', async () => {
    const storage = createMemoryStorage();
    const out = await runSession({
      mode: 'regular', userId: 'P1', storage, ui: ui(), entries: [{ activityId: 'a' }, { activityId: 'b' }], nameOf: (id) => id,
      prepare: async () => ({ volume: { blocks: 1, itemsPerBlock: 1 }, estimatedSeconds: 60 }), rng: () => 0,
      runEntry: async () => ({ record: { data: {} }, aborted: true, sessionId: 'N' }),
    });
    expect(out.status).toBe('aborted');
    const [d] = await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' });
    expect(d.data).toMatchObject({ status: 'aborted', interruptedReason: USER_ABORT_REASON, abortedBy: 'user' });
    expect(d.data.plan.map((p) => p.status)).toEqual(['aborted', 'not_run']);
  });
  it('an exit while the daily evaluation is asked: every activity is done, the day is cut (not completed) and can be closed later (next = null)', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 11, 10, 12, 0, 0);
    const out = await runSession({
      mode: 'regular', userId: 'P1', storage, now, ui: { ...ui(), askDailyEvaluation: async () => { throw new SessionAbortError('user'); } }, entries: [{ activityId: 'a' }], nameOf: (id) => id,
      prepare: async () => ({ volume: { blocks: 1, itemsPerBlock: 1 }, estimatedSeconds: 60 }), rng: () => 0,
      runEntry: async () => ({ record: { data: { evaluation: { participation: 3 } } }, aborted: false, sessionId: 'N' }),
    });
    expect(out.status).toBe('interrupted');
    const days = await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' });
    expect(days[0].data).toMatchObject({ status: 'interrupted', interruptedReason: USER_ABORT_REASON });
    expect(todayState(days, '2026-12-10')).toMatchObject({ state: 'resume', next: null });
  });
  it('an exit on the results screens (the day is already completed) does not turn the day back into an interrupted one', async () => {
    const storage = createMemoryStorage();
    const now = () => new Date(2026, 11, 10, 12, 0, 0);
    const out = await runSession({
      mode: 'regular', userId: 'P1', storage, now, ui: { ...ui(), showResultsReady: async () => { throw new SessionAbortError('user'); } }, entries: [{ activityId: 'a' }], nameOf: (id) => id,
      prepare: async () => ({ volume: { blocks: 1, itemsPerBlock: 1 }, estimatedSeconds: 60 }), rng: () => 0, useProvisional: true,
      getSettings: () => null,
      runEntry: async () => ({ record: { data: { evaluation: { participation: 3 } } }, aborted: false, sessionId: 'N' }),
    });
    const days = await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' });
    expect(days[0].data.status).toBe('completed');
    expect(out.aborted).toBe(false);
  });
});

describe('recovery of a continued day (the sessions point at the FIRST day record)', () => {
  it('a closed tab during the second run: the continued day record is the one that becomes interrupted, and its activity row points at the cut session', async () => {
    const storage = createMemoryStorage();
    await storage.saveRecord(cut('F1', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'aborted', 'S2'), row(3, 'c', 'not_run')]));
    await storage.saveRecord(day('F2', 'in_progress', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'pending'), row(3, 'c', 'pending')], { continues: 'F1', rootId: 'F1', startedAt: `${DAY}T05:00:00.000Z` }));
    await storage.saveRecord({ id: 'rec-S5', userId: 'P1', activityId: 'b', sessionId: 'S5', kind: 'session', recordedAt: `${DAY}T05:10:00.000Z`, mode: 'regular', data: { status: 'in_progress', flow: { dailySessionId: 'F1', order: 2 } } });
    await recoverAbandoned(storage, 'P1', 'regular');
    const days = await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' });
    const f2 = days.find((d) => d.id === 'F2');
    expect(f2.data).toMatchObject({ status: 'interrupted', interruptedReason: INTERRUPTED_REASON });
    expect(f2.data.plan.map((p) => [p.status, p.sessionId])).toEqual([['completed', 'S1'], ['aborted', 'S5'], ['not_run', null]]);
    expect(days.find((d) => d.id === 'F1').data.status).toBe('interrupted'); // untouched
    expect(todayState(days, DAY).record.id).toBe('F2');
  });
  it('a day that is alive in another tab is protected through its root id', async () => {
    const storage = createMemoryStorage();
    await storage.saveRecord(day('F2', 'in_progress', [row(1, 'a', 'completed', 'S1'), row(2, 'b', 'pending')], { continues: 'F1', rootId: 'F1' }));
    await storage.saveRecord({ id: 'rec-S5', userId: 'P1', activityId: 'b', sessionId: 'S5', kind: 'session', recordedAt: `${DAY}T05:10:00.000Z`, mode: 'regular', data: { status: 'in_progress', flow: { dailySessionId: 'F1', order: 2 } } });
    expect(await recoverAbandoned(storage, 'P1', 'regular', { isLive: () => true })).toBe(0);
    expect((await storage.getRecords({ kind: 'session' }))[0].data.status).toBe('in_progress');
  });
});
