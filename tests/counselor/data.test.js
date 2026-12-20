import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../../src/storage/index.js';
import {
  KST_OFFSET_MINUTES, activityScoreText, createCounselorData, dailyCounts, dayOfInstant, flowRows, inPeriod, keyName, memoList, memosText,
  participantList, participationSummary, participationText, periodRange, sessionRows, settingsLines, tagCounts, tagCountsByActivity, trialDetails,
} from '../../src/counselor/data.js';

// ---- synthetic records only
const unit = (id, tags, extra = {}) => ({ id, tags, measures: { rt_ms: 500 }, attrs: { trialId: id.split(':')[0] }, ...extra });
export const session = (over = {}) => ({
  id: over.id ?? 'S1', userId: 'P001', activityId: 'cheongbaek_flags', sessionId: 'sess-1', kind: 'session', recordedAt: '2026-11-18T10:00:00.000Z', mode: 'regular',
  partial: false, completedTrials: 3, stimulusSetVersion: 'legacy-v0',
  data: {
    status: 'completed', units: [unit('b1:t0', ['COR']), unit('b1:t1', ['OMI']), unit('b1:t2', ['CRJ']), unit('p:t0', ['COR'], { practice: true }), unit('b1:t3', ['WRG'], { invalid: true })],
    raw: [], presented: [], env: { sampleRate: 48000 }, settings: { windows: { hitEndMs: 800 } }, ...(over.data ?? {}),
  },
  ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'data' && k !== 'id')),
});
export const flow = (over = {}) => ({
  id: over.id ?? 'F1', userId: 'P001', activityId: 'daily_flow', sessionId: 'F1', kind: 'flow', recordedAt: '2026-11-18T09:00:00.000Z', mode: 'regular',
  data: { status: 'completed', startedAt: '2026-11-18T09:00:00.000Z', endedAt: '2026-11-18T09:20:00.000Z', day: '2026-11-18', mode: 'regular',
    plan: [{ order: 1, activityId: 'cheongbaek_flags', name: '청기백기', status: 'completed', participation: 4 }, { order: 2, activityId: 'song_word', name: '노래 속 단어 찾기', status: 'failed', participation: null }],
    preference: { chosen: 'cheongbaek_flags' }, dailyEvaluation: { text: '조금 어려웠어요', answeredAt: '2026-11-18T09:19:00.000Z' }, resultsViewedAt: null, ...(over.data ?? {}) },
});

describe('days and periods (Korea time, UTC+9)', () => {
  it('a day is cut at 00:00 KST', () => {
    expect(KST_OFFSET_MINUTES).toBe(540);
    expect(dayOfInstant('2026-11-18T14:59:59.000Z')).toBe('2026-11-18');
    expect(dayOfInstant('2026-11-18T15:00:00.000Z')).toBe('2026-11-19');
    expect(dayOfInstant('garbage')).toBeNull();
  });
  it('presets day / two days / week and a custom range; inPeriod keeps both ends', () => {
    const anchor = '2026-11-18T10:00:00.000Z';
    expect(periodRange({ kind: 'days', days: 1 }, anchor)).toMatchObject({ from: '2026-11-17T15:00:00.000Z', to: '2026-11-18T14:59:59.999Z' });
    expect(periodRange({ kind: 'days', days: 2 }, anchor).from).toBe('2026-11-16T15:00:00.000Z');
    expect(periodRange({ kind: 'week' }, anchor).from).toBe('2026-11-11T15:00:00.000Z');
    expect(periodRange({ kind: 'custom', from: '2026-11-10', to: '2026-11-12' }, anchor)).toMatchObject({ from: '2026-11-09T15:00:00.000Z', to: '2026-11-12T14:59:59.999Z' });
    const range = periodRange({ kind: 'days', days: 1 }, anchor);
    const rows = [session({ id: 'a', recordedAt: '2026-11-17T14:59:00.000Z' }), session({ id: 'b', recordedAt: '2026-11-17T15:00:00.000Z' }), session({ id: 'c', recordedAt: '2026-11-18T14:59:59.000Z' }), session({ id: 'd', recordedAt: '2026-11-18T15:00:00.000Z' })];
    expect(inPeriod(rows, range).map((r) => r.id)).toEqual(['b', 'c']);
  });
});

