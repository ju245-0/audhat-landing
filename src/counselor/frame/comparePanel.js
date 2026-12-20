// 상세 > 비교 screen: 활동별 | 일자별 | 블록별 | 순번별 over the chosen period. Drawing only; the numbers come from ./compareModel.js and the existing evaluated groups.
import { h } from '../../ui/dom.js';
import { ACTIVITY_NAMES } from '../../designer/dictionary.js';
import { activityComparison, blockComparison, comparePool, orderComparison } from './compareModel.js';
import { groupedBars, seriesLegend } from './compareChart.js';
import { monthsOf, trendSeries } from './model.js';

export const COMPARE_TABS = Object.freeze([{ id: 'activity', label: '활동별' }, { id: 'day', label: '일자별' }, { id: 'block', label: '블록별' }, { id: 'order', label: '순번별' }]);
const nameOf = (id) => ACTIVITY_NAMES[id] ?? id;
const fmt = (c, unit = '') => (c?.value === null || c?.value === undefined ? (c?.note ?? '기록 없음') : `${Math.round(c.value)}${unit}`);
const cell = (v, unit = '', note = '기록 없음') => (Number.isFinite(v) ? { value: v, note: null } : { value: null, note });

/** @param {{ egroups: Array, ui: object, cur: Function, drawAll: Function, chartWithTable: Function, lineBlock: Function }} d */
export function createComparePanel({ egroups, ui, cur, drawAll, chartWithTable, lineBlock }) {
  const chart = (o, table) => chartWithTable({ chart: (width) => groupedBars({ ...o, width }), head: table.head, rows: table.rows, caption: o.title });
  const block = (title, ...kids) => h('section', { class: 'compare-block' }, h('h3', {}, title), ...kids.filter(Boolean));

  function controls(months) {
    const seg = (cur2, val, label, set, cls) => h('button', { type: 'button', class: `seg ${cls}`, 'aria-pressed': String(cur2 === val), onclick: () => { set(val); drawAll(); } }, label);
    const mIdx = months.indexOf(ui.month);
    return h('div', { class: 'frame-trend-controls compare-controls no-print' },
      h('div', { class: 'frame-ctrl' }, h('strong', {}, '기간:'), seg(ui.period, 'all', '처음부터', (v) => { ui.period = v; }, 'period-all'), seg(ui.period, 'month', '월별', (v) => { ui.period = v; ui.month = ui.month ?? months.at(-1) ?? null; }, 'period-month'),
        ui.period === 'month' && months.length ? [h('button', { type: 'button', class: 'month-prev', disabled: mIdx <= 0, onclick: () => { ui.month = months[mIdx - 1]; drawAll(); } }, '◀ 이전 달'),
          h('select', { class: 'month-select', 'aria-label': '년/월', onchange: (e) => { ui.month = e.target.value; drawAll(); } }, months.map((m) => h('option', { value: m, selected: m === ui.month }, m.replace('-', '년 ') + '월'))),
          h('button', { type: 'button', class: 'month-next', disabled: mIdx >= months.length - 1, onclick: () => { ui.month = months[mIdx + 1]; drawAll(); } }, '다음 달 ▶')] : null),
      h('div', { class: 'frame-ctrl frame-subtabs', role: 'tablist', 'aria-label': '비교 종류' }, COMPARE_TABS.map((t) => h('button', { type: 'button', class: `frame-tab sub-tab cmp-${t.id}`, role: 'tab', 'aria-selected': String(ui.cmp === t.id), onclick: () => { ui.cmp = t.id; drawAll(); } }, t.label))));
  }

  function byActivity(p, g) {
    const rows = activityComparison(p.pool, g);
    if (!rows.length) return h('p', { class: 'empty' }, '이 기간에는 비교할 기록이 없어요.');
    const series = ['기간 평균', g ? `선택한 날 (${g.day})` : '선택한 날'];
    const cats = (a, b, unit) => rows.map((r) => ({ label: nameOf(r.id), cells: [r[a], r[b]] }));
    const tbl = (a, b, unit) => ({ head: ['활동', series[0], series[1]], rows: rows.map((r) => [nameOf(r.id), fmt(r[a], unit), fmt(r[b], unit)]) });
    return h('div', {}, seriesLegend(series),
      block('활동 점수 (0~100)', chart({ title: '활동별 점수', categories: cats('scoreAvg', 'scoreDay'), series, max: 100 }, tbl('scoreAvg', 'scoreDay'))),
      block('반응시간 중앙값 (ms)', chart({ title: '활동별 반응시간', categories: cats('rtAvg', 'rtDay', ' ms'), series, max: Math.max(1000, ...rows.flatMap((r) => [r.rtAvg.value, r.rtDay.value]).filter(Number.isFinite)), unit: ' ms' }, tbl('rtAvg', 'rtDay', ' ms'))),
      h('p', { class: 'note' }, '기간 평균 = 활동한 날마다 낸 값의 평균이에요. 활동끼리 합산하거나 순위를 매기지 않아요.'));
  }

  function byDay(p) {
    const tr = trendSeries(p.pool, { view: 'active', month: null });
    if (!tr.xs.length) return h('p', { class: 'empty' }, '이 기간에는 점수가 있는 날이 없어요.');
    return h('div', {}, h('ul', { class: 'marker-legend', 'aria-label': '표식 설명' }, [['●', '하루 기록'], ['◎', '일부 완료'], ['★', '상담가 정정 반영']].map(([s, t]) => h('li', {}, h('span', { class: 'mk', 'aria-hidden': 'true' }, s), ` ${t}`))),
      lineBlock(tr, tr.activity, '일자별 활동 점수', 'cmp-day-score', 100, ''),
      lineBlock(tr, tr.reaction.filter((s) => s.hasRecords), '일자별 반응시간(ms) · 활동별 중앙값', 'cmp-day-rt', Math.max(1000, ...tr.reaction.flatMap((s) => s.points.map((q) => q.value))), ' ms'));
  }

  function byBlock(p) {
    const all = blockComparison(p.pool); const ids = Object.keys(all).sort();
    if (!ids.length) return h('p', { class: 'empty' }, '블록 번호가 기록된 활동이 이 기간에 없어요.');
    if (!ids.includes(ui.cmpAct)) ui.cmpAct = ids[0];
    const rows = all[ui.cmpAct];
    const pick = h('label', { class: 'frame-which' }, '활동 ', h('select', { class: 'cmp-activity-select', onchange: (e) => { ui.cmpAct = e.target.value; drawAll(); } }, ids.map((id) => h('option', { value: id, selected: id === ui.cmpAct }, nameOf(id)))));
    const cats = (key, unit) => rows.map((r) => ({ label: `블록 ${r.block} · ${r.days}일`, cells: [cell(r[key])] }));
    const tbl = (key, unit) => ({ head: ['블록', '값', '날 수'], rows: rows.map((r) => [`블록 ${r.block}`, Number.isFinite(r[key]) ? `${r[key]}${unit}` : '기록 없음', r.days]) });
    const maxRt = Math.max(1000, ...rows.map((r) => r.rt).filter(Number.isFinite));
    return h('div', {}, pick,
      block('블록별 정답 비율 (%)', chart({ title: `${nameOf(ui.cmpAct)} · 블록별 정답 비율`, categories: cats('accuracy'), series: ['날마다의 평균'], max: 100, unit: '%' }, tbl('accuracy', '%'))),
      block('블록별 평균 반응시간 (ms)', chart({ title: `${nameOf(ui.cmpAct)} · 블록별 반응시간`, categories: cats('rt'), series: ['날마다의 평균'], max: maxRt, unit: ' ms' }, tbl('rt', ' ms'))),
      h('p', { class: 'note' }, '블록별 값은 그 블록 문항 중 맞게 한 비율이에요(활동 점수를 블록별로 쪼갠 값이 아니에요). 여러 날의 값을 날마다 먼저 평균 낸 뒤 평균해요.'));
  }

  function byOrder(p) {
    const rows = orderComparison(p.pool);
    if (!rows.length) return h('p', { class: 'empty' }, '이 기간에는 비교할 기록이 없어요.');
    const unsetAny = rows.some((r) => r.unset > 0 && r.scoreN === 0);
    const cats = (key, unit) => rows.map((r) => ({ label: `${r.order}번째 활동 · ${r.days}일`, cells: [key === 'score' ? cell(r.score, '', r.unset ? '가중치 미설정' : '기록 없음') : cell(r.rt)] }));
    const tbl = (key, unit) => ({ head: ['순번', '값', '날 수', '활동'], rows: rows.map((r) => [`${r.order}번째`, Number.isFinite(r[key]) ? `${r[key]}${unit}` : (key === 'score' && r.unset ? '가중치 미설정' : '기록 없음'), r.days, r.activityIds.map(nameOf).join(', ')]) });
    return h('div', {},
      block('순번별 평균 점수 (0~100)', chart({ title: '순번별 점수', categories: cats('score'), series: ['평균'], max: 100 }, tbl('score', ''))),
      block('순번별 평균 반응시간 (ms)', chart({ title: '순번별 반응시간', categories: cats('rt'), series: ['평균'], max: Math.max(1000, ...rows.map((r) => r.rt).filter(Number.isFinite)), unit: ' ms' }, tbl('rt', ' ms'))),
      h('p', { class: 'note' }, `그날 몇 번째로 한 활동인지로 묶었어요. 같은 순번에도 날마다 다른 활동이 들어갈 수 있어서 활동 이름은 표에 적었어요.${unsetAny ? ' 가중치가 비어 있어 점수를 못 낸 순번은 「가중치 미설정」으로 보여요.' : ''}`));
  }

  return function comparePanel() {
    if (!ui.cmp) ui.cmp = 'activity';
    const months = monthsOf(egroups);
    if (ui.month && !months.includes(ui.month)) ui.month = months.at(-1) ?? null;
    const p = comparePool(egroups, { period: ui.period, month: ui.period === 'month' ? ui.month : null });
    const g = cur();
    const body = !egroups.length ? h('p', { class: 'empty' }, '이 참가자에게는 아직 기록이 없어요.') : ui.cmp === 'day' ? byDay(p) : ui.cmp === 'block' ? byBlock(p) : ui.cmp === 'order' ? byOrder(p) : byActivity(p, g);
    return h('div', { class: 'frame-compare' }, controls(months), p.earlierDays ? h('p', { class: 'note' }, `다른 설정으로 계산한 기록 ${p.earlierDays}일은 평균에서 뺐어요.`) : null, body);
  };
}
