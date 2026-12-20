// Designer settings document and its tables. PURE: no DOM, no storage, no clock.
//
// THE 3-STATE RULE (every weight cell):   null = UNSET ("미정")   0 = ZERO ("관계 없음")   a number > 0 = VALUE.
// UNSET is never 0: scoring treats UNSET as "not scorable" (가중치 미설정), ZERO as "no relation".
//
// Document: { schemaVersion, settingsVersion, savedAt, note,
//   activityScoreWeights: { act: { correct: cell, errors: { TAG: cell } } },
//   calcValueMaps:   { act: { valueId: { type, num: { col: cell }, den: { col: cell } } } },      ① tags -> ② calculated values   (cols: tags + trial_count)
//   indicatorMaps:   { act: { indicatorId: { label, direction, num: { valueId: cell }, den: {..} } } },   ② -> indicator
//   elementMaps:     { act: { elementId: { num: { valueId: cell }, den: {..} } } },                       ② -> element
//   activityElementLinks: { act: { elementId: cell } },
//   tagThresholds:   { act: { path: number | null } },
//   exampleCells?:   { tableId: { rowId: { colId: true } } }     starter ("예시") values, see example.js
//   personalization?: { ... }                                    개인화 배정 settings, see allocation.js }
// A missing key is UNSET (exampleCells / personalization are optional and absent in every older document).
import { ACTIVITY_IDS, CORRECT_ROW, DEFINITION_OPTIONS, DIRECTIONS, TIME_ELEMENT_ID, TIME_FNS, UNIT_RATIO_MODES, ELEMENT_IDS, SCHEMA_VERSION, TAG_DICTIONARY, TRIAL_COUNT_COLUMN, VALUE_TYPES, scoreRows, tagsOf } from './dictionary.js';
import { THRESHOLD_CATALOG, thresholdKey } from './thresholds.js';
import { MAIN_ELEMENT_IDS, validatePersonalization } from './allocation.js';
import { marksOf, withTableMarks } from './example.js';
import { predicateIsSubset } from '../scoring_v3/tags.js';
import { validateGuardianVisibility, validateResultVisibility } from '../results/visibility.js';
import { validateActivityDifficulty } from './difficulty.js';
import { validateReportSettings } from './reportSettings.js';

export const CELL = Object.freeze({ UNSET: 'unset', ZERO: 'zero', VALUE: 'value' });
export const CELL_LABEL = Object.freeze({ unset: '미정', zero: '관계 없음', value: '값' });
/** What a stored 0 means in this table: in the score table an error tag's 0 is the biggest deduction; elsewhere 0 = no relation. */
export const zeroLabel = (tableId, colId) => (tableId === 'activityScoreWeights' ? (colId === 'correct' ? '0 (점수 계산 불가)' : '0 (감점 최대)') : '0 (관계 없음)');
export const isCellValue = (v) => v === null || v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
export const cellState = (v) => (v === null || v === undefined ? CELL.UNSET : (v === 0 ? CELL.ZERO : CELL.VALUE));

export const MAP_KINDS = Object.freeze(['calcValueMaps', 'indicatorMaps', 'elementMaps']);
const clone = (v) => JSON.parse(JSON.stringify(v));
const sumOf = (cells) => Object.values(cells ?? {}).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);

export function createEmptySettings() {
  return {
    schemaVersion: SCHEMA_VERSION, settingsVersion: 0, savedAt: null, note: '',
    activityScoreWeights: {}, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: {}, tagThresholds: {},
  };
}

/** True when nothing is set anywhere (the app then behaves exactly as without designer mode). */
export function isAllUnset(settings) {
  if (!settings) return true;
  const cellsSet = (cells) => Object.values(cells ?? {}).some((v) => typeof v === 'number');
  for (const row of Object.values(settings.activityScoreWeights ?? {})) if (typeof row?.correct === 'number' || cellsSet(row?.errors)) return false;
  for (const kind of MAP_KINDS) for (const rows of Object.values(settings[kind] ?? {})) for (const row of Object.values(rows)) if (cellsSet(row.num) || cellsSet(row.den) || (row.kind && row.kind !== 'map')) return false;
  for (const links of Object.values(settings.activityElementLinks ?? {})) if (cellsSet(links)) return false;
  for (const o of Object.values(settings.tagThresholds ?? {})) if (cellsSet(o)) return false;
  return true;
}

