// A small pivot over the reaction times of one participant: pick the row dimension, the column (series) dimension and the measure. PURE (no DOM).
// Facts = one per counted trial that has a reaction time (rt_ms), taken from the evaluated groups; nothing is scored or classified here.
// The element dimension is not a property of a trial: an element's cell is the weighted mean of the activities' own cells, weighted by the activity->element connection
// weights (doc.activityElementLinks, the same table the element scores use). Only activities with a number > 0 for that element count; an element with no weight set is "가중치 미설정".
import { ACTIVITY_NAMES, elementName } from '../../designer/dictionary.js';
import { MAIN_ELEMENT_IDS } from '../../designer/allocation.js';
import { orderedEvals } from './compareModel.js';

export const DIMENSIONS = Object.freeze([{ id: 'element', label: '청각 요소' }, { id: 'activity', label: '활동' }, { id: 'day', label: '날짜' }, { id: 'week', label: '주차' }, { id: 'block', label: '블록' }, { id: 'order', label: '하루 중 순번' }]);
export const MEASURES = Object.freeze([{ id: 'median', label: '중앙값 반응시간(ms)' }, { id: 'mean', label: '평균 반응시간(ms)' }, { id: 'count', label: '시행 수' }]);
export const NONE = 'none';
export const ELEMENT_METHOD = '활동 반응시간을 요소 연결 비율로 가중평균한 값이에요(연결 비율이 있는 활동만 써요). 시행 수는 연결된 활동의 시행 수 합이에요.';
export const UNSET_NOTE = '가중치 미설정';
const dimLabel = (id) => DIMENSIONS.find((d) => d.id === id)?.label ?? id;

