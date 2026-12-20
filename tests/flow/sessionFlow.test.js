import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import texts from '../../src/config/flowTexts.json';
import behaviorsConfig from '../../src/config/flowBehaviors.json';
import { runActivity } from '../../src/activities/framework/index.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { FLOW_KIND, dayOf, homeSummary, newFlowRecord, recordsList, recoverAbandoned } from '../../src/flow/flowRecords.js';
import { ordinal, withOrdinals } from '../../src/ui/ordinal.js';
import { activityEndMessage, createRewardPicker, readingTimeMs } from '../../src/flow/rewards.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { personalizationStubActivities, dailyActivityCount } from '../../src/modes/modes.js';
import { estimateMinutes, flowBehaviorsFor, runSession } from '../../src/flow/sessionFlow.js';

// ---- fakes: a tiny activity (blocks of one problem), a runEntry that uses the REAL framework, and a UI that records every screen
const tinyActivity = (id, blocks, failAtBlock = null) => ({
  id,
  blockCount: () => blocks,
  async runBlock(ctx, b) {
    if (b === failAtBlock) throw new Error('boom');
    await ctx.runProblem(`p${b}`, async () => {});
    ctx.recorder.addUnit({ id: `u${b}`, tags: [b % 2 === 0 ? 'COR' : 'LAT'], measures: { rt_ms: 500 }, attrs: {} });
    ctx.completeTrial();
  },
});

function harness({ mode = 'regular', userId = mode === 'regular' ? 'P001' : mode.toUpperCase(), storage = createMemoryStorage(), ui: uiOver = {}, blocks = 2, ids = ['voice_reaction', 'instruction_key'], signal, failActivity = null, rejectActivity = null, prepareFail = null, useProvisional = false, settings, heartbeatMs = 0, timers } = {}) { // (false: tests must not depend on the user's flag in activityScoreFlags.json)
  const log = [];
  const ctxs = [];
  let n = 0;
  const entries = ids.map((activityId) => ({ activityId }));
  const ui = {
    showActivityStart: async (info) => { log.push(['start', info.activityId, info.index, info.blocks, info.minutes]); },
    showBlockEnd: async (info) => { log.push(['blockEnd', info.activityName, info.completed, info.total, info.last, info.message]); },
    askParticipation: async ({ name }) => { log.push(['participation', name]); return 4; },
    askDailyEvaluation: async () => { log.push(['daily']); return '오늘은 괜찮았어요'; },
    showResultsReady: async () => { log.push(['resultsReady']); },
    showResults: async (cards) => { log.push(['results', cards.map((c) => `${c.name}:${c.text}`)]); },
    showActivityError: async (info) => { log.push(['error', info.name]); },
    ...uiOver,
  };
  const run = () => runSession({ useProvisional, heartbeatMs, ...(timers ? { timers } : {}), ...(settings !== undefined ? { getSettings: () => settings } : {}),
    mode, userId, entries, preference: mode === 'regular' ? { todays: ids, chosen: ids[0] } : null, storage, ui, signal,
    nameOf: (id) => ({ voice_reaction: '목소리 반응하기', instruction_key: '지시키 누르기' }[id] ?? id),
    prepare: async (entry) => { if (prepareFail === entry.activityId) throw new Error('manifest 500'); return { volume: { blocks, itemsPerBlock: 1 }, estimatedSeconds: 250 }; },
    rng: () => 0, newId: () => `FLOW${mode === 'regular' ? '' : `-${mode}-`}${(n += 1)}`,
    runEntry: async (entry, prepared, hooks) => {
      if (rejectActivity === entry.activityId) throw new Error('boom');
      return runActivity({
        activity: tinyActivity(entry.activityId, prepared.volume.blocks, failActivity === entry.activityId ? 1 : null), captureFailure: true,
        services: { clock: { now: () => 1000 }, storage, ui: { blockEnd: hooks.blockEnd }, doc: undefined, win: undefined },
        identity: { userId, mode }, signal: hooks.signal, extraData: hooks.extraData, onContext: (c) => ctxs.push(c),
        beforeSave: async ({ aborted }) => hooks.evaluate?.({ aborted }),
      });
    },
  });
  return { run, log, storage, ctxs, ui };
}

