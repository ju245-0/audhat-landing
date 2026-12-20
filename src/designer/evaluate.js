// Scoring with the designer settings. PURE: scores are always DERIVED from the raw units and the settings, never stored.
// Order of authority (scoring entry points):  active designer settings  ->  config fallback (the PROVISIONAL demo weights only when
// src/config/activityScoreFlags.json says so; otherwise the real weights, which are all 0 = 가중치 미설정).
//   - designer has NO set cell for the activity's score weights  -> the config fallback is used (all-UNSET behaves exactly as before)
//   - correct weight UNSET, or a tag that occurs in the units is UNSET -> status 'unset' (not scorable), never 0
import { computeActivityScore, computeValues, defaultTagWeights, evaluateTarget, parseTag, STATUS, tagKind, validUnits } from '../scoring_v3/index.js';
import { ELEMENT_IDS, CORRECT_ROW, TAG_DICTIONARY, TIME_ELEMENT_ID, TRIAL_COUNT_COLUMN, tagsOf } from './dictionary.js';
import { predicateOf, rowKind } from './model.js';
import { getActiveDesigner } from './active.js';
import { hasExample } from './example.js';
import flags from '../config/activityScoreFlags.json';
import demoWeights from '../config/activityScoreWeights.demo.json';

/** True when an example (starter) value of the designer settings may have contributed to this activity's score. */
export const scoreUsesExample = (activityId, designer = getActiveDesigner()) => hasExample(designer, activityId, 'score');
export const EXAMPLE_NOTE = '예시 가중치로 계산됨';

export const configTagWeights = ({ useProvisional = flags.useProvisionalActivityScoreWeights } = {}) => (useProvisional ? { ...defaultTagWeights(), ...demoWeights.tagWeights } : defaultTagWeights());

const hasScoreCells = (w) => Boolean(w) && (typeof w.correct === 'number' || Object.values(w.errors ?? {}).some((v) => typeof v === 'number'));

/**
 * Activity score of one session's units. `designer` defaults to the ACTIVE designer settings (src/designer/active.js).
 * Returns the same shape as computeActivityScore ({ status, value, n, ... }).
 */
export function scoreActivityUnits(units, activityId, { designer = getActiveDesigner(), useProvisional } = {}) {
  const w = designer?.activityScoreWeights?.[activityId];
  if (!hasScoreCells(w)) return computeActivityScore(units, { tagWeights: configTagWeights({ useProvisional }) });
  const valid = validUnits(units);
  if (typeof w.correct !== 'number') return { status: STATUS.UNSET, value: null, n: valid.length, reason: 'correct_weight_unset' };
  const dict = TAG_DICTIONARY[activityId] ?? { correct: [], errors: [] };
  const used = new Set(valid.flatMap((u) => u.tags).filter((t) => tagKind(t) === 'error'));
  const unsetUsed = [...used].filter((t) => { const key = dict.errors.includes(t) ? t : parseTag(t).code; return typeof w.errors?.[key] !== 'number' && typeof w.errors?.[t] !== 'number'; });
  if (unsetUsed.length) return { status: STATUS.UNSET, value: null, n: valid.length, reason: 'tag_weight_unset', tags: unsetUsed };
  const tagWeights = defaultTagWeights();
  for (const c of dict.correct) tagWeights[c] = w.correct;
  for (const [t, v] of Object.entries(w.errors ?? {})) if (typeof v === 'number') tagWeights[t] = v;
  return computeActivityScore(units, { tagWeights });
}

// ---------------------------------------------------------------- values / indicators / elements
const unsetResult = (reason) => ({ status: STATUS.UNSET, value: null, reason });
const items = (cells, refOf) => Object.entries(cells ?? {}).filter(([, v]) => typeof v === 'number' && v > 0).map(([c, v]) => ({ ref: refOf(c), weight: v }));
// complete = every numerator cell is set, and the denominator is either entirely blank (sum / count mode) or entirely set
export const rowComplete = (cols, row) => {
  const num = cols.every((c) => typeof row.num?.[c] === 'number');
  const denAny = Object.values(row.den ?? {}).some((v) => typeof v === 'number');
  return num && (!denAny || cols.every((c) => typeof row.den?.[c] === 'number'));
};