// ---------------------------------------------------------------- tables (the editable matrices)
// A table = { id, title, rowLabel, rows: [{ id, attr?, attrs? }], cols: [{ id, label?, disabled? }], cells: { rowId: { colId: number|null } }, attrName?, attrOptions? }
export const TABLE_SCORE = 'activityScoreWeights';
export const TABLE_LINKS = 'activityElementLinks';
export const TABLE_THRESHOLDS = 'tagThresholds';

const ALL_SCORE_COLS = (() => { const s = new Set([CORRECT_ROW]); for (const a of ACTIVITY_IDS) for (const t of scoreRows(a)) s.add(t); return [...s]; })();

export function tableIds(settings) {
  const ids = [TABLE_SCORE, TABLE_LINKS, TABLE_THRESHOLDS];
  for (const kind of MAP_KINDS) for (const a of ACTIVITY_IDS) for (const part of ['num', 'den']) ids.push(`${kind}/${a}/${part}`);
  void settings;
  return ids;
}

const valueIdsOf = (settings, act) => Object.keys(settings.calcValueMaps?.[act] ?? {});

// ---- row definitions (see dictionary.js): a calcValueMaps row is a weighted map (default), a unit_ratio or a time (aggregate) value
export const DEF_FIELDS = Object.freeze(['type', 'kind', 'numMode', 'denMode', 'fn']);
export const rowKind = (row) => (row?.kind === 'unit_ratio' || row?.kind === 'aggregate' ? row.kind : 'map');
/** The text of the row-definition select for one side ('num' | 'den'). */
export function definitionText(row, part) {
  if (rowKind(row) === 'unit_ratio') return `unit_ratio:${(part === 'num' ? row.numMode : row.denMode) ?? (part === 'num' ? 'any' : 'all')}`;
  if (rowKind(row) === 'aggregate') return `time:${row.fn ?? 'mean'}`;
  return row?.type ?? 'count';
}
/** The tag set of one side of a unit_ratio row: a cell above 0 = in the set. */
export const tagSetOf = (row, part) => Object.entries(row?.[part] ?? {}).filter(([, v]) => typeof v === 'number' && v > 0).map(([k]) => k);
/** { mode, tags } of one side of a unit_ratio row. */
export const predicateOf = (row, part) => ({ mode: (part === 'num' ? row.numMode : row.denMode) ?? (part === 'num' ? 'any' : 'all'), tags: tagSetOf(row, part) });
function applyDefinition(row, part, text) {
  if (VALUE_TYPES.includes(text)) { row.type = text; for (const k of ['kind', 'numMode', 'denMode', 'fn']) delete row[k]; return; }
  const [what, arg] = String(text).split(':');
  if (what === 'unit_ratio' && UNIT_RATIO_MODES.includes(arg)) { row.kind = 'unit_ratio'; row.type = 'rate'; delete row.fn; row.numMode ??= 'any'; row.denMode ??= 'all'; row[part === 'num' ? 'numMode' : 'denMode'] = arg; return; }
  if (what === 'time' && TIME_FNS.includes(arg)) { row.kind = 'aggregate'; row.type = 'time_ms'; row.fn = arg; delete row.numMode; delete row.denMode; return; }
  throw new TypeError(`"${text}": 알 수 없는 계산값 종류예요`);
}