describe('a full regular session: the legacy order of screens', () => {
  it('start -> blocks (reward, then the activity end message) -> participation, for each activity; then daily evaluation, all-done, results', async () => {
    const h = harness();
    const out = await h.run();
    expect(out).toMatchObject({ status: 'completed', aborted: false, failed: false });
    const kinds = h.log.map((l) => l[0]);
    expect(kinds).toEqual([
      'start', 'blockEnd', 'blockEnd', 'participation',
      'start', 'blockEnd', 'blockEnd', 'participation',
      'daily', 'resultsReady', 'results',
    ]);
    expect(h.log[0]).toEqual(['start', 'voice_reaction', 0, 2, 5]); // 250 s -> "약 5분" (rounded up)
    expect(h.log[4].slice(1, 3)).toEqual(['instruction_key', 1]);
  });

  it('block rewards: non-last blocks get one of the five legacy messages with the block number, never the same twice in a row; the last block gets the end message', async () => {
    const h = harness({ blocks: 3 });
    await h.run();
    const ends = h.log.filter((l) => l[0] === 'blockEnd');
    const middle = ends.filter((l) => !l[4]);
    expect(middle).toHaveLength(4); // 2 per activity
    const rewards = texts.blockEnd.rewardMessages;
    for (const l of middle) expect(rewards.map((m) => withOrdinals(m, l[2]))).toContain(l[5]);
    // the picker is shared by the whole session: consecutive rewards differ even across activities
    for (let i = 1; i < middle.length; i += 1) expect(middle[i][5].replace(/\S+ 번째/, '') === middle[i - 1][5].replace(/\S+ 번째/, '')).toBe(false);
    for (const l of ends.filter((x) => x[4])) expect(l[5]).toBe(`${l[1]} 활동을 마쳤습니다. 수고하셨습니다.`);
    expect(ends.filter((x) => x[4])).toHaveLength(2);
  });

  it('records: one record per activity with data.evaluation (raw) and data.flow, plus ONE flow record with the plan, preference and daily evaluation', async () => {
    const h = harness();
    await h.run();
    const sessions = await h.storage.getRecords({ kind: 'session' });
    expect(sessions).toHaveLength(2);
    for (const r of sessions) {
      expect(r).toMatchObject({ userId: 'P001', mode: 'regular', partial: false, completedTrials: 2 });
      expect(r.data.evaluation).toEqual({ participation: 4 });
      expect(r.data.flow.dailySessionId).toBe('FLOW1');
    }
    expect(sessions.map((r) => r.data.flow.order).sort()).toEqual([1, 2]);
    const flows = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flows).toHaveLength(1);
    expect(flows[0]).toMatchObject({ id: 'FLOW1', userId: 'P001', mode: 'regular', activityId: 'daily_flow' });
    expect(flows[0].data).toMatchObject({ status: 'completed', preference: { chosen: 'voice_reaction' }, dailyEvaluation: { text: '오늘은 괜찮았어요' } });
    expect(flows[0].data.resultsViewedAt).not.toBeNull();
    expect(flows[0].data.plan.map((p) => [p.activityId, p.status, p.participation, p.plannedBlocks])).toEqual([['voice_reaction', 'completed', 4, 2], ['instruction_key', 'completed', 4, 2]]);
    expect(flows[0].data.plan.map((p) => p.sessionId).sort()).toEqual(sessions.map((r) => r.sessionId).sort());
  });

  it('only raw answers are stored: no score fields anywhere in the evaluation or flow data', async () => {
    const h = harness();
    await h.run();
    const text = JSON.stringify(await h.storage.getRecords({}));
    expect(text).not.toMatch(/"(score|percent|accuracy|total)[A-Za-z_]*"\s*:/i);
  });

  it('the result card is ONE screen with the activity score line per activity; with the real (all 0) weights it says 가중치 미설정', async () => {
    const h = harness();
    await h.run();
    expect(h.log.filter((l) => l[0] === 'results')).toHaveLength(1);
    expect(h.log.find((l) => l[0] === 'results')[1]).toEqual(['목소리 반응하기:가중치 미설정', '지시키 누르기:가중치 미설정']);
  });
  it('with the PROVISIONAL demo weights switched on, the card shows the computed score (never stored)', async () => {
    const h = harness({ blocks: 2, useProvisional: true });
    await h.run();
    // units: block 0 = COR (weight 1), block 1 = LAT (weight 0.5) -> 100 x (2 - 0.5) / 2 = 75
    expect(h.log.find((l) => l[0] === 'results')[1]).toEqual(['목소리 반응하기:75점', '지시키 누르기:75점']);
    expect(JSON.stringify(await h.storage.getRecords({}))).not.toMatch(/75점|"(value|score)":\s*75/);
  });
});

