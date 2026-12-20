// 연결 행렬 보기 (설계자 모드 ①→②, ②→요소). PURE. 저장 형식은 그대로이고, 토글은 표 칸 값에서 파생된다:
//   빈칸(null) = ◌ 미정 · 0 = ○ 끊김(관계 없음) · 숫자 > 0 = ● 연결. 미정은 0이 아니다.
// 토글을 바꾸는 일은 기존 applyTable 로 칸 값을 쓰는 것뿐이라, 예시 표식·검증·버전 저장은 지금 규칙 그대로다.
import { ELEMENT_IDS, TIME_ELEMENT_ID, TRIAL_COUNT_COLUMN, elementName, tagsOf } from './dictionary.js';
import { applyTable, getTable, predicateOf, rowKind } from './model.js';
import { evaluateWithSettings } from './evaluate.js';
import { sampleUnits } from './sample.js';

export const LINK = Object.freeze({ UNSET: 'unset', ON: 'on', OFF: 'off' });
export const LINK_SYMBOL = Object.freeze({ unset: '◌', on: '●', off: '○' });
export const LINK_LABEL = Object.freeze({ unset: '미정', on: '연결', off: '끊김(관계 없음)' });
export const WEIGHT_RULE_TEXT = '분모가 있으면 분자와 분모의 가중치는 각각 합 1로 환산돼요.';
export const NO_DEN_RULE_TEXT = '분모가 없으면 입력값 그대로 더해요.';
export const SAMPLE_NOTE = '결과는 내장 예시 자료(가짜 시행 10개)로 계산해요. 일부 칸은 값이 안 나올 수 있어요.';
export const MATRIX_KINDS = Object.freeze(['calcValueMaps', 'indicatorMaps', 'elementMaps']);

export const linkState = (v) => (v === null || v === undefined ? LINK.UNSET : (v > 0 ? LINK.ON : LINK.OFF));
/** Click order: 미정 -> ● -> ○ -> ● ... (going back to 미정 is the separate Shift+click). */
export const nextLink = (state) => (state === LINK.ON ? LINK.OFF : LINK.ON);
/** The cell value a toggle state writes. Turning ON keeps a weight that is already there, else writes 1. */
export const linkValue = (state, current = null) => (state === LINK.UNSET ? null : (state === LINK.OFF ? 0 : (typeof current === 'number' && current > 0 ? current : 1)));

const valueRows = (settings, act) => settings.calcValueMaps?.[act] ?? {};
const isTimeValue = (row) => rowKind(row) === 'aggregate' || row?.type === 'time_ms';
const partsOf = (kind, act) => ['num', 'den'].map((p) => `${kind}/${act}/${p}`);

/**
 * The matrix of one activity. Rows = targets (calculated values or the six elements), columns = inputs (tags + trial_count, or the activity's values).
 * Each cell has a numerator and a denominator toggle. `locked` columns (time values vs. ratio values, see checkTimeSeparation) cannot be newly connected.
 */
export function matrixView(settings, kind, act) {
  if (!MATRIX_KINDS.includes(kind)) throw new RangeError(`no matrix for ${kind}`);
  const [numT, denT] = partsOf(kind, act).map((id) => getTable(settings, id));
  const vrows = valueRows(settings, act);
  const cols = numT.cols.map((c) => ({ id: c.id, label: kind === 'elementMaps' ? c.id : (c.id === TRIAL_COUNT_COLUMN ? 'trial_count' : c.id), time: kind === 'elementMaps' && isTimeValue(vrows[c.id]) }));
  const rows = numT.rows.map((r) => {
    const raw = settings[kind]?.[act]?.[r.id];
    const mode = kind === 'calcValueMaps' ? rowKind(raw) : 'map';
    const label = kind === 'elementMaps' ? elementName(r.id) : (r.label ?? r.id);
    const cells = Object.fromEntries(cols.map((c) => {
      const nv = numT.cells[r.id]?.[c.id] ?? null; const dv = denT.cells[r.id]?.[c.id] ?? null;
      const lock = kind === 'elementMaps' ? (r.id === TIME_ELEMENT_ID ? !c.time : c.time) : false;
      return [c.id, { num: linkState(nv), den: linkState(dv), numValue: nv, denValue: dv, locked: lock ? (c.time ? '시간(ms) 값이라 정보처리속도에만 연결할 수 있어요' : '정보처리속도에는 시간(ms) 값만 연결할 수 있어요') : null }];
    }));
    return { id: r.id, label, mode, cells, hasRow: Boolean(raw) };
  });
  return { kind, act, cols, rows };
}

