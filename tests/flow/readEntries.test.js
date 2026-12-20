// M6 of the resume bundle: every place that READS records folds a continued day into one day and leaves the continued (superseded) sessions out.
// (1) a source check: the list of readers, and no new reader that skips the fold; (2) behaviour: [F1, F2, S1, S2] gives the same numbers as one uninterrupted [F, U].
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import settingsCb from '../../src/stimuli/legacy/cheongbaek_flags.settings.json';
import { SessionAbortError } from '../../src/activities/framework/clock.js';
import { createCheongbaekActivity } from '../../src/activities/cheongbaekFlags/activity.js';
import { planRestore } from '../../src/flow/resume.js';
import { homeSummary, recordsList } from '../../src/flow/flowRecords.js';
import { completedDays, getVisibleResults, getVisibleTrend } from '../../src/results/visibleResults.js';
import { evaluateGroups, groupDaySessions } from '../../src/counselor/frame/model.js';
import { flowRows, sessionRows } from '../../src/counselor/data.js';
import { rawCsv } from '../../src/counselor/csvExport.js';
import { buildReport } from '../../src/report/buildReport.js';
import { allocationInputs } from '../../src/designer/allocationInputs.js';
import { manifestOf, runWith } from '../activities/harness.js';

// ---------------------------------------------------------------- 1. the readers
/** every source file that reads stored records and must fold: [file, what it folds with] */
const READERS = [
  'src/ui/app.js', // 결과 tab (foldRecords); home / 내 기록 / 오늘의 활동 use homeSummary, recordsList, todayState of flowRecords.js
  'src/flow/flowRecords.js', // homeSummary, recordsList (foldDays); recoverAbandoned / todayState read raw on purpose (they decide what to continue)
  'src/flow/sessionFlow.js', // the result gate at the end of the day
  'src/results/visibleResults.js', // completedDays, getVisibleResults, getVisibleTrend
  'src/modes/personalization.js', // history of the allocation
  'src/designer/allocationInputs.js', // activity / element scores of the allocation
  'src/counselor/frame/model.js', // groupDaySessions: the counselor's day list
  'src/counselor/data.js', // the older counselor data, sessionRows, flowRows
  'src/counselor/csvExport.js', // rawCsv
  'src/report/buildReport.js', // every report number
];
/** files that call getRecords / listRecords but must see EVERYTHING (the storage itself, raw exports, rescoring preview, the day-liveness checks) */
const RAW_ON_PURPOSE = ['src/storage/', 'src/designer/screens.js', 'src/counselor/serverData.js'];
const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : (p.endsWith('.js') ? [p.replace(/\\/g, '/')] : []); });