describe('modes differ only through the flags in flowBehaviors.json (legacy: regular = test = demo; check is web-only)', () => {
  it('regular, test, demo AND check run the same screens (user decision, part 4)', async () => {
    const seq = {};
    for (const mode of ['regular', 'test', 'demo', 'check']) {
      const h = harness({ mode, ids: ['voice_reaction'] });
      await h.run();
      seq[mode] = h.log.map((l) => l[0]);
    }
    const full = ['start', 'blockEnd', 'blockEnd', 'participation', 'daily', 'resultsReady', 'results'];
    for (const mode of ['regular', 'test', 'demo', 'check']) expect(seq[mode], mode).toEqual(full);
  });
  it('the flags: preference only in regular; regular ends at home, the others at the start screen', () => {
    expect(Object.keys(behaviorsConfig.modes).sort()).toEqual(['check', 'demo', 'regular', 'test']);
    expect(flowBehaviorsFor('regular')).toMatchObject({ preferenceScreen: true, endsAt: 'home' });
    for (const m of ['test', 'demo', 'check']) expect(flowBehaviorsFor(m)).toMatchObject({ preferenceScreen: false, endsAt: 'start' });
    expect(flowBehaviorsFor('check')).toMatchObject({ participationRating: true, dailyEvaluation: true, resultsScreen: true });
    expect(() => flowBehaviorsFor('nope')).toThrow(TypeError);
  });
  it('check mode also saves the participation answer and the daily evaluation', async () => {
    const h = harness({ mode: 'check', ids: ['voice_reaction'] });
    await h.run();
    const [rec] = await h.storage.getRecords({ kind: 'session' });
    expect(rec.data.evaluation).toEqual({ participation: 4 });
    const [flow] = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.dailyEvaluation.text).toBe('오늘은 괜찮았어요');
    expect(flow.data.status).toBe('completed');
  });
  it('mode separation: records of one mode are never returned for another, and the user ids are the mode ids', async () => {
    const storage = createMemoryStorage();
    for (const mode of ['regular', 'test', 'demo', 'check']) await harness({ mode, storage, ids: ['voice_reaction'] }).run();
    for (const [mode, userId] of [['regular', 'P001'], ['test', 'TEST'], ['demo', 'DEMO'], ['check', 'CHECK']]) {
      const rows = await storage.getRecords({ mode });
      expect(rows.length).toBeGreaterThanOrEqual(2); // the activity record and the flow record
      for (const r of rows) expect(r).toMatchObject({ mode, userId });
    }
    expect(await storage.getRecords({ mode: 'test', userId: 'P001' })).toEqual([]);
  });
});