function getTableCore(settings, id) {
  if (id === TABLE_SCORE) {
    const cells = {};
    for (const a of ACTIVITY_IDS) {
      const w = settings.activityScoreWeights?.[a] ?? {};
      cells[a] = { [CORRECT_ROW]: w.correct ?? null, ...Object.fromEntries(scoreRows(a).filter((t) => t !== CORRECT_ROW).map((t) => [t, w.errors?.[t] ?? null])) };
    }
    return {
      id, title: '활동 점수 가중치 (태그별)', rowLabel: '활동', rows: ACTIVITY_IDS.map((a) => ({ id: a })), cols: ALL_SCORE_COLS.map((c) => ({ id: c, label: c === CORRECT_ROW ? '맞음(공통)' : c })),
      cells, enabled: (r, c) => scoreRows(r).includes(c),
    };
  }
  if (id === TABLE_LINKS) {
    return {
      id, title: '활동–요소 연결 (요소로 가는 활동의 가중치)', rowLabel: '활동', rows: ACTIVITY_IDS.map((a) => ({ id: a })), cols: ELEMENT_IDS.map((e) => ({ id: e })),
      cells: Object.fromEntries(ACTIVITY_IDS.map((a) => [a, Object.fromEntries(ELEMENT_IDS.map((e) => [e, settings.activityElementLinks?.[a]?.[e] ?? null]))])), enabled: () => true,
    };
  }
  if (id === TABLE_THRESHOLDS) {
    const rows = THRESHOLD_CATALOG.map((t) => ({ id: thresholdKey(t), attr: t.unit, def: t.default, kind: t.kind, label: `${t.activityId} · ${t.label}` }));
    return { id, title: '태그 기준값 (비우면 기본값 사용)', rowLabel: '기준값', attrName: '단위', rows, cols: [{ id: 'value', label: '재정의' }], cells: Object.fromEntries(THRESHOLD_CATALOG.map((t) => [thresholdKey(t), { value: settings.tagThresholds?.[t.activityId]?.[t.path] ?? null }])), enabled: () => true, noZeroState: true };
  }
  const [kind, act, part] = id.split('/');
  if (!MAP_KINDS.includes(kind) || !ACTIVITY_IDS.includes(act) || !['num', 'den'].includes(part)) throw new RangeError(`unknown table "${id}"`);
  const rowsObj = settings[kind]?.[act] ?? {};
  let cols;
  let rowAttr = {};
  if (kind === 'calcValueMaps') { cols = [...tagsOf(act), TRIAL_COUNT_COLUMN].map((c) => ({ id: c })); rowAttr = { name: '종류', options: DEFINITION_OPTIONS, get: (r) => definitionText(r, part) }; }
  else { cols = valueIdsOf(settings, act).map((c) => ({ id: c })); if (kind === 'indicatorMaps') rowAttr = { name: '방향', options: DIRECTIONS, get: (r) => r.direction ?? 'higher' }; }
  const rows = kind === 'elementMaps' ? ELEMENT_IDS.map((e) => ({ id: e })) : Object.keys(rowsObj).map((rid) => ({ id: rid, label: rowsObj[rid].label }));
  if (rowAttr.name) for (const r of rows) r.attr = rowAttr.get(rowsObj[r.id] ?? {});
  const cells = Object.fromEntries(rows.map((r) => [r.id, Object.fromEntries(cols.map((c) => [c.id, rowsObj[r.id]?.[part]?.[c.id] ?? null]))]));
  return { id, title: `${kind} · ${act} · ${part === 'num' ? '분자' : '분모'}`, rowLabel: kind === 'calcValueMaps' ? '② 계산값' : (kind === 'indicatorMaps' ? '지표' : '요소'), attrName: rowAttr.name, attrOptions: rowAttr.options, rows, cols, cells, enabled: () => true, editableRows: kind !== 'elementMaps' };
}

/** The table (see above) plus `marks`: { rowId: { colId: true } } = the cells that hold an example value. */
export function getTable(settings, id) {
  const t = getTableCore(settings, id);
  t.marks = marksOf(settings, id);
  return t;
}

/**
 * A new settings document with the table's cells (and row attributes) replaced. Cells of rows / columns that do not exist are ignored.
 * Example markers: with `marks` given ({ rowId: { colId: true } }) the rows in `cells` take exactly those markers; without it a marker stays only
 * while its cell keeps the same number (an edited cell loses it). A marker never stays on a blank cell.
 */
