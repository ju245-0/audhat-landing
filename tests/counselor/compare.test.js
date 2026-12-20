// @vitest-environment jsdom
// 상세 > 비교: the model helpers (SYNTHETIC evaluated groups) and the four drawings.
import { describe, expect, it } from 'vitest';
import { activityComparison, blockComparison, comparePool, orderComparison } from '../../src/counselor/frame/compareModel.js';
import { groupedBars, seriesLegend } from '../../src/counselor/frame/compareChart.js';
import { createComparePanel } from '../../src/counselor/frame/comparePanel.js';
import { chartWithTable } from '../../src/counselor/frame/screens.js';

const u = (block, tag, rt) => ({ tags: [tag], measures: { rt_ms: rt }, attrs: { block } });
const ev = (activityId, order, units, score = { status: 'ok', value: 50 }) => ({ record: { activityId, data: { flow: { order } } }, counted: units, ev: { activityScore: score } });
const grp = (day, evals, scores, rt, extra = {}) => ({ id: day, day, evals, scores, rt, elements: {}, earlier: false, ...extra });
const g1 = grp('2026-12-01', [ev('a1', 1, [u(1, 'COR', 400), u(1, 'OMI', 600), u(2, 'COR', 500)], { status: 'ok', value: 80 }), ev('a2', 2, [u(1, 'COR', 700)], { status: 'unset', value: null })], { a1: { status: 'ok', value: 80 }, a2: { status: 'unset', value: null } }, { a1: 500, a2: 700 });
const g2 = grp('2026-12-02', [ev('a2', 1, [u(1, 'COR', 300)], { status: 'ok', value: 60 })], { a2: { status: 'ok', value: 60 } }, { a2: 300 });
const g3 = grp('2026-12-03', [ev('a1', 1, [u(1, 'COR', 100)], { status: 'ok', value: 10 })], { a1: { status: 'ok', value: 10 } }, { a1: 100 }, { earlier: true });

describe('compareModel', () => {
  it('comparePool: month filter; groups scored with other settings are left out of averages and counted', () => {
    const p = comparePool([g1, g2, g3], {}); expect(p.pool.map((g) => g.day)).toEqual(['2026-12-01', '2026-12-02']); expect(p.earlierDays).toBe(1);
    expect(comparePool([g1, { ...g2, day: '2027-01-02' }], { period: 'month', month: '2026-12' }).inPeriod).toHaveLength(1);
  });
  it('활동별: period average vs the selected day; unset stays 가중치 미설정 (not 0); a missing day is 기록 없음', () => {
    const rows = activityComparison([g1, g2], g1);
    const a1 = rows.find((r) => r.id === 'a1'); const a2 = rows.find((r) => r.id === 'a2');
    expect(a1.scoreAvg.value).toBe(80); expect(a1.scoreDay.value).toBe(80); expect(a1.rtAvg.value).toBe(500);
    expect(a2.scoreAvg.value).toBe(60); expect(a2.scoreDay).toEqual({ value: null, note: '가중치 미설정' }); expect(a2.rtDay.value).toBe(700);
    expect(activityComparison([g1, g2], g2).find((r) => r.id === 'a1').scoreDay).toEqual({ value: null, note: '기록 없음' });
  });
  it('블록별: mean over days of the right-item share and mean RT per block; activities without block numbers are skipped', () => {
    const out = blockComparison([g1, g2]);
    expect(out.a1).toEqual([{ block: 1, accuracy: 50, rt: 500, days: 1 }, { block: 2, accuracy: 100, rt: 500, days: 1 }]);
    expect(out.a2[0]).toMatchObject({ block: 1, accuracy: 100, days: 2 });
    expect(blockComparison([grp('d', [ev('x', 1, [{ tags: ['COR'], measures: {}, attrs: {} }])], {}, {})])).toEqual({});
  });
  it('순번별: groups by place in the day; a day with fewer activities leaves later orders to the days that have them; all-unset is null with the unset count', () => {
    const rows = orderComparison([g1, g2]);
    expect(rows.map((r) => [r.order, r.days])).toEqual([[1, 2], [2, 1]]);
    expect(rows[0].score).toBe(70); expect(rows[0].rt).toBe(400); // (80+60)/2, (500 + 300)/2 as the sessions' own medians
    expect(rows[1]).toMatchObject({ score: null, unset: 1 }); expect(rows[1].rt).toBe(700);
  });
});

describe('compareChart', () => {
  it('grouped bars: a value is a bar with its text, a missing value is text only (never a zero-width bar); series differ by fill; legend has one item per series', () => {
    const svg = groupedBars({ title: 't', categories: [{ label: 'A', cells: [{ value: 60 }, { value: null, note: '가중치 미설정' }] }], series: ['평균', '그날'], max: 100 });
    expect(svg.querySelectorAll('rect[stroke]').length).toBe(1); expect(svg.textContent).toContain('60'); expect(svg.textContent).toContain('가중치 미설정');
    expect(svg.querySelectorAll('pattern').length).toBe(1); expect(seriesLegend(['평균', '그날']).querySelectorAll('li').length).toBe(2);
  });
});

describe('comparePanel', () => {
  const mk = (ui, cur) => createComparePanel({ egroups: [g1, g2], ui, cur: () => cur, drawAll: () => {}, chartWithTable, lineBlock: () => document.createElement('div') });
  it('활동별 draws two charts with the selected day against the average; 블록별 has an activity picker; 순번별 two charts; no "판정"', () => {
    const ui = { period: 'all', month: null, cmp: 'activity' };
    const el = mk(ui, g1)(); expect(el.querySelectorAll('svg.chart-grouped').length).toBe(2); expect(el.textContent).toContain('선택한 날 (2026-12-01)'); expect(el.textContent).not.toContain('판정');
    ui.cmp = 'block'; const b = mk(ui, g1)(); expect(b.querySelector('.cmp-activity-select')).toBeTruthy(); expect(b.querySelectorAll('svg.chart-grouped').length).toBe(2);
    ui.cmp = 'order'; const o = mk(ui, g1)(); expect(o.querySelectorAll('svg.chart-grouped').length).toBe(2); expect(o.textContent).toContain('2번째 활동');
    ui.cmp = 'day'; expect(mk(ui, g1)().querySelectorAll('div').length).toBeGreaterThan(0);
  });
  it('no groups -> one empty line', () => {
    const el = createComparePanel({ egroups: [], ui: { period: 'all', month: null }, cur: () => null, drawAll: () => {}, chartWithTable, lineBlock: () => null })();
    expect(el.textContent).toContain('아직 기록이 없어요');
  });
});
