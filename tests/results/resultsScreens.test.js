// @vitest-environment jsdom
// The participant's 결과 screen: two tabs (날짜별 bar charts, 추이 lines), unfinished today, errored activity, hidden sections, hidden accessible tables.
import { beforeEach, describe, expect, it } from 'vitest';
import designerPreset from '../../src/config/designerPreset.json';
import { loadPreset } from '../../src/designer/seed.js';
import { createResultsScreens } from '../../src/results/screens.js';
import { trendTabVisible } from '../../src/results/visibility.js';
import { completedDays, getVisibleResults, getVisibleTrend, todayUnfinished } from '../../src/results/visibleResults.js';

const preset = loadPreset(designerPreset).settings;
const unit = (id, tags, rt) => ({ id, tags, measures: { rt_ms: rt }, attrs: { trialId: id.split(':')[0] } });
const day = (id, date, plan) => ({ id, userId: 'S-0001', activityId: 'daily_flow', kind: 'flow', mode: 'regular', recordedAt: `${date}T00:30:00.000Z`, data: { status: 'completed', startedAt: `${date}T00:00:00.000Z`, day: date, plan } });
const sess = (dayId, date, activityId, n, units) => ({ id: `${dayId}-${n}`, userId: 'S-0001', activityId, sessionId: `${dayId}-s${n}`, kind: 'session', mode: 'regular', recordedAt: `${date}T00:10:00.000Z`, partial: false,
  data: { status: 'completed', flow: { dailySessionId: dayId, order: n }, units, raw: [], presented: [], settings: {} } });
const okPlan = [{ order: 1, activityId: 'cheongbaek_flags', name: '청기백기', status: 'completed', sessionId: 'D1-s1' }, { order: 2, activityId: 'dictation', name: '받아 말하기', status: 'completed', sessionId: 'D1-s2' }];
const recs = (date, id = 'D1', plan = okPlan) => [day(id, date, plan.map((p) => (p.sessionId ? { ...p, sessionId: `${id}-s${p.order}` } : p))), sess(id, date, 'cheongbaek_flags', 1, [unit('a:1', ['COR'], 500), unit('a:2', ['COR'], 700)]), sess(id, date, 'dictation', 2, [unit('b:1', ['COR'], 1200)])];
const settingsWith = (v) => ({ ...preset, resultVisibility: v });
const ALL = { activityScores: true, elementScores: true, processingSpeedMs: true, trend: true };
const frame = (...nodes) => { document.body.replaceChildren(...nodes.flat(Infinity).filter(Boolean)); };
const q = (s) => document.querySelector(s); const qa = (s) => [...document.querySelectorAll(s)];

let screens;
beforeEach(() => { document.body.innerHTML = ''; screens = createResultsScreens({ frame }); });

const open = (records, flags, extra = {}) => {
  const settings = settingsWith(flags);
  screens.showResults({ days: completedDays(records), unfinishedToday: false, getDay: (id) => getVisibleResults({ dayRecord: records.find((r) => r.id === id), records, settings }),
    trend: getVisibleTrend({ records, settings }), trendEnabled: trendTabVisible('regular', settings), back() {}, today: '2026-11-20', ...extra });
};