describe('every reader of records folds continued days', () => {
  it('each reader on the list uses foldRecords / foldDays / dropSuperseded from src/flow/resume.js', () => {
    for (const file of READERS) {
      const text = readFileSync(file, 'utf-8');
      expect(/from '(\.\.?\/)+(flow\/)?resume\.js'/.test(text), file).toBe(true);
      expect(/\b(foldRecords|foldDays|dropSuperseded)\(/.test(text), file).toBe(true);
    }
  });
  it('no other source file reads stored records without being on the list or the raw-on-purpose list (a new reader must decide)', () => {
    const offenders = walk('src').filter((f) => /\b(getRecords|listRecords)\(/.test(readFileSync(f, 'utf-8')))
      .filter((f) => !READERS.includes(f) && !RAW_ON_PURPOSE.some((p) => f.startsWith(p)));
    expect(offenders).toEqual([]);
  });
});

// ---------------------------------------------------------------- 2. the numbers
const FOLDERS = { cheongbaek_flags: manifestOf('cheongbaek_flags').clips };
const VOLUME = { blocks: 3, itemsPerBlock: 3 };
const args = { activityId: 'cheongbaek_flags', folders: FOLDERS, loadMaterial: (p) => p.cheongbaekFlags(), create: createCheongbaekActivity, settings: settingsCb };
const flowExtra = (order = 1) => ({ flow: { dailySessionId: 'F1', order } });
const rec = (r, id) => ({ ...r, id: id ?? r.id });
const dayRow = (status, sessionId, over = {}) => ({ order: 1, activityId: 'cheongbaek_flags', name: '청기백기', status, sessionId, participation: status === 'completed' ? 4 : null, plannedBlocks: 3, plannedItemsPerBlock: 3, ...over });
const flow = (id, startedAt, status, plan, over = {}) => ({ id, userId: 'P001', activityId: 'daily_flow', sessionId: id, kind: 'flow', recordedAt: startedAt, mode: 'regular',
  data: { status, startedAt, endedAt: startedAt, mode: 'regular', day: '2026-12-10', plan, preference: null, dailyEvaluation: status === 'completed' ? { text: 'ok' } : null, resultsViewedAt: null, ...over } });

async function makeDay() {
  const stop = new AbortController(); let plays = 0;
  const whole = await runWith({ ...args, volume: VOLUME, seed: 5, runOptions: { volume: VOLUME, extraData: flowExtra() } });
  const part = await runWith({ ...args, volume: VOLUME, seed: 5, runOptions: { volume: VOLUME, signal: stop.signal, extraData: flowExtra() }, onPlay: () => { plays += 1; if (plays === 4) { stop.abort(); throw new SessionAbortError('cut'); } } });
  const s1 = rec(part.record, part.recordId);
  const plan = planRestore(s1, { stimulusSetVersion: s1.stimulusSetVersion });
  const again = await runWith({ ...args, volume: plan.volume, seed: plan.seed, settings: plan.settings, runOptions: { volume: plan.volume, resume: plan,
    extraData: { ...flowExtra(), resume: { of: s1.sessionId, fromBlock: plan.fromBlock, resumedAt: '2026-12-10T05:00:00.000Z' } } } });
  const u = rec(whole.record, whole.recordId); const s2 = rec(again.record, again.recordId);
  const interrupted = [flow('F1', '2026-12-10T03:00:00.000Z', 'aborted', [dayRow('aborted', s1.sessionId)], { interruptedReason: 'user_abort' }),
    flow('F2', '2026-12-10T05:00:00.000Z', 'completed', [dayRow('completed', s2.sessionId, { previousSessionIds: [s1.sessionId] })], { continues: 'F1', rootId: 'F1' }), s1, s2];
  const plain = [flow('F1', '2026-12-10T03:00:00.000Z', 'completed', [dayRow('completed', u.sessionId)]), u];
  return { interrupted, plain, s1, s2, u };
}

describe('a continued day reads like one uninterrupted day', () => {
  it('the counselor sees ONE day with ONE session (the continued one), scored from the same units as the uninterrupted day', async () => {
    const { interrupted, plain, s2 } = await makeDay();
    const a = groupDaySessions(interrupted); const b = groupDaySessions(plain);
    expect(a).toHaveLength(1); expect(a[0]).toMatchObject({ id: 'F1', kind: 'flow', status: 'completed', partial: false });
    expect(a[0].sessions.map((s) => s.id)).toEqual([s2.id]);
    const ea = evaluateGroups(a)[0]; const eb = evaluateGroups(b)[0];
    expect(ea.evals).toHaveLength(1);
    expect(ea.evals[0].counted.length).toBeGreaterThan(0); // (not an empty comparison)
    expect(ea.evals[0].counted.map((x) => x.tags.join('+'))).toEqual(eb.evals[0].counted.map((x) => x.tags.join('+')));
    expect(ea.scores).toEqual(eb.scores); expect(ea.rt).toEqual(eb.rt);
  });
  it('home, 내 기록, the 결과 tab and the trend count one day', async () => {
    const { interrupted, plain } = await makeDay();
    const flows = (rows) => rows.filter((r) => r.kind === 'flow'); // (the app hands these two the day records)
    expect(homeSummary(flows(interrupted), '2026-12-10').todayCompleted).toBe(1);
    expect(homeSummary(flows(interrupted), '2026-12-10').todayCompleted).toBe(homeSummary(flows(plain), '2026-12-10').todayCompleted);
    expect(recordsList(flows(interrupted))).toHaveLength(1);
    expect(recordsList(flows(interrupted))[0]).toMatchObject({ day: '2026-12-10', status: 'completed', completed: 1 });
    expect(completedDays(interrupted)).toHaveLength(1);
    const dayRecord = interrupted.find((r) => r.id === 'F2'); // any record of the chain: the id of the day is the first one
    const seen = getVisibleResults({ dayRecord: { ...dayRecord, id: 'F1' }, records: interrupted, settings: null });
    const same = getVisibleResults({ dayRecord: plain[0], records: plain, settings: null });
    expect(seen.complete).toBe(true);
    expect(JSON.stringify(seen.sections)).toBe(JSON.stringify(same.sections));
    expect(getVisibleTrend({ records: interrupted, settings: null })).toEqual(getVisibleTrend({ records: plain, settings: null }));
  });
  it('the report, the CSV rows and the session / flow rows count the continued session once', async () => {
    const { interrupted, plain, s1, s2 } = await makeDay();
    const now = '2026-12-11T00:00:00.000Z';
    const ra = buildReport({ records: interrupted, settings: null, now }); const rb = buildReport({ records: plain, settings: null, now });
    expect(Math.max(...ra.progress.windows.map((w) => w.sessions))).toBe(1); // one session counted (not two)
    expect(JSON.stringify(ra.progress)).toBe(JSON.stringify(rb.progress));
    expect(JSON.stringify(ra.dataQuality)).toBe(JSON.stringify(rb.dataQuality));
    const lines = (text) => text.split('\r\n').filter(Boolean);
    expect(lines(rawCsv(interrupted))).toHaveLength(lines(rawCsv(plain)).length);
    expect(rawCsv(interrupted)).not.toContain(s1.sessionId); // the cut-off record is not in the analysis rows
    expect(rawCsv(interrupted)).toContain(s2.sessionId);
    expect(sessionRows(interrupted).map((r) => r.sessionId)).toEqual([s2.sessionId]);
    expect(flowRows(interrupted)).toHaveLength(1); expect(flowRows(interrupted)[0]).toMatchObject({ id: 'F1', status: 'completed' });
    expect(interrupted).toHaveLength(4); // nothing was removed from the stored records
  });
  it('the allocation does not count the cut-off session twice', async () => {
    const { interrupted, plain } = await makeDay();
    const sessions = (rows) => rows.filter((r) => r.kind === 'session');
    const designer = { schemaVersion: 1, activityScoreWeights: {}, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: {}, tagThresholds: {} };
    const x = allocationInputs({ designer, sessionRecords: sessions(interrupted), beforeDate: '2026-12-11', date: '2026-12-11' });
    const y = allocationInputs({ designer, sessionRecords: sessions(plain), beforeDate: '2026-12-11', date: '2026-12-11' });
    expect(x.activityScores).toEqual(y.activityScores);
  });
});
