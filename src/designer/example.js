// "Example" markers (예시 표식). PURE: no DOM, no storage, no clock.
//
// A cell can be marked as an EXAMPLE = a starter value that is not decided. Markers live in the settings document next to the numbers:
//   doc.exampleCells = { <tableId>: { <rowId>: { <colId>: true } } }          (absent = no markers)
// <tableId> is a table of model.js getTable (activityScoreWeights, activityElementLinks, tagThresholds, <kind>/<activity>/<num|den>).
// Personalization settings (doc.personalization) use the pseudo table "personalization": { <field>: { value: true } }.
// Rules: a marker only exists on a cell that holds a number (blank = UNSET is never an example); editing a cell removes its marker;
// JSON and CSV export / import keep the markers (CSV writes a "*" after the number: "0.5*").
export const PERSONALIZATION_TABLE = 'personalization';

const clone = (v) => JSON.parse(JSON.stringify(v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Marker map of one table: { rowId: { colId: true } } (an empty object when none). */
export const marksOf = (settings, tableId) => settings?.exampleCells?.[tableId] ?? {};
export const isMarked = (settings, tableId, rowId, colId) => marksOf(settings, tableId)?.[rowId]?.[colId] === true;

/** Number of marked cells in the whole document (or of one table). */
export function exampleCount(settings, tableId = null) {
  let n = 0;
  for (const [id, rows] of Object.entries(settings?.exampleCells ?? {})) {
    if (tableId && id !== tableId) continue;
    if (!isObj(rows)) continue;
    for (const cols of Object.values(rows)) if (isObj(cols)) n += Object.values(cols).filter((v) => v === true).length;
  }
  return n;
}

// Which activity a marked cell belongs to (null = not tied to one activity).
function activityOfTable(tableId, rowId) {
  if (tableId === 'activityScoreWeights' || tableId === 'activityElementLinks') return rowId;
  if (tableId === 'tagThresholds') return String(rowId).split('/')[0];
  const parts = tableId.split('/');
  return parts.length === 3 ? parts[1] : null;
}

/**
 * Did an example value possibly contribute to a result?  "Possibly" on purpose: it is true when ANY marked cell sits in a table the result
 * reads for that activity (never a false "no").
 *   what = 'score'    the activity score: score weights row + the activity's tag thresholds
 *   what = 'element'  element scores: the activity's ② / element maps, its link row, its score row (values come from re-tagged units) and thresholds
 *   what = 'any'      any marked cell of the activity (or, with activityId null, of the whole document)
 */
export function hasExample(settings, activityId = null, what = 'any') {
  for (const [tableId, rows] of Object.entries(settings?.exampleCells ?? {})) {
    if (!isObj(rows)) continue;
    for (const [rowId, cols] of Object.entries(rows)) {
      if (!isObj(cols) || !Object.values(cols).some((v) => v === true)) continue;
      if (tableId === PERSONALIZATION_TABLE) { if (activityId === null && what !== 'score' && what !== 'element') return true; continue; }
      const act = activityOfTable(tableId, rowId);
      if (activityId !== null && act !== activityId) continue;
      if (what === 'score' && !(tableId === 'activityScoreWeights' || tableId === 'tagThresholds')) continue;
      if (what === 'element' && tableId === 'activityScoreWeights') continue;
      return true;
    }
  }
  return false;
}

/** True when example personalization values are in the settings (the allocation then says so). */
export const hasPersonalizationExample = (settings) => exampleCount(settings, PERSONALIZATION_TABLE) > 0;

const stripEmpty = (marks) => {
  for (const [r, cols] of Object.entries(marks)) {
    for (const [c, v] of Object.entries(cols)) if (v !== true) delete cols[c];
    if (Object.keys(cols).length === 0) delete marks[r];
  }
  return marks;
};

/** A copy of the document with the markers of ONE table replaced (empty marks remove the entry; no markers at all remove the key). */
export function withTableMarks(settings, tableId, marks) {
  const next = { ...settings };
  const all = clone(settings.exampleCells ?? {});
  const cleaned = stripEmpty(clone(marks ?? {}));
  if (Object.keys(cleaned).length) all[tableId] = cleaned; else delete all[tableId];
  if (Object.keys(all).length) next.exampleCells = all; else delete next.exampleCells;
  return next;
}

/** Remove one marker (the cell was edited). */
export function clearMark(settings, tableId, rowId, colId) {
  const marks = clone(marksOf(settings, tableId));
  if (marks[rowId]) delete marks[rowId][colId];
  return withTableMarks(settings, tableId, marks);
}

/** Drop markers that point at nothing: cells that are not numbers any more. `cellsOf(tableId)` -> { rowId: { colId: value } } or null for unknown tables. */
export function pruneMarks(settings, cellsOf) {
  let next = settings;
  for (const [tableId, rows] of Object.entries(settings.exampleCells ?? {})) {
    if (tableId === PERSONALIZATION_TABLE) continue;
    const cells = cellsOf(tableId);
    if (!cells) { next = withTableMarks(next, tableId, {}); continue; }
    const kept = {};
    for (const [r, cols] of Object.entries(rows)) for (const [c, v] of Object.entries(cols ?? {})) if (v === true && typeof cells[r]?.[c] === 'number') (kept[r] ??= {})[c] = true;
    next = withTableMarks(next, tableId, kept);
  }
  return next;
}
