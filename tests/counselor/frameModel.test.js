// The counselor frame model (old desktop layout): day sessions, labels, markers, trend axis and series. Pure functions, synthetic records.
import { describe, expect, it } from 'vitest';
import preset from '../../src/config/designerPreset.json';
import { spreadOverlaps } from '../../src/counselor/frame/trendChart.js';
import { EMPTY_ELEMENT_NOTICE, SMALL_N, TOTAL_UNAVAILABLE, elementsEmpty, blockStats, evaluateGroups, groupDaySessions, monthsOf, seriesTable, sessionKpis, sessionsOfActivity, tagDistribution, trendAxis, trendSeries, weeklyActivityTrend } from '../../src/counselor/frame/model.js';

const unit = (i, tag, rt = 500, attrs = {}) => ({ id: `t${i}:1`, tags: [tag], measures: tag === 'COR' ? { rt_ms: rt } : {}, attrs: { trialId: `t${i}`, ...attrs } });
const sess = (id, at, activityId = 'cheongbaek_flags', over = {}) => ({ id, userId: 'S-0001', activityId, sessionId: id, kind: 'session', recordedAt: at, mode: 'regular', partial: false, completedTrials: 4,
  data: { status: 'completed', units: ['COR', 'COR', 'OMI', 'COR'].map((t, i) => unit(i, t, 400 + i * 10)), raw: [], presented: [], settings: {}, ...(over.data ?? {}) }, ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'data')) });
const flow = (id, startedAt, status = 'completed', plan = []) => ({ id, userId: 'S-0001', activityId: 'daily_flow', sessionId: id, kind: 'flow', mode: 'regular', recordedAt: startedAt, data: { status, startedAt, plan, day: startedAt.slice(0, 10) } });
const inFlow = (s, fid, order = 1) => ({ ...s, data: { ...s.data, flow: { dailySessionId: fid, order } } });

const D1 = '2026-11-29T01:00:00.000Z'; const D2 = '2026-11-30T01:00:00.000Z'; const D2b = '2026-11-30T09:00:00.000Z';
const records = () => [
  flow('F1', D1, 'completed', [{ order: 1, activityId: 'cheongbaek_flags', name: '청기백기', status: 'completed' }]), inFlow(sess('a1', '2026-11-29T01:05:00.000Z'), 'F1'),
  flow('F2', D2, 'interrupted', [{ order: 1, activityId: 'cheongbaek_flags', name: '청기백기', status: 'aborted' }]), inFlow(sess('a2', '2026-11-30T01:05:00.000Z', 'cheongbaek_flags', { partial: true, data: { status: 'aborted' } }), 'F2'),
  flow('F3', D2b, 'completed'), inFlow(sess('a3', '2026-11-30T09:05:00.000Z', 'voice_reaction'), 'F3'),
  sess('old', '2026-11-20T01:00:00.000Z', 'song_word'),
  { ...sess('tst', '2026-11-30T05:00:00.000Z'), mode: 'test' },
];

describe('groupDaySessions', () => {
  it('one day session per flow record (+ one per old single session), oldest first, numbered per day; test records are left out', () => {
    const g = groupDaySessions(records());
    expect(g.map((x) => x.id)).toEqual(['old', 'F1', 'F2', 'F3']);
    expect(g.map((x) => x.label)).toEqual(['11/20-1', '11/29-1', '11/30-1', '11/30-2']);
    expect(g.map((x) => x.status)).toEqual(['completed', 'completed', 'interrupted', 'completed']);
    expect(g.find((x) => x.id === 'F2').partial).toBe(true); expect(g.find((x) => x.id === 'F1').partial).toBe(false);
    expect(g.find((x) => x.id === 'F1').sessions.map((s) => s.id)).toEqual(['a1']);
  });
  it('days are cut in Korea time', () => { expect(groupDaySessions([sess('late', '2026-11-29T16:00:00.000Z')])[0].day).toBe('2026-11-30'); });
});