describe('abort and failure paths', () => {
  it('the 중단 path: aborting at a block end saves a partial record, skips the rest, asks nothing more', async () => {
    let h;
    h = harness({ blocks: 3, ui: { showBlockEnd: async (info) => { h.log.push(['blockEnd', info.completed]); h.ctxs[0].abort(); return new Promise(() => {}); } } });
    const out = await h.run();
    expect(out).toMatchObject({ status: 'aborted', aborted: true });
    expect(h.log.map((l) => l[0])).toEqual(['start', 'blockEnd']); // no second activity, no participation, no daily evaluation, no results
    const [rec] = await h.storage.getRecords({ kind: 'session' });
    expect(rec).toMatchObject({ partial: true, completedTrials: 1 });
    expect(rec.data.status).toBe('aborted');
    expect(rec.data.evaluation).toBeUndefined();
    const [flow] = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.status).toBe('aborted');
    expect(flow.data.plan.map((p) => p.status)).toEqual(['aborted', 'not_run']);
    expect(flow.data.dailyEvaluation).toBeNull();
  });
  it('the flow signal ends the session between screens: the flow record says interrupted and the waiting screen is released', async () => {
    const ctl = new AbortController();
    const h = harness({ signal: ctl.signal, ui: { showActivityStart: () => new Promise(() => {}) } });
    const pending = h.run();
    await new Promise((r) => setTimeout(r, 0));
    ctl.abort(new (await import('../../src/activities/framework/clock.js')).SessionAbortError('test'));
    const out = await pending;
    expect(out).toMatchObject({ status: 'interrupted', aborted: true });
    const [flow] = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.status).toBe('interrupted');
    expect(flow.data.plan.map((p) => p.status)).toEqual(['not_run', 'not_run']);
  });
  it('an activity that throws: its partial record is saved as failed, a message is shown, the NEXT activity runs, the card says (오류 발생)', async () => {
    const h = harness({ blocks: 3, ids: ['voice_reaction', 'instruction_key', 'cheongbaek_flags'], failActivity: 'instruction_key' });
    const out = await h.run();
    expect(out).toMatchObject({ status: 'completed', aborted: false, failed: true });
    const marks = h.log.map((l) => l[0] + (l[1] ? `:${l[1]}` : '')).filter((x) => /^(start|error|participation)/.test(x));
    expect(marks).toEqual(['start:voice_reaction', 'participation:목소리 반응하기', 'start:instruction_key', 'error:지시키 누르기', 'start:cheongbaek_flags', 'participation:cheongbaek_flags']);
    const sessions = await h.storage.getRecords({ kind: 'session', activityId: 'instruction_key' });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ partial: true, completedTrials: 1 });
    expect(sessions[0].data).toMatchObject({ status: 'failed', errorOccurred: true });
    expect(sessions[0].data.error).toContain('boom');
    expect(sessions[0].data.error).toContain(' at '); // the stack text is saved in data.error
    expect(sessions[0].data.evaluation).toBeUndefined(); // no participation question after an error
    expect((await h.storage.getRecords({ kind: 'session' })).filter((r) => r.data.status === 'completed')).toHaveLength(2);
    const [flow] = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.plan.map((p) => p.status)).toEqual(['completed', 'failed', 'completed']);
    expect(flow.data.plan[1].error).toBe('boom');
    expect(h.log.find((l) => l[0] === 'results')[1]).toEqual(['목소리 반응하기:가중치 미설정', '지시키 누르기:(오류 발생)', 'cheongbaek_flags:가중치 미설정']);
    expect(h.log.map((l) => l[0])).toContain('daily'); // the day still ends normally
  });
  it('an activity that fails before anything could be recorded (the runner call itself rejects) is also skipped and marked failed', async () => {
    const h = harness({ rejectActivity: 'voice_reaction' });
    const out = await h.run();
    expect(out).toMatchObject({ status: 'completed', failed: true });
    expect(h.log.map((l) => l[0]).slice(0, 3)).toEqual(['start', 'error', 'start']);
    const [flow] = await h.storage.getRecords({ kind: FLOW_KIND });
    expect(flow.data.plan.map((p) => p.status)).toEqual(['failed', 'completed']);
  });
  it('an unfinished day-session (tab closed) is marked interrupted the next time; other users, modes and the running one are left alone', async () => {
    const storage = createMemoryStorage();
    const mk = (id, userId, mode) => newFlowRecord({ id, userId, mode, plan: [{ activityId: 'voice_reaction', name: 'x' }, { activityId: 'instruction_key', name: 'y' }] });
    for (const r of [mk('A', 'P001', 'regular'), mk('B', 'P002', 'regular'), mk('C', 'TEST', 'test'), mk('D', 'P001', 'regular')]) await storage.saveRecord(r);
    expect(await recoverAbandoned(storage, 'P001', 'regular', { exceptId: 'D' })).toBe(1);
    const by = Object.fromEntries((await storage.getRecords({ kind: FLOW_KIND })).map((r) => [r.id, r.data.status]));
    expect(by).toEqual({ A: 'interrupted', B: 'in_progress', C: 'in_progress', D: 'in_progress' });
    const [a] = await storage.getRecords({ ids: ['A'] });
    expect(a.data.plan.map((p) => p.status)).toEqual(['not_run', 'not_run']);
    expect(await recoverAbandoned(storage, 'P001', 'regular', { exceptId: 'D' })).toBe(0); // idempotent
  });
});