export function applyTable(settings, id, { cells, attrs = {}, marks } = {}) {
  const before = getTableCore(settings, id).cells;
  const next = applyTableCore(settings, id, { cells, attrs });
  const after = getTableCore(next, id).cells;
  const old = marksOf(settings, id);
  const out = {};
  const rowIds = new Set([...Object.keys(old), ...Object.keys(marks ?? {})]);
  for (const r of rowIds) {
    const touched = Object.prototype.hasOwnProperty.call(cells ?? {}, r);
    const cols = new Set([...Object.keys(old[r] ?? {}), ...Object.keys(marks?.[r] ?? {})]);
    for (const c of cols) {
      const v = after[r]?.[c];
      if (typeof v !== 'number') continue;
      let keep;
      if (!touched) keep = old[r]?.[c] === true;
      else if (marks) keep = marks[r]?.[c] === true;
      else keep = old[r]?.[c] === true && before[r]?.[c] === v;
      if (keep) (out[r] ??= {})[c] = true;
    }
  }
  return withTableMarks(next, id, out);
}

function applyTableCore(settings, id, { cells, attrs = {} }) {
  const next = clone(settings);
  const check = (v, where) => { if (!isCellValue(v)) throw new TypeError(`${where}: a weight must be blank, 0 or a number >= 0 (got ${v})`); };
  if (id === TABLE_SCORE) {
    for (const a of ACTIVITY_IDS) {
      const row = cells[a]; if (!row) continue;
      const out = { correct: null, errors: {} };
      for (const [c, v] of Object.entries(row)) {
        check(v, `${a}.${c}`);
        if (!scoreRows(a).includes(c) || v === null || v === undefined) continue;
        if (c === CORRECT_ROW) out.correct = v; else out.errors[c] = v;
      }
      if (out.correct === null && Object.keys(out.errors).length === 0) delete next.activityScoreWeights[a]; else next.activityScoreWeights[a] = out;
    }
    return next;
  }
  if (id === TABLE_LINKS) {
    for (const a of ACTIVITY_IDS) {
      const out = {};
      for (const [e, v] of Object.entries(cells[a] ?? {})) { check(v, `${a}.${e}`); if (ELEMENT_IDS.includes(e) && typeof v === 'number') out[e] = v; }
      if (Object.keys(out).length) next.activityElementLinks[a] = out; else delete next.activityElementLinks[a];
    }
    return next;
  }
  if (id === TABLE_THRESHOLDS) {
    next.tagThresholds = {};
    for (const t of THRESHOLD_CATALOG) {
      const v = cells[thresholdKey(t)]?.value;
      if (v === null || v === undefined) continue;
      check(v, thresholdKey(t));
      (next.tagThresholds[t.activityId] ??= {})[t.path] = v;
    }
    return next;
  }
  const [kind, act, part] = id.split('/');
  getTableCore(settings, id); // throws for an unknown table
  next[kind][act] ??= {};
  const rows = next[kind][act];
  for (const [rid, row] of Object.entries(cells)) {
    if (kind !== 'elementMaps' && !rows[rid]) rows[rid] = kind === 'calcValueMaps' ? { type: 'count', num: {}, den: {} } : { label: rid, direction: 'higher', num: {}, den: {} };
    if (kind === 'elementMaps' && !ELEMENT_IDS.includes(rid)) continue;
    rows[rid] ??= { num: {}, den: {} };
    const out = {};
    for (const [c, v] of Object.entries(row)) { check(v, `${rid}.${c}`); if (typeof v === 'number') out[c] = v; }
    rows[rid][part] = out;
    if (attrs[rid] !== undefined) { if (kind === 'calcValueMaps') applyDefinition(rows[rid], part, attrs[rid]); if (kind === 'indicatorMaps') rows[rid].direction = attrs[rid]; }
  }
  for (const k of Object.keys(rows)) if (kind === 'elementMaps' && !Object.keys(rows[k].num ?? {}).length && !Object.keys(rows[k].den ?? {}).length) delete rows[k];
  if (Object.keys(rows).length === 0) delete next[kind][act];
  return next;
}