describe('participants and modes', () => {
  const summaries = [session({ id: '1', userId: 'P002', recordedAt: '2026-11-17T01:00:00.000Z' }), session({ id: '2', userId: 'P001' }), flow({ id: '3' }),
    session({ id: '4', userId: 'TEST', mode: 'test' }), session({ id: '5', userId: 'CHECK', mode: 'check', recordedAt: '2026-11-19T01:00:00.000Z' }), session({ id: '6', userId: 'P001', mode: 'check' })];
  it('only regular records by default; the toggle adds the other modes, with their mode names', () => {
    expect(participantList(summaries).map((p) => p.userId)).toEqual(['P001', 'P002']);
    const p001 = participantList(summaries).find((p) => p.userId === 'P001');
    expect(p001).toMatchObject({ sessions: 1, modes: ['regular'] }); // the flow record is not a session; the check record is not mixed in
    const all = participantList(summaries, { includeModes: ['regular', 'test', 'demo', 'check'] });
    expect(all.map((p) => p.userId)).toEqual(['CHECK', 'TEST', 'P001', 'P002']); // newest activity first
    expect(all.find((p) => p.userId === 'P001').modes).toEqual(['check', 'regular']);
  });
});

describe('rows, counts, score text', () => {
  it('session rows: status, trials, participation, flow link', () => {
    const rows = sessionRows([session({ data: { evaluation: { participation: 5 }, flow: { dailySessionId: 'F1', order: 1 } } }), session({ id: 'S2', recordedAt: '2026-11-18T09:00:00.000Z', partial: true, data: { status: 'failed', errorOccurred: true } }), flow()]);
    expect(rows.map((r) => r.id)).toEqual(['S2', 'S1']); // flow records are not sessions; oldest first
    expect(rows[1]).toMatchObject({ status: 'completed', participation: 5, dailySessionId: 'F1', order: 1, day: '2026-11-18' });
    expect(rows[0]).toMatchObject({ status: 'failed', errorOccurred: true });
    expect(participationText(4)).toBe('4 / 5 (적극적으로 참여했어요)');
    expect(participationText(null)).toBe('-');
  });
  it('flow rows: plan statuses, the free daily text', () => {
    const [f] = flowRows([flow()]);
    expect(f).toMatchObject({ day: '2026-11-18', dailyEvaluation: '조금 어려웠어요', status: 'completed' });
    expect(f.plan.map((p) => [p.name, p.status, p.participation])).toEqual([['청기백기', 'completed', 4], ['노래 속 단어 찾기', 'failed', null]]);
  });
  it('tag counts leave out practice and invalid units; per activity: units, plain ratio of correct units', () => {
    expect(tagCounts([session()])).toEqual({ COR: 1, CRJ: 1, OMI: 1 });
    const [row] = tagCountsByActivity([session(), session({ id: 'S2' })]);
    expect(row).toMatchObject({ activityId: 'cheongbaek_flags', sessions: 2, units: 6, correct: 4 });
    expect(row.ratio).toBeCloseTo(4 / 6);
    expect(row.tags).toEqual({ COR: 2, CRJ: 2, OMI: 2 });
  });
  it('daily counts per day and activity', () => {
    const rows = dailyCounts([session(), session({ id: 'S2', recordedAt: '2026-11-18T16:00:00.000Z' }), session({ id: 'S3', activityId: 'song_word' })]);
    expect(rows.map((r) => [r.day, r.activityId, r.sessions, r.units])).toEqual([['2026-11-18', 'cheongbaek_flags', 1, 3], ['2026-11-18', 'song_word', 1, 3], ['2026-11-19', 'cheongbaek_flags', 1, 3]]);
  });
  it('participation summary reuses the home summary (streak, week)', () => {
    const s = participationSummary([flow(), flow({ id: 'F0', data: { startedAt: '2026-11-17T09:00:00.000Z', day: '2026-11-17' } })], '2026-11-18');
    expect(s).toMatchObject({ todayCompleted: 1, streak: 2 });
  });
  it('activity score: 가중치 미설정 with the real (all 0) weights; a number only with the PROVISIONAL flag', () => {
    expect(activityScoreText(session(), { useProvisional: false })).toBe('가중치 미설정');
    expect(activityScoreText(session(), { useProvisional: true })).toMatch(/^\d+점$/);
  });
  it('key names instead of raw codes', () => {
    expect([keyName('bu'), keyName('wd'), keyName('t'), keyName('space'), keyName('zzz')]).toEqual(['파랑 위', '흰색 아래', '세모', '스페이스', 'zzz']);
  });
});