/** What the weight lines show for one row: only the CONNECTED (> 0) cells. */
export function weightLines(settings, kind, act, rowId) {
  const raw = settings[kind]?.[act]?.[rowId];
  const mode = kind === 'calcValueMaps' ? rowKind(raw) : 'map';
  if (mode === 'aggregate') return { mode, fn: raw.fn ?? 'mean', empty: false };
  if (mode === 'unit_ratio') {
    const n = predicateOf(raw, 'num'); const d = predicateOf(raw, 'den');
    return { mode, numMode: n.mode, numTags: n.tags, denMode: d.mode, denTags: d.tags, empty: n.tags.length === 0 && d.tags.length === 0 && n.mode !== 'all' };
  }
  const [numT, denT] = partsOf(kind, act).map((id) => getTable(settings, id));
  const pick = (t) => Object.entries(t.cells[rowId] ?? {}).filter(([, v]) => typeof v === 'number' && v > 0).map(([col, weight]) => ({ col, weight }));
  const unsetOf = (t) => Object.values(t.cells[rowId] ?? {}).filter((v) => v === null || v === undefined).length;
  const num = pick(numT); const den = pick(denT);
  const denAny = Object.values(denT.cells[rowId] ?? {}).some((v) => typeof v === 'number');
  return { mode, num, den, numUnset: unsetOf(numT), denUnset: denAny ? unsetOf(denT) : 0, passThrough: num.length === 1 && den.length === 0, empty: num.length === 0 && den.length === 0 };
}

const writeCell = (settings, kind, act, rowId, part, col, value) => {
  const id = `${kind}/${act}/${part}`;
  const row = { ...(getTable(settings, id).cells[rowId] ?? {}), [col]: value };
  return applyTable(settings, id, { cells: { [rowId]: row } });
};
/** Writes the toggle state (or a typed weight: a number, 0 or null) of one cell. Only this cell changes; its example mark goes away unless the number stays the same. */
export const setLink = (settings, kind, act, rowId, part, col, state) => {
  const current = getTable(settings, `${kind}/${act}/${part}`).cells[rowId]?.[col] ?? null;
  return writeCell(settings, kind, act, rowId, part, col, linkValue(state, current));
};
export const setWeight = (settings, kind, act, rowId, part, col, value) => writeCell(settings, kind, act, rowId, part, col, value);
/** Every still-undecided cell of the row becomes ○ (0), so the row can be calculated. The denominator is only filled when it is in use. */
export function disconnectUnset(settings, kind, act, rowId) {
  let next = settings;
  for (const part of ['num', 'den']) {
    const t = getTable(next, `${kind}/${act}/${part}`); const row = t.cells[rowId] ?? {};
    if (part === 'den' && !Object.values(row).some((v) => typeof v === 'number')) continue;
    const filled = Object.fromEntries(Object.entries(row).map(([c, v]) => [c, v === null || v === undefined ? 0 : v]));
    next = applyTable(next, `${kind}/${act}/${part}`, { cells: { [rowId]: filled } });
  }
  return next;
}

/** The result of one target with the (draft) settings on the built-in sample units. Pure; nothing is stored. */
export function resultOf(settings, kind, act, rowId, units = sampleUnits(act)) {
  const r = evaluateWithSettings(settings, act, units);
  return ({ elementMaps: r.elements, indicatorMaps: r.indicators, calcValueMaps: r.values })[kind][rowId] ?? null;
}
export { ELEMENT_IDS, tagsOf };