/** Add an empty row (a new ② calculated value / indicator). Returns the new document. */
export function addRow(settings, kind, act, rowId, extra = {}) {
  if (!['calcValueMaps', 'indicatorMaps'].includes(kind)) throw new RangeError('rows can only be added to calcValueMaps and indicatorMaps');
  if (!/^[A-Za-z0-9_.-]{1,40}$/.test(rowId)) throw new TypeError('row id: 1-40 letters, digits, _ . -');
  if (rowId === TRIAL_COUNT_COLUMN) throw new TypeError(`"${TRIAL_COUNT_COLUMN}" is built in`);
  const next = clone(settings);
  next[kind][act] ??= {};
  if (next[kind][act][rowId]) throw new TypeError(`row "${rowId}" already exists`);
  next[kind][act][rowId] = kind === 'calcValueMaps' ? { type: extra.type ?? 'count', num: {}, den: {} } : { label: extra.label ?? rowId, direction: extra.direction ?? 'higher', num: {}, den: {} };
  return next;
}

export function removeRow(settings, kind, act, rowId) {
  let next = clone(settings);
  if (next[kind]?.[act]) { delete next[kind][act][rowId]; if (Object.keys(next[kind][act]).length === 0) delete next[kind][act]; }
  for (const part of ['num', 'den']) {
    const marks = clone(marksOf(next, `${kind}/${act}/${part}`));
    if (marks[rowId]) { delete marks[rowId]; next = withTableMarks(next, `${kind}/${act}/${part}`, marks); }
  }
  return next;
}