describe('the day-end card follows resultVisibility (one gate: getVisibleResults)', () => {
  const vis = (v) => ({ resultVisibility: v });
  it('activity scores off: the "results are ready" and results screens are not shown at all (no empty card either)', async () => {
    const h = harness({ settings: vis({ activityScores: false, elementScores: false, processingSpeedMs: false, trend: false }) });
    const out = await h.run();
    expect(out.status).toBe('completed');
    const kinds = h.log.map((l) => l[0]);
    expect(kinds).not.toContain('resultsReady'); expect(kinds).not.toContain('results');
    expect(kinds.at(-1)).toBe('daily');
  });
  it('only the sections that are switched on reach the screen; a switched-off section is absent from `visible`', async () => {
    let seen = null;
    const h = harness({ settings: vis({ activityScores: true, elementScores: false, processingSpeedMs: true, trend: true }), ui: { showResults: async (cards, signal, visible) => { seen = visible; } } });
    await h.run();
    expect(Object.keys(seen.sections).sort()).toEqual(['activityScores', 'processingSpeed']);
    expect(seen.sections.elementScores).toBeUndefined();
  });
  it('a day that was aborted shows nothing, whatever the flags say', async () => {
    let h;
    h = harness({ blocks: 3, settings: vis({ activityScores: true, elementScores: true, processingSpeedMs: true, trend: true }), ui: { showBlockEnd: async () => { h.ctxs[0].abort(); return new Promise(() => {}); } } });
    const out = await h.run();
    expect(out.status).toBe('aborted');
    expect(h.log.map((l) => l[0])).not.toContain('results');
  });
  it('test / demo / check modes keep showing the activity scores even when the participant flags are all off', async () => {
    for (const mode of ['test', 'demo', 'check']) {
      const h = harness({ mode, settings: vis({ activityScores: false, elementScores: false, processingSpeedMs: false, trend: false }) });
      await h.run();
      expect(h.log.map((l) => l[0]), mode).toContain('results');
    }
  });
});

describe('crash safety: a session left "in_progress" is recovered as interrupted with a reason', () => {
  it('the session checkpoint keeps its saved trials; the day and the plan row are marked; other users and the running day are left alone; idempotent', async () => {
    const storage = createMemoryStorage();
    const day = newFlowRecord({ id: 'DAY1', userId: 'P001', mode: 'regular', plan: [{ activityId: 'voice_reaction', name: 'x' }, { activityId: 'instruction_key', name: 'y' }] });
    await storage.saveRecord(day);
    const sess = (id, userId, dayId, order) => ({ id, userId, activityId: 'voice_reaction', sessionId: `s-${id}`, kind: 'session', mode: 'regular', recordedAt: '2026-12-01T00:00:00.000Z', partial: true, completedTrials: 2,
      data: { status: 'in_progress', units: [{ id: 'u1', tags: ['HIT'] }, { id: 'u2', tags: ['HIT'] }], raw: [], presented: [], flow: { dailySessionId: dayId, order } } });
    await storage.saveRecord(sess('rec-a', 'P001', 'DAY1', 1)); await storage.saveRecord(sess('rec-b', 'P002', 'OTHER', 1)); await storage.saveRecord(sess('rec-run', 'P001', 'RUNNING', 1));
    expect(await recoverAbandoned(storage, 'P001', 'regular', { exceptId: 'RUNNING' })).toBe(2); // the day + its session
    const [a] = await storage.getRecords({ ids: ['rec-a'] });
    expect(a.data).toMatchObject({ status: 'interrupted', interruptedReason: 'tab_closed_or_crashed', recovered: true }); expect(a.data.units).toHaveLength(2); expect(a.partial).toBe(true);
    const [d] = await storage.getRecords({ ids: ['DAY1'] });
    expect(d.data).toMatchObject({ status: 'interrupted', interruptedReason: 'tab_closed_or_crashed' });
    expect(d.data.plan.map((p) => [p.status, p.sessionId])).toEqual([['aborted', 's-rec-a'], ['not_run', null]]);
    expect((await storage.getRecords({ ids: ['rec-b'] }))[0].data.status).toBe('in_progress');
    expect((await storage.getRecords({ ids: ['rec-run'] }))[0].data.status).toBe('in_progress');
    expect(await recoverAbandoned(storage, 'P001', 'regular', { exceptId: 'RUNNING' })).toBe(0);
  });
  it('a finished activity replaces its own checkpoint (same id), so no in-progress copy is left behind', async () => {
    const h = harness();
    await h.run();
    const sessions = await h.storage.getRecords({ kind: 'session' });
    expect(sessions).toHaveLength(2);
    expect(sessions.every((s) => s.data.status === 'completed' && s.id === `rec-${s.sessionId}`)).toBe(true);
  });
});

