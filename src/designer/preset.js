// Starter ("예시") values: marking a whole document as examples, and resetting a table / the whole document to the preset. PURE.
// The preset itself is src/config/designerPreset.json (a normal designer settings document; EMPTY today = nothing is decided). The human supplies
// the numbers later in the same format (JSON, or CSV tables) through the existing import; a file with "allExamples": true marks every number in it
// as an example.
import { ACTIVITY_IDS } from './dictionary.js';
import { MAP_KINDS, getTable, tableIds } from './model.js';
import { PERSONALIZATION_TABLE, exampleCount, marksOf, withTableMarks } from './example.js';
import { personalizationOf } from './allocation.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const hasValue = (v) => (Array.isArray(v) ? v.some(hasValue) : (v !== null && typeof v === 'object' ? Object.values(v).some(hasValue) : (v !== null && v !== undefined && v !== '')));

/** Field names of personalization that hold a value (a marker can sit on them). */
export const personalizationFields = (settings) => Object.entries(personalizationOf(settings)).filter(([, v]) => hasValue(v)).map(([k]) => k);

/** Every numeric cell (and every set personalization field) of the document becomes an example. */
export function applyAllExamples(settings) {
  let next = settings;
  for (const id of tableIds(settings)) {
    const t = getTable(settings, id);
    const marks = {};
    for (const [r, cols] of Object.entries(t.cells)) for (const [c, v] of Object.entries(cols)) if (typeof v === 'number') (marks[r] ??= {})[c] = true;
    next = withTableMarks(next, id, marks);
  }
  const pf = {};
  for (const f of personalizationFields(settings)) pf[f] = { value: true };
  return withTableMarks(next, PERSONALIZATION_TABLE, pf);
}

/** True when the preset holds anything (a number, a marker or a personalization value). An empty preset seeds nothing. */
export function presetHasContent(preset) {
  if (!preset) return false;
  for (const id of tableIds(preset)) for (const cols of Object.values(getTable(preset, id).cells)) if (Object.values(cols).some((v) => typeof v === 'number')) return true;
  return personalizationFields(preset).length > 0 || exampleCount(preset) > 0;
}

/**
 * A new document in which ONE table is what the preset says (cells, row attributes and markers). Rows the designer added that are not in the preset are
 * emptied for that part (num / den). The result is a new document; the caller saves it as a NEW version (history is never touched).
 */
export function resetTableToPreset(settings, preset, id) {
  let next = clone(settings);
  if (id === 'activityScoreWeights' || id === 'activityElementLinks' || id === 'tagThresholds') next[id] = clone(preset[id] ?? {});
  else {
    const [kind, act, part] = id.split('/');
    if (!MAP_KINDS.includes(kind) || !ACTIVITY_IDS.includes(act) || !['num', 'den'].includes(part)) throw new RangeError(`unknown table "${id}"`);
    const mine = next[kind][act] ?? {};
    const theirs = preset[kind]?.[act] ?? {};
    for (const rid of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      if (!mine[rid]) mine[rid] = clone({ ...theirs[rid], num: {}, den: {} });
      mine[rid][part] = clone(theirs[rid]?.[part] ?? {});
      if (theirs[rid]) { if (kind === 'calcValueMaps') { for (const k of ['kind', 'numMode', 'denMode', 'fn']) { if (theirs[rid][k] !== undefined) mine[rid][k] = theirs[rid][k]; else delete mine[rid][k]; } if (theirs[rid].type) mine[rid].type = theirs[rid].type; } if (kind === 'indicatorMaps') { if (theirs[rid].direction) mine[rid].direction = theirs[rid].direction; if (theirs[rid].label) mine[rid].label = theirs[rid].label; } }
    }
    if (Object.keys(mine).length) next[kind][act] = mine; else delete next[kind][act];
  }
  return withTableMarks(next, id, marksOf(preset, id));
}

/** A new document equal to the preset's content (settingsVersion / savedAt / note are for the store to set). */
export function resetAllToPreset(settings, preset) {
  const { settingsVersion, savedAt, note, ...content } = clone(preset); // eslint-disable-line no-unused-vars
  return { ...content, schemaVersion: settings.schemaVersion ?? preset.schemaVersion, settingsVersion: settings.settingsVersion ?? 0, savedAt: null, note: '' };
}
