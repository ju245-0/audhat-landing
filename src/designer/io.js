// Designer settings: JSON (the whole document) and CSV (one CSV per table, editable in Excel). PURE.
//
// CSV of one table:
//   line 1 (header): <tableId>,<attribute name or empty>,<col 1>,<col 2>,...        e.g.  calcValueMaps/instruction_key/num,종류,COR,WRG,trial_count
//   next lines:      <row id>,<row attribute or empty>,<cell>,<cell>,...
//   cell text: EMPTY = UNSET (미정) · "0" = ZERO (관계 없음) · a number = VALUE · a number followed by "*" (0.5*) = an EXAMPLE value (starter, not decided).   RFC 4180 quoting; a UTF-8 BOM and CRLF are accepted.
// Round trip: parseTableCsv(tableToCsv(t)) gives back the same cells (numbers are written with their shortest exact text).
import { SCHEMA_VERSION } from './dictionary.js';
import { applyTable, getTable, isCellValue, tableIds, validateSettings } from './model.js';
import { PERSONALIZATION_TABLE } from './example.js';
import { applyAllExamples } from './preset.js';

const quote = (s) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
export const cellToText = (v) => (v === null || v === undefined ? '' : String(v));

export function textToCell(text) {
  const t = String(text).trim();
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) throw new TypeError(`"${text}" is not a valid weight (blank, 0 or a number >= 0)`);
  return n;
}

/** { value, example }: "0.5*" is the example value 0.5. */
export function textToMarkedCell(text) {
  const t = String(text).trim();
  if (t.endsWith('*')) { const value = textToCell(t.slice(0, -1)); if (value === null) throw new TypeError('빈칸에는 예시 표시(*)를 붙일 수 없어요'); return { value, example: true }; }
  return { value: textToCell(t), example: false };
}

export function tableToCsv(table) {
  const lines = [[table.id, table.attrName ?? '', ...table.cols.map((c) => c.id)].map(quote).join(',')];
  const cellText = (r, c) => { const v = table.cells[r]?.[c]; return cellToText(v) + (typeof v === 'number' && table.marks?.[r]?.[c] === true ? '*' : ''); };
  for (const r of table.rows) lines.push([r.id, r.attr ?? '', ...table.cols.map((c) => cellText(r.id, c.id))].map(quote).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/** RFC 4180 reader (quotes, doubled quotes, commas and line breaks inside quotes). */
export function parseCsv(text) {
  const src = text.replace(/^﻿/, '');
  const rows = []; let row = []; let field = ''; let inQuotes = false; let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false; } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field); field = ''; rows.push(row); row = [];
    } else field += ch;
    i += 1;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

/** { tableId, cells, attrs, warnings } from CSV text. Throws TypeError with a plain message when the file does not fit the table. */
export function parseTableCsv(text, settings) {
  const rows = parseCsv(text);
  if (rows.length === 0) throw new TypeError('빈 파일이에요');
  const [head, ...body] = rows;
  const tableId = head[0];
  let table;
  try { table = getTable(settings, tableId); } catch { throw new TypeError(`첫 칸 "${tableId}"는 알려진 표 이름이 아니에요`); }
  const cols = head.slice(2);
  const warnings = []; const cells = {}; const attrs = {}; const marks = {};
  const known = new Set(table.cols.map((c) => c.id));
  for (const c of cols) if (!known.has(c)) warnings.push(`열 "${c}"는 이 표에 없어서 무시해요`);
  for (const r of body) {
    const rid = r[0];
    if (!table.rows.some((x) => x.id === rid) && !table.editableRows) { warnings.push(`행 "${rid}"는 이 표에 없어서 무시해요`); continue; }
    cells[rid] = {};
    cols.forEach((c, k) => {
      if (!known.has(c)) return;
      try { const m = textToMarkedCell(r[k + 2] ?? ''); cells[rid][c] = m.value; if (m.example) (marks[rid] ??= {})[c] = true; } catch (e) { throw new TypeError(`${rid} / ${c}: ${e.message}`); }
    });
    if (table.attrName && r[1]) attrs[rid] = r[1];
  }
  return { tableId, cells, attrs, marks, warnings };
}

export function importTableCsv(settings, text) {
  const parsed = parseTableCsv(text, settings);
  return { settings: applyTable(settings, parsed.tableId, { cells: parsed.cells, attrs: parsed.attrs, marks: parsed.marks }), tableId: parsed.tableId, warnings: parsed.warnings };
}

