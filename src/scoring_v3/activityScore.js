// Stage (3), third branch: the activity score. [CONFIRMED 2026-11-18, deduction form]
//
// Inputs (from the designer window, stored in the activity definition):
//   tagWeights: a score weight for the correct tag and for each error tag, e.g. { HIT: 1, LAT: 0.5, WRG: 0 }.
//   The correct tag weight is NOT fixed at 1. Real config weights are all 0, so by default the activity score is "unset" (가중치 미설정).
//
// Formula (computed from the judgment units' tags):
//   max        = (number of valid units) x (correct-tag weight)      the value if every unit were correct
//   deduction  = for each unit, for each error tag on it: (correct weight - that tag's weight), all added up
//   score      = 100 x (max - total deduction) / max, floored at 0 and capped at 100
//
// Overlapping error tags on one unit: their deductions are ADDED (cumulative) by default [PROVISIONAL].
//   settings.overlapRule 'min' | 'max' | 'mean' are optional alternatives (one deduction, using the lowest / highest / mean tag weight), off by default.
//   settings.activityScoreUnitFloor (default false, PROVISIONAL): when true, one unit can lose at most the correct weight (its score stays >= 0).
//
// Rules for the weights:
//   - an error tag weight larger than the correct weight would ADD points: the result is status "invalid" (가중치 오류), not a number
//   - all correct tags (HIT, COR, CRJ) share one weight: their non-zero entries must agree                    [ASSUMPTION]
//   - 'ANT:PREP' / 'ANT:POST' use their own weight, or fall back to the 'ANT' weight, or to 0
//   - auxiliary tags (MUL, ADI, INP, CRY) never change a score; no negative weights
import { CORRECT_TAGS, DEFAULT_SETTINGS, ERROR_TAGS, OVERLAP_RULES, STATUS } from './constants.js';
import { parseTag, tagKind } from './tags.js';
import { validUnits } from './values.js';

/** Fresh default tag weights: every correct tag and every error tag 0 (= "weights not set"). */
export function defaultTagWeights() {
  return Object.fromEntries([...CORRECT_TAGS, ...ERROR_TAGS].map((t) => [t, 0]));
}

/** Throws TypeError for an unknown tag name or a weight that is not a finite number >= 0. */
export function checkTagWeights(tagWeights) {
  for (const [tag, w] of Object.entries(tagWeights)) {
    parseTag(tag);
    if (typeof w !== 'number' || !Number.isFinite(w) || w < 0) throw new TypeError(`tag weight for ${tag} must be a finite number >= 0`);
  }
}

/** The weight every correct tag counts. null = not set (all 0). Throws when the correct tags disagree. */
export function resolveCorrectWeight(tagWeights) {
  const set = new Set(CORRECT_TAGS.map((t) => tagWeights[t] ?? 0).filter((w) => w > 0));
  if (set.size === 0) return null;
  if (set.size > 1) throw new TypeError(`correct tags must share one weight (got ${[...set].join(', ')})`);
  return [...set][0];
}

const errorWeight = (tag, tagWeights) => tagWeights[tag] ?? tagWeights[parseTag(tag).code] ?? 0;

/**
 * How many points one unit loses. Correct units lose nothing.
 * @param {{overlapRule?: string, unitFloor?: boolean}} [options]
 */
export function unitDeduction(unit, tagWeights, correctWeight, { overlapRule = DEFAULT_SETTINGS.overlapRule, unitFloor = DEFAULT_SETTINGS.activityScoreUnitFloor } = {}) {
  if (!OVERLAP_RULES.includes(overlapRule)) throw new TypeError(`unknown overlap rule "${overlapRule}"`);
  const weights = unit.tags.filter((t) => tagKind(t) === 'error').map((t) => errorWeight(t, tagWeights));
  if (weights.length === 0) return 0;
  let deduction;
  if (overlapRule === 'min') deduction = correctWeight - Math.min(...weights);
  else if (overlapRule === 'max') deduction = correctWeight - Math.max(...weights);
  else if (overlapRule === 'mean') deduction = correctWeight - weights.reduce((a, b) => a + b, 0) / weights.length;
  else deduction = weights.reduce((sum, w) => sum + (correctWeight - w), 0); // 'sum': cumulative
  return unitFloor ? Math.min(correctWeight, deduction) : deduction;
}

/**
 * @param {Array} units judgment units
 * @param {{tagWeights?: object}} [definition]
 * @param {{overlapRule?: string, activityScoreUnitFloor?: boolean}} [settings]
 * @returns {{status: string, value: number|null, n: number, max?: number, deduction?: number, reason?: string, tags?: string[]}}
 */
export function computeActivityScore(units, definition = {}, settings = {}) {
  const valid = validUnits(units);
  const tagWeights = { ...defaultTagWeights(), ...(definition.tagWeights ?? {}) };
  checkTagWeights(tagWeights);
  const n = valid.length;

  const correctWeight = resolveCorrectWeight(tagWeights);
  if (correctWeight === null) return { status: STATUS.UNSET, value: null, n, reason: 'weights_not_set' };

  const tooHigh = Object.keys(tagWeights).filter((t) => tagKind(t) === 'error' && tagWeights[t] > correctWeight);
  if (tooHigh.length > 0) return { status: STATUS.INVALID, value: null, n, reason: 'error_weight_above_correct', tags: tooHigh };

  if (n === 0) return { status: STATUS.INSUFFICIENT, value: null, n };

  const options = { overlapRule: settings.overlapRule, unitFloor: settings.activityScoreUnitFloor };
  const max = n * correctWeight;
  const deduction = valid.reduce((sum, u) => sum + unitDeduction(u, tagWeights, correctWeight, options), 0);
  const value = Math.min(100, Math.max(0, (100 * (max - deduction)) / max));
  return { status: STATUS.OK, value, n, max, deduction };
}