describe('evaluateGroups: markers and scores', () => {
  const groups = groupDaySessions(records());
  it('scores come from the settings; without settings the element scores stay 미설정, never a number', () => {
    const none = evaluateGroups(groups, { settings: null });
    expect(Object.values(none.find((g) => g.id === 'F1').elements).every((e) => e.status === 'unset')).toBe(true);
    const ok = evaluateGroups(groups, { settings: preset });
    expect(ok.find((g) => g.id === 'F1').scores.cheongbaek_flags.status).toBe('ok');
    expect(ok.find((g) => g.id === 'F1').scores.cheongbaek_flags.value).toBeGreaterThan(0);
  });
  it('corrected = a record of the day was left out (and it no longer counts); earlier = stamped with another settings version', () => {
    const recs = records(); recs[1] = { ...recs[1], settingsUsed: { ownerType: 'DESIGNER', version: 1 } };
    const eg = evaluateGroups(groupDaySessions(recs), { settings: preset, excludedIds: ['a2'], selectedUsed: { ownerType: 'DESIGNER', version: 2 } });
    const f2 = eg.find((g) => g.id === 'F2');
    expect(f2.corrected).toBe(true); expect(f2.evals).toHaveLength(0); expect(f2.scores).toEqual({});
    expect(eg.find((g) => g.id === 'F1').earlier).toBe(true); expect(eg.find((g) => g.id === 'F3').earlier).toBe(false);
  });
  it('reaction time is the median per activity, kept apart from the scores', () => {
    const eg = evaluateGroups(groups, { settings: preset });
    expect(eg.find((g) => g.id === 'F1').rt.cheongbaek_flags).toBe(410);
  });
});

describe('trend axis and series', () => {
  const eg = evaluateGroups(groupDaySessions(records()), { settings: preset });
  it('"활동한 날만" = one slot per day session; "전부 보기" adds a "활동 없음" slot for every empty day', () => {
    const a = trendAxis(eg, { view: 'active' });
    expect(a.map((x) => x.label)).toEqual(['11/20-1', '11/29-1', '11/30-1', '11/30-2']);
    const all = trendAxis(eg, { view: 'all' });
    expect(all).toHaveLength(12); // 11/20 .. 11/30 = 11 days, 11/30 has two sessions
    expect(all.filter((x) => x.empty).length).toBe(8); expect(all.find((x) => x.empty).label).toBe('11/21');
  });
  it('a month filter keeps only that month and "전부 보기" spans the whole month', () => {
    expect(monthsOf(eg)).toEqual(['2026-11']);
    expect(trendAxis(eg, { view: 'all', month: '2026-11' })).toHaveLength(30 + 1);
    expect(trendAxis(eg, { view: 'active', month: '2026-10' })).toEqual([]);
  });
  it('activity series have points only where the activity has a score; markers flags travel with the point; tooltips name the flags', () => {
    const t = trendSeries(eg, { view: 'active' });
    const cb = t.activity.find((s) => s.id === 'cheongbaek_flags');
    expect(cb.points.map((p) => t.xs[p.i].label)).toEqual(['11/29-1', '11/30-1']);
    const p2 = cb.points[1]; expect(p2.flags.partial).toBe(true); expect(p2.tip).toContain('일부 완료');
    expect(t.reaction.find((s) => s.id === 'voice_reaction').points).toHaveLength(1);
  });
  it('an element with no weights has no points and is flagged unset (listed, not hidden)', () => {
    const t = trendSeries(evaluateGroups(groupDaySessions(records()), { settings: null }), { view: 'active' });
    expect(t.element).toHaveLength(5); expect(t.element.every((s) => s.points.length === 0)).toBe(true); expect(t.element.some((s) => s.unset)).toBe(true);
  });
  it('the table of a chart lists every slot and "-" where there is no point', () => {
    const t = trendSeries(eg, { view: 'all' }); const tb = seriesTable(t.xs, t.activity);
    expect(tb.head[0]).toBe('세션'); expect(tb.rows).toHaveLength(5); expect(tb.rows.find((r) => r[0].includes('활동 없음'))[0]).toBe('활동 없음 (11/21 ~ 11/28)');
  });
  it('there is no session total in the current scoring rules (explained, not invented)', () => { expect(TOTAL_UNAVAILABLE).toContain('세션 총점'); });
});