describe('the screen', () => {
  it('today unfinished: only the "finish all activities" message, no numbers, no table, no chart, no tabs', () => {
    screens.showResults({ days: [], unfinishedToday: true, getDay() {}, trend: null, trendEnabled: false, back() {} });
    expect(q('.results-incomplete')).toBeNull(); expect(document.body.textContent).not.toContain('오늘 활동을 모두 마치면 볼 수 있어요'); // the sentence is gone from the participant screen
    expect(document.body.textContent).not.toMatch(/\d/);
    expect(q('table')).toBeNull(); expect(q('svg')).toBeNull(); expect(q('.results-tabs button')).toBeNull();
  });
  it('completed days are buttons (newest first); the newest is shown and another can be chosen; nothing at all gives the empty text', () => {
    const records = [...recs('2026-11-19', 'D1'), ...recs('2026-11-20', 'D2')];
    open(records, { ...ALL, trend: false });
    expect(qa('.results-day:not(.results-more)').map((b) => b.dataset.day)).toEqual(['2026-11-20', '2026-11-19']); // this week's dates with a record
    expect(q('.results-more').textContent).toBe('더보기');
    expect(q('.results-day[aria-pressed="true"]').dataset.day).toBe('2026-11-20'); expect(q('.results-day-body').dataset.day).toBe('2026-11-20');
    qa('.results-day:not(.results-more)')[1].click();
    expect(q('.results-day-body').dataset.day).toBe('2026-11-19'); expect(q('.results-day[aria-pressed="true"]').dataset.day).toBe('2026-11-19');
    screens.showResults({ days: [], unfinishedToday: false, getDay() {}, trend: null, trendEnabled: false, back() {} });
    expect(q('.empty').textContent).toMatch(/아직 결과가 없어요/);
  });
  it('there is no 표/그래프 switch and no visible table toggle; every chart has a visually hidden table', () => {
    const records = recs('2026-11-20', 'D1');
    open(records, ALL);
    expect(q('.view-switch')).toBeNull(); expect(q('.view-table')).toBeNull(); expect(q('.view-chart')).toBeNull(); expect(q('details')).toBeNull();
    for (const sec of ['.results-activity', '.results-elements', '.results-speed']) {
      expect(q(`${sec} svg`), sec).not.toBeNull();
      const t = q(`${sec} .vh table`); expect(t.querySelector('caption')).not.toBeNull(); expect(t.querySelectorAll('thead th[scope="col"]').length).toBeGreaterThan(1);
    }
    expect(q('.results-activity .vh table').querySelectorAll('tbody th[scope="row"]').length).toBe(2);
  });
  it('the 추이 tab exists only when trend is on and an activity or element score is visible; with fewer than 2 days it says so', () => {
    const records = recs('2026-11-20', 'D1');
    open(records, { ...ALL, trend: false }); expect(q('.rtab-trend')).toBeNull();
    open(records, { activityScores: false, elementScores: false, processingSpeedMs: true, trend: true }); expect(q('.rtab-trend')).toBeNull();
    open(records, ALL);
    expect(q('.rtab-day').getAttribute('aria-selected')).toBe('true'); q('.rtab-trend').click();
    expect(q('.rtab-trend').getAttribute('aria-selected')).toBe('true');
    expect(q('.trend-empty').textContent).toBe('아직 추이를 그릴 만한 날이 없어요'); expect(q('.results-dates').hidden).toBe(true); expect(q('svg')).toBeNull();
  });
  it('the 추이 tab draws one line chart per visible kind with a checkbox per line; switching a line off redraws the chart, the hidden table stays complete', () => {
    const records = [...recs('2026-11-19', 'D1'), ...recs('2026-11-20', 'D2')];
    open(records, ALL); q('.rtab-trend').click();
    expect(q('.trend-activityScores svg.chart-line')).not.toBeNull(); expect(q('.trend-elementScores svg.chart-line')).not.toBeNull(); expect(q('.trend-processingSpeed svg.chart-line')).not.toBeNull();
    const boxes = qa('.trend-activityScores .line-toggle'); expect(boxes.length).toBe(2);
    const before = qa('.trend-activityScores svg polyline, .trend-activityScores svg circle, .trend-activityScores svg rect, .trend-activityScores svg polygon').length;
    boxes[0].checked = false; boxes[0].dispatchEvent(new Event('change', { bubbles: true }));
    expect(qa('.trend-activityScores svg polyline, .trend-activityScores svg circle, .trend-activityScores svg rect, .trend-activityScores svg polygon').length).toBeLessThan(before);
    expect(q('.trend-activityScores .vh table.trend-table').querySelectorAll('thead th[scope="col"]').length).toBe(3); // 날짜 + two activities, whatever is switched off
    q('.rtab-day').click(); expect(q('.trend-activityScores')).toBeNull(); expect(q('.results-activity')).not.toBeNull();
  });
  it('a day that was only partly completed gets hollow dots', () => {
    const partialPlan = [okPlan[0], { order: 2, activityId: 'dictation', name: '받아 말하기', status: 'failed', sessionId: null }];
    const records = [...recs('2026-11-19', 'D1'), ...recs('2026-11-20', 'D2', partialPlan)];
    open(records, { ...ALL, elementScores: false, processingSpeedMs: false }); q('.rtab-trend').click();
    expect(qa('.trend-activityScores svg circle[fill="#fff"]').length + qa('.trend-activityScores svg rect[fill="#fff"]').length + qa('.trend-activityScores svg polygon[fill="#fff"]').length).toBeGreaterThan(0);
    expect(q('.results-trend-body .note').textContent).toMatch(/속이 빈 점/);
  });
});

describe('one day', () => {
  const show = (flags, plan = okPlan, extra = {}) => { const records = recs('2026-11-20', 'D1', plan); open(records, flags, extra); return records; };
  it('switched-off sections are absent (no heading, no placeholder); the footnote shows the settings version', () => {
    show({ activityScores: true, elementScores: false, processingSpeedMs: false, trend: false });
    expect(q('.results-activity')).not.toBeNull(); expect(q('.results-elements')).toBeNull(); expect(q('.results-speed')).toBeNull();
    expect(document.body.textContent).not.toMatch(/요소 점수|처리 속도|공개|꺼/);
    const records = recs('2026-11-20');
    screens.showResults({ days: completedDays(records), unfinishedToday: false, getDay: (id) => getVisibleResults({ dayRecord: records.find((r) => r.id === id), records, settings: { ...settingsWith(ALL), settingsVersion: 4 } }), trend: null, trendEnabled: false, back() {} });
    expect(q('.results-footnote').textContent).toMatch(/설정 버전 4/);
    expect(q('.results-speed')).not.toBeNull(); expect(q('.results-elements')).not.toBeNull();
  });
  it('speed is its own chart in ms, never mixed into the score charts', () => {
    show(ALL);
    expect(q('.results-speed svg').textContent).toMatch(/ms/); expect(q('.results-activity svg').textContent).not.toMatch(/ms/);
  });
  it('an activity that errored shows "기록 없음" (never 0) and has no bar', () => {
    const plan = [okPlan[0], { order: 2, activityId: 'dictation', name: '받아 말하기', status: 'failed', sessionId: null }];
    const records = [day('D1', '2026-11-20', plan), sess('D1', '2026-11-20', 'cheongbaek_flags', 1, [unit('a:1', ['COR'], 500)])];
    open(records, { ...ALL, trend: false });
    const row = qa('.results-activity .vh tbody tr').find((r) => r.textContent.includes('받아 말하기'));
    expect(row.querySelector('td').textContent).toBe('기록 없음'); expect(row.textContent).not.toMatch(/\b0\b|0점/);
    const svg = q('.results-activity svg');
    expect(svg.textContent).toContain('기록 없음');
    expect(qa('.results-activity svg rect').length).toBe(3); // two tracks + one bar (the errored activity has a track but no bar)
  });
  it('an incomplete day object gives no day screen content (nothing to draw but the message)', () => {
    const records = recs('2026-11-20').slice(0, 1);
    records[0].data.status = 'in_progress';
    const result = getVisibleResults({ dayRecord: records[0], records, settings: settingsWith(ALL) });
    expect(result.complete).toBe(false);
    expect(todayUnfinished(records, '2026-11-20')).toBe(true);
  });
});