// ---------------------------------------------------------------- validation
/** { errors: [...], warnings: [...], byTable: { tableId: { errors, warnings } } }. Errors are malformed values (block saving); warnings are rule violations / unfinished cells. */
export function validateSettings(settings) {
  const errors = []; const warnings = []; const byTable = {};
  const put = (tableId, level, text) => { (byTable[tableId] ??= { errors: [], warnings: [] })[level === 'e' ? 'errors' : 'warnings'].push(text); (level === 'e' ? errors : warnings).push(`[${tableId}] ${text}`); };
  if (!settings || typeof settings !== 'object') return { errors: ['설정 문서가 객체가 아니에요'], warnings, byTable };
  if (settings.schemaVersion !== SCHEMA_VERSION) put('document', 'e', `schemaVersion ${settings.schemaVersion} (이 앱은 ${SCHEMA_VERSION}만 읽어요)`);
  const checkCells = (tableId, where, cells) => { for (const [c, v] of Object.entries(cells ?? {})) if (!isCellValue(v)) put(tableId, 'e', `${where}.${c}: 숫자(0 이상) 또는 빈칸이어야 해요`); };
  for (const [a, w] of Object.entries(settings.activityScoreWeights ?? {})) {
    if (!TAG_DICTIONARY[a]) { put(TABLE_SCORE, 'e', `알 수 없는 활동 ${a}`); continue; }
    if (!isCellValue(w.correct)) put(TABLE_SCORE, 'e', `${a}.correct: 숫자(0 이상) 또는 빈칸`);
    checkCells(TABLE_SCORE, a, w.errors);
    for (const t of Object.keys(w.errors ?? {})) if (!TAG_DICTIONARY[a].errors.includes(t)) put(TABLE_SCORE, 'e', `${a}: ${t}는 이 활동의 오류 태그가 아니에요`);
    const c = w.correct;
    if (typeof c === 'number' && c === 0) put(TABLE_SCORE, 'w', `${a}: 맞음 가중치가 0이면 점수를 계산할 수 없어요`);
    for (const [t, v] of Object.entries(w.errors ?? {})) if (typeof v === 'number' && typeof c === 'number' && v > c) put(TABLE_SCORE, 'w', `${a}: ${t} (${v})가 맞음(${c})보다 커서 "가중치 오류"가 돼요`);
    const missing = scoreRows(a).filter((t) => (t === CORRECT_ROW ? w.correct : w.errors?.[t]) === undefined || (t === CORRECT_ROW ? w.correct : w.errors?.[t]) === null);
    if (missing.length) put(TABLE_SCORE, 'w', `${a}: 미정 ${missing.length}칸 (${missing.join(', ')}) — 미정인 태그가 나오면 점수를 계산하지 않아요`);
  }
  for (const kind of MAP_KINDS) {
    for (const [a, rows] of Object.entries(settings[kind] ?? {})) {
      if (!ACTIVITY_IDS.includes(a)) { put(`${kind}/${a}`, 'e', `알 수 없는 활동 ${a}`); continue; }
      for (const [rid, row] of Object.entries(rows)) {
        const tid = `${kind}/${a}/num`;
        checkCells(tid, `${rid}.num`, row.num); checkCells(`${kind}/${a}/den`, `${rid}.den`, row.den);
        if (kind === 'calcValueMaps' && !VALUE_TYPES.includes(row.type ?? 'count')) put(tid, 'e', `${rid}: 종류 ${row.type}`);
        if (kind === 'calcValueMaps' && rowKind(row) !== 'map') { validateDefinitionRow(a, rid, row, put); continue; }
        if (kind === 'indicatorMaps' && !DIRECTIONS.includes(row.direction ?? 'higher')) put(tid, 'e', `${rid}: 방향 ${row.direction}`);
        const denAny = Object.values(row.den ?? {}).some((v) => typeof v === 'number');
        const denActive = Object.values(row.den ?? {}).some((v) => typeof v === 'number' && v > 0);
        if (denActive) { // ratio / weighted-mean mode: both sides are normalized to sum 1 (combine.js), so entered weights should add up to 1
          const sn = sumOf(row.num); const sd = sumOf(row.den);
          if (Math.abs(sn - 1) > 1e-6) put(tid, 'w', `${rid}: 분수(비율) 방식인데 분자 가중치 합이 ${round(sn)}예요 (1이어야 해요)`);
          if (Math.abs(sd - 1) > 1e-6) put(`${kind}/${a}/den`, 'w', `${rid}: 분모 가중치 합이 ${round(sd)}예요 (1이어야 해요)`);
        }
        const cols = kind === 'calcValueMaps' ? [...tagsOf(a), TRIAL_COUNT_COLUMN] : valueIdsOf(settings, a);
        const unsetNum = cols.filter((c) => !(typeof row.num?.[c] === 'number'));
        const unsetDen = denAny ? cols.filter((c) => !(typeof row.den?.[c] === 'number')) : [];
        if (cols.length && unsetNum.length) put(tid, 'w', `${rid}: 분자 미정 ${unsetNum.length}칸 — 미정이 남은 행은 계산하지 않아요(관계 없으면 0)`);
        if (unsetDen.length) put(`${kind}/${a}/den`, 'w', `${rid}: 분모를 쓰려면 모든 칸을 채우세요(미정 ${unsetDen.length}칸, 관계 없으면 0)`);
        if (kind !== 'calcValueMaps') for (const ref of [...Object.keys(row.num ?? {}), ...Object.keys(row.den ?? {})]) if (!(ref in (settings.calcValueMaps?.[a] ?? {}))) put(tid, 'w', `${rid}: 계산값 ${ref}가 ① 표에 없어요`);
      }
    }
  }
  checkTimeSeparation(settings, put);
  for (const [a, links] of Object.entries(settings.activityElementLinks ?? {})) checkCells(TABLE_LINKS, a, links);
  for (const w of linksReport(settings).warnings) put(TABLE_LINKS, 'w', w);
  if (settings.exampleCells !== undefined) {
    const ok = settings.exampleCells !== null && typeof settings.exampleCells === 'object' && !Array.isArray(settings.exampleCells)
      && Object.values(settings.exampleCells).every((rows) => rows && typeof rows === 'object' && !Array.isArray(rows) && Object.values(rows).every((cols) => cols && typeof cols === 'object' && !Array.isArray(cols) && Object.values(cols).every((v) => typeof v === 'boolean')));
    if (!ok) put('document', 'e', 'exampleCells는 { 표: { 행: { 열: true } } } 모양이어야 해요');
  }
  for (const e of validateResultVisibility(settings.resultVisibility)) put('document', 'e', e);
  { const g = validateGuardianVisibility(settings.guardianVisibility, settings); for (const e of g.errors) put('document', 'e', e); for (const w of g.warnings) put('document', 'w', w); }
  for (const e of validateActivityDifficulty(settings.activityDifficulty)) put('document', 'e', e);
  for (const e of validateReportSettings(settings.report)) put('document', 'e', e);
  const pv = validatePersonalization(settings.personalization);
  for (const e of pv.errors) put('personalization', 'e', e);
  for (const w of pv.warnings) put('personalization', 'w', w);
  for (const [a, o] of Object.entries(settings.tagThresholds ?? {})) for (const [p, v] of Object.entries(o)) if (v !== null && !(typeof v === 'number' && Number.isFinite(v) && v >= 0)) put(TABLE_THRESHOLDS, 'e', `${a}/${p}: 숫자(0 이상) 또는 빈칸`);
  return { errors, warnings, byTable };
}