/** Every table as { filename, text }; tables with no rows are skipped. */
export function allTablesCsv(settings) {
  return tableIds(settings).map((id) => getTable(settings, id)).filter((t) => t.rows.length > 0 && t.cols.length > 0)
    .map((t) => ({ filename: `designer-${t.id.replaceAll('/', '_')}.csv`, text: tableToCsv(t) }));
}

// ---------------------------------------------------------------- JSON
export const settingsToJson = (settings) => `${JSON.stringify({ format: 'audhat-designer-settings', ...settings }, null, 2)}\n`;

/** Parse + validate a JSON text. Returns { settings, errors, warnings }; settings is null when it cannot be used. */
export function parseSettingsJson(text) {
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { settings: null, errors: [`JSON을 읽을 수 없어요: ${e.message}`], warnings: [] }; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { settings: null, errors: ['설정 문서가 객체가 아니에요'], warnings: [] };
  const { format, allExamples, ...parsed } = doc; // eslint-disable-line no-unused-vars
  for (const k of Object.keys(parsed)) if (k.startsWith('_')) delete parsed[k]; // "_comment" style notes in hand-written files
  let settings = parsed;
  if (settings.schemaVersion !== SCHEMA_VERSION) return { settings: null, errors: [`schemaVersion ${settings.schemaVersion}: 이 앱은 ${SCHEMA_VERSION}만 읽어요`], warnings: [] };
  for (const key of ['activityScoreWeights', 'calcValueMaps', 'indicatorMaps', 'elementMaps', 'activityElementLinks', 'tagThresholds']) {
    if (settings[key] === undefined) settings[key] = {};
    else if (settings[key] === null || typeof settings[key] !== 'object' || Array.isArray(settings[key])) return { settings: null, errors: [`${key}는 객체여야 해요`], warnings: [] };
  }
  for (const key of ['exampleCells', 'personalization', 'resultVisibility', 'guardianVisibility', 'activityDifficulty', 'report']) {
    if (settings[key] !== undefined && (settings[key] === null || typeof settings[key] !== 'object' || Array.isArray(settings[key]))) return { settings: null, errors: [`${key}는 객체여야 해요`], warnings: [] };
  }
  settings.note = typeof settings.note === 'string' ? settings.note : '';
  const v = validateSettings(settings);
  if (!v.errors.length && allExamples === true) settings = applyAllExamples(settings); // a preset file: every number in it is a starter value
  return { settings: v.errors.length ? null : settings, errors: v.errors, warnings: v.warnings };
}

// ---------------------------------------------------------------- diff (import preview, version compare)
/** { 'a.b': 'json leaf' } of a plain object (arrays are one leaf). */
function flatten(v, prefix = '', out = {}) {
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) { for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out); } else if (prefix) out[prefix] = JSON.stringify(v);
  return out;
}
/** Flat list of every cell that differs: [{ table, row, col, before, after }] (null = UNSET). */
export function diffSettings(a, b) {
  const out = [];
  for (const id of tableIds(b ?? a)) {
    let ta; let tb;
    try { ta = getTable(a, id); tb = getTable(b, id); } catch { continue; }
    const rowIds = new Set([...ta.rows.map((r) => r.id), ...tb.rows.map((r) => r.id)]);
    const colIds = new Set([...ta.cols.map((c) => c.id), ...tb.cols.map((c) => c.id)]);
    for (const r of rowIds) { // row attributes (e.g. the definition of a calculated value)
      const x = ta.rows.find((q) => q.id === r)?.attr ?? null; const y = tb.rows.find((q) => q.id === r)?.attr ?? null;
      if (x !== y && (ta.attrName || tb.attrName)) out.push({ table: id, row: r, col: `(${tb.attrName ?? ta.attrName})`, before: x, after: y });
    }
    for (const r of rowIds) for (const c of colIds) {
      const x = ta.cells[r]?.[c] ?? null; const y = tb.cells[r]?.[c] ?? null;
      if (x !== y) out.push({ table: id, row: r, col: c, before: x, after: y });
    }
  }
  // keys that are not tables: personalization / resultVisibility / report (B2b: a version compare must show them too)
  for (const key of ['personalization', 'resultVisibility', 'guardianVisibility', 'activityDifficulty', 'report']) {
    const x = flatten(a?.[key]); const y = flatten(b?.[key]);
    for (const path of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[path] !== y[path]) out.push({ table: key, row: path, col: '', before: x[path] ?? null, after: y[path] ?? null });
  }
  return out;
}

export { isCellValue, PERSONALIZATION_TABLE };