describe('texts are copied from the legacy app without edits', () => {
  const legacy = readFileSync('legacy_python/core/integration/config.py', 'utf-8');
  it('block reward messages and the activity end message equal the legacy config', () => {
    const block = legacy.match(/BLOCK_REWARD_MESSAGES = \(([\s\S]*?)\n\)/)[1];
    const messages = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    // the phrase 「다음 블록으로 넘어갈게요」 was removed on purpose (the block-end text is no longer shown; voice only)
    expect(texts.blockEnd.rewardMessages).toEqual(messages.map((m) => m.replace(' 다음 블록으로 넘어갈게요.', '')));
    expect(texts.blockEnd.activityEnd).toBe(legacy.match(/ACTIVITY_END_MESSAGE = "([^"]+)"/)[1]);
  });
  it('participation question and face names equal the legacy screen', () => {
    const screens = readFileSync('legacy_python/ui/flow/screens.py', 'utf-8');
    expect(texts.participation.question).toBe(screens.match(/PARTICIPATION_QUESTION = "([^"]+)"/)[1]);
    const names = [...screens.matchAll(/\(\d, "[a-z_]+", "([^"]+)"\)/g)].map((m) => m[1]);
    expect(texts.participation.faces.map((f) => f.name)).toEqual(names);
    expect(texts.dailyEvaluation.title).toBe('오늘의 활동 평가하기');
    expect(screens).toContain(texts.resultsReady.title);
  });
  it('the reward picker never repeats and fills in the block number', () => {
    const picker = createRewardPicker({ rng: Math.random });
    let last = null;
    for (let i = 1; i <= 300; i += 1) {
      const m = picker.pick(i);
      expect(m).toContain(ordinal(i));
      expect(m).not.toBe(last);
      last = m;
    }
    expect(() => createRewardPicker({ messages: ['only one'] })).toThrow(RangeError);
    expect(activityEndMessage('청기백기')).toBe('청기백기 활동을 마쳤습니다. 수고하셨습니다.');
  });
  it('about N minutes is rounded up, at least 1', () => {
    expect([estimateMinutes(0), estimateMinutes(30), estimateMinutes(60), estimateMinutes(61), estimateMinutes(299)]).toEqual([1, 1, 1, 2, 5]);
  });
});

describe('home and my records (no scores)', () => {
  const rec = (day, statuses, startedAt = `${day}T09:00:00.000Z`) => ({ id: `${day}-${statuses.join('')}`, data: { day, status: 'completed', startedAt, plan: statuses.map((status) => ({ status })) } });
  it('today count, streak and the week dots', () => {
    const rows = [rec('2026-11-19', ['completed', 'completed', 'aborted']), rec('2026-11-18', ['completed']), rec('2026-11-17', ['completed']), rec('2026-11-15', ['completed'])];
    const s = homeSummary(rows, '2026-11-19');
    expect(s).toMatchObject({ todayCompleted: 2, streak: 3 });
    expect(s.week.map((d) => d.day)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22']); // this calendar week, Monday to Sunday (2026-11-19 is a Thursday)
    expect(s.week.map((d) => d.participated)).toEqual([false, true, true, true, false, false, false]);
    expect(homeSummary(rows, '2026-11-22').week[0].day).toBe('2026-11-16'); expect(homeSummary(rows, '2026-11-16').week[6].day).toBe('2026-11-22'); // a Sunday is the last day, a Monday the first
    expect(homeSummary(rows, '2026-11-20').streak).toBe(3); // nothing yet today: the streak counts from yesterday
    expect(homeSummary([], '2026-11-19')).toMatchObject({ todayCompleted: 0, streak: 0 });
  });
  it('the records list is newest first and shows the completed count', () => {
    const list = recordsList([rec('2026-11-17', ['completed']), rec('2026-11-19', ['completed', 'completed'])]);
    expect(list.map((r) => [r.day, r.completed])).toEqual([['2026-11-19', 2], ['2026-11-17', 1]]);
    expect(dayOf(new Date(2026, 10, 9))).toBe('2026-11-09');
  });
});

describe('block-end reading time and the daily activity list (part 4)', () => {
  it('reading time: about 5 syllables per second plus 1.5 s; a clip length wins', () => {
    expect(readingTimeMs('가나다라마')).toBe(2500); // 5 syllables = 1 s + 1.5 s
    expect(readingTimeMs('가 나, 다! 1번')).toBe(Math.round((4 / 5 + 1.5) * 1000)); // only Hangul counts
    expect(readingTimeMs('가나다라마', { clipMs: 3200 })).toBe(3200);
    expect(readingTimeMs('가나다라마', { config: { syllablesPerSecond: 10, extraS: 0 } })).toBe(500);
  });
  it('the block-end info carries enableAfterMs for the message of every block, the last one included', async () => {
    const infos = [];
    const h = harness({ ids: ['voice_reaction'], blocks: 2, ui: { showBlockEnd: async (i) => { infos.push(i); } } });
    await h.run();
    expect(infos.map((i) => i.enableAfterMs)).toEqual(infos.map((i) => readingTimeMs(i.message)));
    expect(infos.every((i) => i.enableAfterMs > 1500)).toBe(true);
  });
  it('the stub returns the first N activities of the configured list (default 3), any list length works', async () => {
    expect(dailyActivityCount()).toBe(3);
    expect(await createPersonalizationStub().getTodaysActivities('P1')).toEqual(personalizationStubActivities().slice(0, 3));
    expect(await createPersonalizationStub({ count: 2 }).getTodaysActivities('P1')).toEqual(personalizationStubActivities().slice(0, 2));
    expect(await createPersonalizationStub({ todaysActivities: ['a', 'b', 'c', 'd', 'e'], count: 5 }).getTodaysActivities('P1')).toHaveLength(5);
    expect(await createPersonalizationStub({ todaysActivities: ['voice_reaction'] }).getTodaysActivities('P1')).toEqual(['voice_reaction']);
  });
  it('the flow runs any list: one activity, or five', async () => {
    for (const ids of [['voice_reaction'], ['voice_reaction', 'instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'song_word']]) {
      const h = harness({ ids });
      const out = await h.run();
      expect(out.plan.map((p) => p.activityId)).toEqual(ids);
      expect(h.log.filter((l) => l[0] === 'start')).toHaveLength(ids.length);
    }
  });
});

describe('the failure screen shows the stack only in test, demo and check mode', () => {
  it('stack is passed to the screen in test / demo / check and left out in regular mode (the message is always there)', async () => {
    for (const [mode, expected] of [['regular', false], ['test', true], ['demo', true], ['check', true]]) {
      const seen = [];
      const h = harness({ mode, ids: ['voice_reaction'], failActivity: 'voice_reaction', ui: { showActivityError: async (info) => { seen.push(info); } } });
      await h.run();
      expect(seen[0].message, mode).toBe('boom');
      expect(typeof seen[0].stack === 'string', mode).toBe(expected);
    }
  });
});

describe('an activity whose material cannot be prepared (step 9, found in the browser test)', () => {
  it('is marked failed and skipped (nothing recorded for it); the next activity still runs and the day is completed', async () => {
    const h = harness({ prepareFail: 'voice_reaction' });
    const out = await h.run();
    expect(out).toMatchObject({ status: 'completed', failed: true });
    expect(out.plan.map((p) => p.status)).toEqual(['failed', 'completed']);
    expect(out.plan[0].error).toBe('manifest 500');
    expect(h.log.map((l) => l[0])).toEqual(['error', 'start', 'blockEnd', 'blockEnd', 'participation', 'daily', 'resultsReady', 'results']);
    const sessions = await h.storage.getRecords({ kind: 'session' });
    expect(sessions.map((r) => r.activityId)).toEqual(['instruction_key']);
    expect(h.log.find((l) => l[0] === 'results')[1][0]).toContain('(오류 발생)');
  });
});