// unit_ratio / time rows: the cells are not weights. unit_ratio: the tags of each side (a cell above 0), time: no cells.
function validateDefinitionRow(a, rid, row, put) {
  const tid = `calcValueMaps/${a}/num`; const did = `calcValueMaps/${a}/den`;
  if (rowKind(row) === 'aggregate') {
    if (!TIME_FNS.includes(row.fn ?? 'mean')) put(tid, 'e', `${rid}: 시간 값의 종류는 ${TIME_FNS.join(' / ')} 중 하나여야 해요`);
    if (tagSetOf(row, 'num').length || tagSetOf(row, 'den').length) put(tid, 'w', `${rid}: 시간 값에는 태그 칸을 쓰지 않아요(무시해요)`);
    return;
  }
  const dict = new Set(tagsOf(a));
  for (const part of ['num', 'den']) {
    const side = part === 'num' ? '분자' : '분모'; const t = part === 'num' ? tid : did;
    const mode = part === 'num' ? (row.numMode ?? 'any') : (row.denMode ?? 'all');
    if (!UNIT_RATIO_MODES.includes(mode)) { put(t, 'e', `${rid}: ${side} 조건은 ${UNIT_RATIO_MODES.join(' / ')} 중 하나여야 해요`); continue; }
    for (const [c, v] of Object.entries(row[part] ?? {})) if (typeof v === 'number' && v > 0) {
      if (c === TRIAL_COUNT_COLUMN) put(t, 'e', `${rid}: ${side}에 trial_count는 쓸 수 없어요(전체는 조건 "all")`);
      else if (!dict.has(c)) put(t, 'e', `${rid}: ${side}의 태그 ${c}는 이 활동에 없는 태그예요`);
    }
    const n = tagSetOf(row, part).length;
    if (mode === 'all' && n > 0) put(t, 'e', `${rid}: 조건 "all"에는 태그를 고르지 않아요`);
    if (mode !== 'all' && n === 0) put(t, 'w', `${rid}: ${side} 조건 "${mode}"에 태그가 하나도 없어요 — 계산하지 않아요`);
  }
  const n = predicateOf(row, 'num'); const d = predicateOf(row, 'den');
  if (UNIT_RATIO_MODES.includes(n.mode) && UNIT_RATIO_MODES.includes(d.mode) && !predicateIsSubset(n, d)) put(tid, 'e', `${rid}: 분자 시행은 분모 시행의 일부여야 해요(분자 조건이 분모 조건을 벗어나요)`);
}