describe('chart table and polish helpers', () => {
  const xs = [{ label: '12/01-1', empty: false }, { label: '12/02', empty: true }, { label: '12/03', empty: true }, { label: '12/04', empty: true }, { label: '12/05-1', empty: false }, { label: '12/06', empty: true }];
  const series = [{ id: 'a', name: 'A', points: [{ i: 0, value: 70 }, { i: 4, value: 80 }] }];
  it('consecutive "활동 없음" days collapse into one table row; the chart data is untouched', () => {
    const before = JSON.stringify({ xs, series });
    const t = seriesTable(xs, series);
    expect(t.rows.map((r) => r[0])).toEqual(['12/01-1', '활동 없음 (12/02 ~ 12/04)', '12/05-1', '활동 없음 (12/06)']);
    expect(t.rows[0][1]).toBe('70'); expect(t.rows[1][1]).toBe('-'); expect(JSON.stringify({ xs, series })).toBe(before);
  });
  it('elementsEmpty is true only when no element has a point', () => {
    expect(elementsEmpty([{ points: [] }, { points: [] }])).toBe(true); expect(elementsEmpty([{ points: [] }, { points: [{ i: 0, value: 1 }] }])).toBe(false);
    expect(EMPTY_ELEMENT_NOTICE).toBe('요소 점수가 아직 없습니다. 가중치 미설정 또는 자료 없음');
  });
  it('points of different lines at the same x and y are spread sideways; far-apart points and the values stay as they are', () => {
    const pts = [{ x: 100, y: 50, p: { value: 1 } }, { x: 100, y: 54, p: { value: 2 } }, { x: 100, y: 52, p: { value: 3 } }, { x: 100, y: 200, p: { value: 4 } }, { x: 160, y: 50, p: { value: 5 } }];
    spreadOverlaps(pts);
    expect(new Set(pts.slice(0, 3).map((q) => q.x)).size).toBe(3); expect(Math.min(...pts.slice(0, 3).map((q) => q.x))).toBeLessThan(100);
    expect(pts[3].x).toBe(100); expect(pts[4].x).toBe(160); expect(pts.map((q) => q.p.value)).toEqual([1, 2, 3, 4, 5]); expect(pts.map((q) => q.y)).toEqual([50, 54, 52, 200, 50]);
  });
});

describe('one activity session', () => {
  const eg = evaluateGroups(groupDaySessions(records()), { settings: preset });
  const s = sessionsOfActivity(eg.find((g) => g.id === 'F1'), 'cheongbaek_flags')[0];
  it('small-n warning below the (provisional) threshold, with the count', () => {
    const k = sessionKpis(s, eg.find((g) => g.id === 'F1'));
    expect(SMALL_N.threshold).toBe(10); expect(SMALL_N.provisional).toBe(true);
    expect(k.small).toBe(true); expect(k.smallN).toBe(4); expect(k.completedTrials).toBe(4); expect(k.statusLabel).toBe('완료'); expect(k.durationMs).toBeNull();
    expect(sessionKpis(s, eg.find((g) => g.id === 'F1'), { threshold: 3, provisional: true }).small).toBe(false);
  });
  it('tag distribution and block stats (no block numbers = one block, said so)', () => {
    const d = tagDistribution(s); expect(d[0]).toMatchObject({ tag: 'COR', count: 3 }); expect(d.find((x) => x.tag === 'OMI').kind).toBe('error');
    const b = blockStats(s); expect(b.hasBlocks).toBe(false); expect(b.rows).toHaveLength(1); expect(b.rows[0]).toMatchObject({ n: 4, correct: 3 });
  });
  it('block numbers in the unit attributes give one row per block', () => {
    const r = sess('blk', D1, 'cheongbaek_flags', { data: { status: 'completed', units: [unit(0, 'COR', 400, { block: 0 }), unit(1, 'OMI', 400, { block: 0 }), unit(2, 'COR', 450, { block: 1 })], raw: [], presented: [], settings: {} } });
    const e = evaluateGroups(groupDaySessions([r]), { settings: preset })[0];
    expect(blockStats(e.evals[0]).rows.map((x) => [x.block, x.n])).toEqual([[0, 2], [1, 1]]);
  });
});

describe('weeklyActivityTrend', () => {
  it('weekly means of one activity; records under another settings version are left out and counted', () => {
    const recs = [sess('w1', '2026-11-01T01:00:00.000Z'), sess('w2', '2026-11-09T01:00:00.000Z'), sess('w3', '2026-11-10T01:00:00.000Z', 'cheongbaek_flags', { settingsUsed: { ownerType: 'DESIGNER', version: 1 } })];
    const eg = evaluateGroups(groupDaySessions(recs), { settings: preset, selectedUsed: { ownerType: 'DESIGNER', version: 2 } });
    const w = weeklyActivityTrend(eg, 'cheongbaek_flags');
    expect(w.weeks.map((x) => x.week)).toEqual([1, 2]); expect(w.excludedEarlier).toBe(1); expect(w.sessions).toBe(2);
  });
});
