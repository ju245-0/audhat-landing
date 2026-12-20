// The pivot chart panel of 추이: three selects (행, 열, 측정값) + 막대/선, the chart redrawn on every change, the table behind 표로 보기. Drawing only: the numbers come from ./pivot.js.
import { h } from '../../ui/dom.js';
import { groupedBars, seriesLegend } from './compareChart.js';
import { trendChart } from './trendChart.js';
import { DIMENSIONS, MEASURES, NONE, buildFacts, fmtCell, pivot } from './pivot.js';

const CATEGORICAL = new Set(['element', 'activity']);
/**
 * @param {{ egroups: Array, links: object|null, ui: object, chartWithTable: Function, redraw: Function }} d  (egroups = the groups of the period; links = doc.activityElementLinks)
 * @returns {(o: { kind: string, title: string, defaults: { row: string, col: string, measure: string } }) => HTMLElement}
 */
export function createPivotPanel({ egroups, links, ui, chartWithTable, redraw }) {
  const facts = buildFacts(egroups);
  return function pivotBlock({ kind, title, defaults }) {
    ui.pivot ??= {};
    const st = ui.pivot[kind] ??= { ...defaults, view: CATEGORICAL.has(defaults.row) ? 'bars' : 'lines' };
    if (st.col === st.row) st.col = NONE;
    const sel = (label, cls, value, options, set) => h('label', { class: 'pivot-ctrl' }, `${label} `, h('select', { class: cls, onchange: (e) => { set(e.target.value); redraw(); } }, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t))));
    const controls = h('div', { class: 'pivot-controls no-print' },
      sel('행', 'pivot-row', st.row, DIMENSIONS.map((d) => [d.id, d.label]), (v) => { st.row = v; st.view = CATEGORICAL.has(v) ? 'bars' : 'lines'; }),
      sel('열(선·막대 묶음)', 'pivot-col', st.col, [[NONE, '없음(전체)'], ...DIMENSIONS.filter((d) => d.id !== st.row).map((d) => [d.id, d.label])], (v) => { st.col = v; }),
      sel('값', 'pivot-measure', st.measure, MEASURES.map((m) => [m.id, m.label]), (v) => { st.measure = v; }),
      sel('모양', 'pivot-view', st.view, [['bars', '막대'], ['lines', '선']], (v) => { st.view = v; }));
    const r = pivot({ facts, row: st.row, col: st.col, measure: st.measure, links });
    const unit = st.measure === 'count' ? '' : ' ms'; const measureLabel = MEASURES.find((m) => m.id === st.measure).label;
    const head = [r.rowLabel, ...(st.col === NONE ? [measureLabel] : r.cols.map((c) => c.label))];
    const body = r.unset ? h('p', { class: 'frame-notice pivot-unset', role: 'status' }, `${UNSET}: 활동과 요소의 연결 비율이 아직 정해지지 않아 요소별 값을 그리지 않아요.`)
      : (!r.rows.length || r.values.every((row) => row.every((v) => v === null)) ? h('p', { class: 'empty' }, '이 기간에는 그릴 반응시간 기록이 없어요.')
        : chartWithTable({ chart: (width) => (st.view === 'bars' ? groupedBars(barSpec(r, title, unit, st, measureLabel, width)) : lineSpec(r, title, unit, width)),
          head, rows: r.rows.map((row, i) => [row.label, ...r.cols.map((_, j) => fmtCell(r.values[i][j], st.measure) ?? (r.notes[i][j] || '기록 없음'))]), caption: title }));
    return h('section', { class: `frame-trend-block pivot-block pivot-${kind}`, 'data-pivot': kind }, h('h3', {}, title), controls,
      st.view === 'bars' && st.col !== NONE && !r.unset ? seriesLegend(r.cols.map((c) => c.label)) : null, body,
      h('p', { class: 'note pivot-method' }, r.method ?? '활동 안의 시행마다의 반응시간을 모아 계산해요.', ' 값이 없는 칸은 비워 두고 0으로 그리지 않아요.'));
  };
}
const UNSET = '가중치 미설정';
const maxOf = (r) => Math.max(1, ...r.values.flat().filter((v) => v !== null));
function barSpec(r, title, unit, st, measureLabel, width) {
  const cats = r.rows.map((row, i) => ({ label: row.label, cells: r.cols.map((_, j) => ({ value: r.values[i][j], note: r.notes[i][j] || '기록 없음', text: r.values[i][j] === null ? null : `${fmtCell(r.values[i][j], st.measure)}${unit}` })) }));
  return { title, categories: cats, series: st.col === NONE ? [measureLabel] : r.cols.map((c) => c.label), max: maxOf(r), unit, width };
}
function lineSpec(r, title, unit, width) {
  const xs = r.rows.map((row) => ({ label: row.label, empty: false }));
  const series = r.cols.map((c, j) => ({ id: c.key, name: c.label, points: r.rows.flatMap((row, i) => (r.values[i][j] === null ? [] : [{ i, value: r.values[i][j], flags: {}, tip: `${row.label} · ${c.label} ${Math.round(r.values[i][j])}${unit}` }])) }));
  const m = maxOf(r);
  return trendChart({ xs, series, yMax: m <= 10 ? Math.ceil(m) : Math.ceil(m / 100) * 100, title, unit, width });
}