// time values are never mixed with ratio values, and they feed only the processing-speed element
function checkTimeSeparation(settings, put) {
  for (const [a, valueRows] of Object.entries(settings.calcValueMaps ?? {})) {
    const isTime = (id) => rowKind(valueRows[id]) === 'aggregate' || (valueRows[id]?.type === 'time_ms');
    for (const kind of ['indicatorMaps', 'elementMaps']) for (const [rid, row] of Object.entries(settings[kind]?.[a] ?? {})) {
      const refs = [...Object.entries(row.num ?? {}), ...Object.entries(row.den ?? {})].filter(([id, w]) => typeof w === 'number' && w > 0 && id in valueRows).map(([id]) => id);
      const time = refs.filter(isTime); const other = refs.filter((id) => !isTime(id));
      const tid = `${kind}/${a}/num`;
      if (time.length && other.length) put(tid, 'e', `${rid}: 시간(ms) 값과 비율·개수 값을 한 행에 섞을 수 없어요`);
      if (kind === 'elementMaps' && time.length && rid !== TIME_ELEMENT_ID) put(tid, 'e', `${rid}: 시간(ms) 값은 정보처리속도 요소에만 연결할 수 있어요`);
      if (kind === 'elementMaps' && rid === TIME_ELEMENT_ID && other.length) put(tid, 'e', `${rid}: 정보처리속도 요소에는 시간(ms) 값만 연결할 수 있어요`);
    }
  }
}
const round = (n) => Math.round(n * 1e6) / 1e6;

/**
 * Checks of the 활동–요소 연결 table (the MAIN elements; processing_speed is a side element and is not part of the row sum). Informational only, nothing blocks saving.
 *   rowSums      per activity: sum of its set MAIN-element cells (null when the row has no number yet)
 *   totals       per MAIN element: sum over the activities (informational)
 *   warnings     a row whose sum is not 1 · an element linked to only one activity · an activity with no element weight >= 0.4
 * Nothing is reported while no cell of the table is set.
 */
export const LINK_STRONG = 0.4;
export function linksReport(settings) {
  const links = settings?.activityElementLinks ?? {};
  const val = (a, e) => (typeof links[a]?.[e] === 'number' ? links[a][e] : null);
  const rowSums = {}; const totals = Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => [e, 0])); const warnings = [];
  for (const a of ACTIVITY_IDS) {
    const set = MAIN_ELEMENT_IDS.map((e) => val(a, e)).filter((v) => v !== null);
    rowSums[a] = set.length ? round(set.reduce((x, y) => x + y, 0)) : null;
    for (const e of MAIN_ELEMENT_IDS) totals[e] += val(a, e) ?? 0;
  }
  for (const e of MAIN_ELEMENT_IDS) totals[e] = round(totals[e]);
  const anySet = ACTIVITY_IDS.some((a) => rowSums[a] !== null);
  if (!anySet) return { rowSums, totals, warnings, anySet };
  for (const a of ACTIVITY_IDS) {
    if (rowSums[a] === null) continue;
    if (Math.abs(rowSums[a] - 1) > 1e-6) warnings.push(`${a}: 요소 연결 가중치의 합이 ${rowSums[a]}예요 (1이어야 해요)`);
    if (!MAIN_ELEMENT_IDS.some((e) => (val(a, e) ?? 0) >= LINK_STRONG)) warnings.push(`${a}: ${LINK_STRONG} 이상인 요소가 하나도 없어요`);
  }
  for (const e of MAIN_ELEMENT_IDS) {
    const n = ACTIVITY_IDS.filter((a) => (val(a, e) ?? 0) > 0).length;
    if (n === 1) warnings.push(`${e}: 활동 하나에만 연결돼 있어요 (그 활동이 빠지면 이 요소는 노출이 없어요)`);
  }
  return { rowSums, totals, warnings, anySet };
}

/** Plain-Korean formula text for the activity score (shown on the weights screen). */
export const ACTIVITY_SCORE_FORMULA = [
  '활동 점수 = 100 × (최대 − 총 감점) ÷ 최대, 0~100으로 자릅니다.',
  '최대 = (유효 시행 수) × (맞음 가중치).   감점 = 각 시행의 각 오류 태그마다 (맞음 가중치 − 그 태그 가중치)를 모두 더한 값.',
  '한 시행에 오류 태그가 여러 개이면 감점을 모두 더합니다 [잠정]. 보조 태그(MUL, ADI, INP, CRY)는 점수에 영향이 없어요.',
  '미정(빈칸)인 태그가 시행에 나오면 점수를 계산하지 않고 "가중치 미설정"으로 보여요. 오류 태그 칸에서는 가중치가 클수록 감점이 줄고, 0이면 감점이 가장 커요(맞음 가중치만큼).',
];
export { DIRECTIONS, VALUE_TYPES };