/**
 * ② values, indicators and elements of one activity from units, with the designer settings. A row that still has an UNSET cell, a row without any
 * weight above 0, or a row that depends on such a row is "unset" (not scorable). The activity score uses scoreActivityUnits.
 */
export function evaluateWithSettings(settings, activityId, units, { useProvisional } = {}) {
  const valueRows = settings?.calcValueMaps?.[activityId] ?? {};
  const cols = [...tagsOf(activityId), TRIAL_COUNT_COLUMN];
  const refOfTag = (c) => (c === TRIAL_COUNT_COLUMN ? 'value:trial_count' : `tag:${c}`);
  const defs = {}; const unsetValues = {};
  for (const [id, row] of Object.entries(valueRows)) {
    const kind = rowKind(row);
    if (kind === 'aggregate') { defs[id] = { kind: 'aggregate', type: 'time_ms', fn: row.fn ?? 'mean', measure: 'rt_ms' }; continue; } // mean / median / sd of rt_ms (code aggregate)
    if (kind === 'unit_ratio') { // per-unit ratio: the cells are tag sets, not weights
      const dict = new Set(tagsOf(activityId));
      const side = (part) => { const p = predicateOf(row, part); return { mode: p.mode, tags: p.tags.filter((t) => dict.has(t)) }; };
      const numerator = side('num'); const denominator = side('den');
      if ((numerator.mode !== 'all' && numerator.tags.length === 0) || (denominator.mode !== 'all' && denominator.tags.length === 0)) unsetValues[id] = 'no_tags';
      else defs[id] = { kind: 'unit_ratio', type: 'rate', numerator, denominator };
      continue;
    }
    const num = items(row.num, refOfTag);
    if (!rowComplete(cols, row)) unsetValues[id] = 'cells_unset';
    else if (num.length === 0) unsetValues[id] = 'no_numerator';
    else defs[id] = { kind: 'map', type: row.type ?? 'count', numerator: num, denominator: items(row.den, refOfTag) };
  }
  const values = computeValues(defs, units, {});
  for (const [id, reason] of Object.entries(unsetValues)) values[id] = { status: STATUS.UNSET, value: null, type: valueRows[id].type ?? 'count', source: 'designer', reason };
  const valueIds = Object.keys(valueRows);
  const target = (row) => {
    const refs = [...Object.keys(row.num ?? {}), ...Object.keys(row.den ?? {})].filter((c) => valueIds.includes(c));
    const bad = refs.filter((c) => values[c]?.status === STATUS.UNSET);
    if (!rowComplete(valueIds, row) && valueIds.length) return unsetResult('cells_unset');
    if (bad.length) return unsetResult('depends_on_unset_value');
    const numerator = items(row.num, (c) => `value:${c}`).map((it) => ({ ...it, ...(row.direction === 'lower' ? { direction: 'lower' } : {}) }));
    if (numerator.length === 0) return unsetResult('no_numerator');
    return evaluateTarget({ numerator, denominator: items(row.den, (c) => `value:${c}`) }, values, {});
  };
  const indicators = Object.fromEntries(Object.entries(settings?.indicatorMaps?.[activityId] ?? {}).map(([id, row]) => [id, { label: row.label, ...target(row) }]));
  const elements = {};
  for (const e of ELEMENT_IDS) {
    const link = settings?.activityElementLinks?.[activityId]?.[e];
    const timeElement = e === TIME_ELEMENT_ID; // processing speed is auxiliary: its link cell is informational, the map row alone decides
    const row = settings?.elementMaps?.[activityId]?.[e];
    if (typeof link !== 'number' && !timeElement) { elements[e] = unsetResult('link_unset'); continue; }
    if (link === 0) { elements[e] = { status: STATUS.UNSET, value: null, reason: 'no_relation' }; continue; }
    elements[e] = row ? { ...target(row), ...(typeof link === 'number' ? { linkWeight: link } : {}) } : unsetResult('no_map');
  }
  return { values, indicators, elements, activityScore: scoreActivityUnits(units, activityId, { designer: settings, useProvisional }) };
}

export { CORRECT_ROW };