const median = (v) => { const s = [...v].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const MEASURE_FN = { median, mean, count: (v) => v.length };
const blockOf = (u) => u.attrs?.block ?? u.attrs?.blockIndex ?? null;

/** [{ activity, day, week (1-based, 7-day buckets from the first day), block (null = not saved), order, rt }] */
export function buildFacts(egroups) {
  const t0 = egroups.length ? Math.min(...egroups.map((g) => Date.parse(`${g.day}T00:00:00Z`))) : 0;
  const facts = [];
  for (const g of egroups) {
    const week = Math.floor((Date.parse(`${g.day}T00:00:00Z`) - t0) / (7 * 86400000)) + 1;
    for (const { s, order } of orderedEvals(g)) for (const u of s.counted) {
      const rt = u.measures?.rt_ms; if (!Number.isFinite(rt)) continue;
      facts.push({ activity: s.record.activityId, day: g.day, week, block: blockOf(u), order, rt });
    }
  }
  return facts;
}

const keyOf = (f, dim) => (dim === NONE ? 'all' : (f[dim] === null || f[dim] === undefined ? '-' : String(f[dim])));
function labelOf(dim, key) {
  if (dim === NONE) return '전체';
  if (dim === 'activity') return ACTIVITY_NAMES[key] ?? key;
  if (dim === 'element') return elementName(key);
  if (dim === 'week') return `${key}주차`;
  if (dim === 'block') return key === '-' ? '블록 번호 없음' : `블록 ${key}`;
  if (dim === 'order') return `${key}번째 활동`;
  return key;
}
const sortKeys = (dim, keys) => {
  if (dim === 'activity') { const o = Object.keys(ACTIVITY_NAMES); return [...keys].sort((a, b) => (o.indexOf(a) < 0 ? 99 : o.indexOf(a)) - (o.indexOf(b) < 0 ? 99 : o.indexOf(b)) || (a < b ? -1 : 1)); }
  if (dim === 'week' || dim === 'order') return [...keys].sort((a, b) => Number(a) - Number(b));
  if (dim === 'block') return [...keys].sort((a, b) => (a === '-') - (b === '-') || (Number.isNaN(Number(a)) || Number.isNaN(Number(b)) ? (a < b ? -1 : 1) : Number(a) - Number(b)));
  return [...keys].sort();
};

/**
 * @param {{ facts: Array, row: string, col?: string, measure: string, links?: object }} o  links = doc.activityElementLinks
 * @returns {{ rows: [{key,label}], cols: [{key,label}], values: (number|null)[][] (rows x cols), notes: string[][] (why a cell is empty: '' | 가중치 미설정 | 기록 없음),
 *   unset: boolean (element used and no element has a weight: nothing to draw), method: string|null, measure, row, col }}
 */
export function pivot({ facts, row, col = NONE, measure, links = null }) {
  const fn = MEASURE_FN[measure]; if (!fn) throw new Error(`unknown measure ${measure}`);
  if (row === NONE || row === col) throw new Error('row and column must differ');
  const useEl = row === 'element' || col === 'element';
  const other = row === 'element' ? col : (col === 'element' ? row : null); // the axis that stays an ordinary dimension when an element is on the other
  let rowKeys; let colKeys; let cell; let unset = false; let unsetKeys = new Set();
  if (!useEl) {
    const by = new Map(); for (const f of facts) { const k = `${keyOf(f, row)}\u0000${keyOf(f, col)}`; if (!by.has(k)) by.set(k, []); by.get(k).push(f.rt); }
    rowKeys = sortKeys(row, [...new Set(facts.map((f) => keyOf(f, row)))]); colKeys = sortKeys(col, [...new Set(facts.map((f) => keyOf(f, col)))]);
    cell = (r, c) => { const v = by.get(`${r}\u0000${c}`); return v ? fn(v) : null; };
  } else {
    const weights = (e) => Object.fromEntries(Object.keys(ACTIVITY_NAMES).map((a) => [a, links?.[a]?.[e]]).filter(([, w]) => typeof w === 'number' && w > 0));
    const W = Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => [e, weights(e)]));
    unsetKeys = new Set(MAIN_ELEMENT_IDS.filter((e) => Object.keys(W[e]).length === 0));
    unset = unsetKeys.size === MAIN_ELEMENT_IDS.length;
    const by = new Map(); for (const f of facts) { const k = `${f.activity}\u0000${keyOf(f, other ?? NONE)}`; if (!by.has(k)) by.set(k, []); by.get(k).push(f.rt); }
    const otherKeys = sortKeys(other ?? NONE, [...new Set(facts.map((f) => keyOf(f, other ?? NONE)))]);
    const elKeys = MAIN_ELEMENT_IDS;
    const elCell = (e, o) => {
      const parts = Object.entries(W[e]).map(([a, w]) => { const v = by.get(`${a}\u0000${o}`); return v ? { w, v: fn(v), n: v.length } : null; }).filter(Boolean);
      if (!parts.length) return null;
      return measure === 'count' ? parts.reduce((s, p) => s + p.n, 0) : parts.reduce((s, p) => s + p.w * p.v, 0) / parts.reduce((s, p) => s + p.w, 0);
    };
    rowKeys = row === 'element' ? elKeys : otherKeys; colKeys = col === 'element' ? elKeys : otherKeys;
    cell = (r, c) => (row === 'element' ? elCell(r, c) : elCell(c, r));
  }
  const rows = rowKeys.map((k) => ({ key: k, label: labelOf(row, k) })); const cols = colKeys.map((k) => ({ key: k, label: labelOf(col, k) }));
  const isUnsetEl = (axis, k) => axis === 'element' && unsetKeys.has(k);
  const values = rows.map((r) => cols.map((c) => (unset || isUnsetEl(row, r.key) || isUnsetEl(col, c.key) ? null : cell(r.key, c.key))));
  const notes = rows.map((r, i) => cols.map((c, j) => (values[i][j] !== null ? '' : (isUnsetEl(row, r.key) || isUnsetEl(col, c.key) ? UNSET_NOTE : '기록 없음'))));
  return { rows, cols, values, notes, unset, method: useEl ? ELEMENT_METHOD : null, measure, row, col, rowLabel: dimLabel(row), colLabel: col === NONE ? '' : dimLabel(col) };
}
export const fmtCell = (v, measure) => (v === null ? null : (measure === 'count' ? String(Math.round(v)) : `${Math.round(v)}`));