describe('trial details', () => {
  it('per trial: sounds, key presses with names and times from the first sound, events, units', () => {
    const rec = session({ data: {
      raw: [{ type: 'press', trialId: 'b1', key: 'bu', timeStamp: 11500 }, { type: 'press', trialId: 'b1', key: 'space', timeStamp: 12000 }, { type: 'focusLoss', trialId: 'b1', reason: 'blur', atMs: 11000, mode: 'check' }, { type: 'skipped', trialId: 'b2' }],
      presented: [{ trialId: 'b1', role: 'instruction', index: 0, scheduledMs: 10000, onsetPerfMs: 10100 }],
      units: [unit('b1:i0', ['COR']), unit('b2:i0', ['OMI'])],
    } });
    const t = trialDetails(rec);
    const b1 = t.find((x) => x.trialId === 'b1');
    expect(b1.sounds).toEqual([{ role: 'instruction', roleKo: '지시 소리', index: 0, atMs: 0, placeholder: false }]);
    expect(b1.presses).toEqual([{ key: 'bu', name: '파랑 위', atMs: 1400 }, { key: 'space', name: '스페이스', atMs: 1900 }]);
    expect(b1.events).toEqual([{ type: 'focusLoss', reason: 'blur' }]);
    expect(b1.units[0]).toMatchObject({ id: 'b1:i0', tags: ['COR'] });
    expect(t.find((x) => x.trialId === 'b2').events).toEqual([{ type: 'skipped', reason: null }]);
    expect(settingsLines(rec)).toEqual([['windows', '{"hitEndMs":800}']]);
  });
});

describe('check memos', () => {
  const recs = [session({ id: 'm1', mode: 'check', recordedAt: '2026-11-18T10:00:00.000Z', data: { checkNotes: '키 안내가 헷갈렸다' } }), session({ id: 'm2', mode: 'check', recordedAt: '2026-11-19T10:00:00.000Z', data: { checkNotes: '  ' } }), session({ id: 'r1' })];
  it('only check-mode records, newest first; empty memos kept; one text for "copy all"', () => {
    const list = memoList(recs);
    expect(list.map((m) => m.id)).toEqual(['m2', 'm1']);
    expect(list[0].memo).toBe('');
    expect(memosText(list, (id) => `[${id}]`)).toBe('[2026-11-19T10:00:00.000Z] [cheongbaek_flags]\n(메모 없음)\n\n[2026-11-18T10:00:00.000Z] [cheongbaek_flags]\n키 안내가 헷갈렸다');
  });
});

describe('reading goes through the storage interface and never writes', () => {
  async function setup() {
    const real = createMemoryStorage();
    for (const r of [session({ id: 'a' }), flow(), session({ id: 'b', userId: 'P002' }), session({ id: 'c', userId: 'CHECK', mode: 'check', data: { checkNotes: 'x' } })]) await real.saveRecord(r);
    const calls = [];
    const spy = new Proxy(real, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { calls.push(k); return t[k](...a); } : t[k]) });
    return { spy, calls };
  }
  it('participants / records / export call only read methods', async () => {
    const { spy, calls } = await setup();
    const data = createCounselorData(spy);
    expect((await data.participants()).map((p) => p.userId).sort()).toEqual(['P001', 'P002']);
    expect((await data.recordsOf('P001')).map((r) => r.id).sort()).toEqual(['F1', 'a']);
    expect((await data.recordsOf('P001', ['check']))).toEqual([]);
    expect((await data.allRecords(['check'])).map((r) => r.id)).toEqual(['c']);
    expect((await data.recordById('a')).userId).toBe('P001');
    const one = JSON.parse(await data.exportText({ userId: 'P001' }));
    expect(one.format).toBe('audhat-records');
    expect(one.records.map((r) => r.id).sort()).toEqual(['F1', 'a']);
    expect(JSON.parse(await data.exportText({ includeModes: ['regular', 'check'] })).records).toHaveLength(4);
    expect(JSON.parse(await data.exportText({})).records.map((r) => r.mode)).not.toContain('check'); // modes are not mixed unless asked
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) expect(['getRecords', 'listRecords']).toContain(c);
  });
});
