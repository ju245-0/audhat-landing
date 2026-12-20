// Weight rules, used by EVERY stage that joins several connected items into one number
// (tags -> values, values -> indicators, values -> elements, and time aggregation).
//
// An item is { value: number | null, weight?: number | null }. `value: null` means "no data".
//
//   total connections = numerator items + denominator items
//   - 1 connection (one numerator item, no denominator): PASS-THROUGH. The weight is ignored.
//   - 2 or more connections, no active denominator: SUM mode. result = sum(w_i * x_i) with the weights exactly as entered
//     (no normalization). Counts are simple sums.
//   - 2 or more connections with an active denominator: RATIO / WEIGHTED-MEAN mode.
//       numerator weights are normalized to sum 1, denominator weights are normalized to sum 1 (separately),
//       result = sum(wn_i * x_i) / sum(vn_j * y_j).
//       Example: numerator weights 2,4 and denominator weights 2,5 -> a*(2/6)+b*(4/6) over a'*(2/7)+b'*(5/7);
//       weights 6,8 give exactly the same result as 3,4.
//   - A denominator is "active" only when at least one of its weights is above 0. If every denominator weight is 0 or blank,
//     the numerator is used alone (SUM mode).
//   - Entered 0 = 0: that item contributes nothing. A blank weight counts as 0, EXCEPT when a side has a single item
//     (then blank means 1; normalization makes the value irrelevant anyway).
//   - If the data denominator is 0 the result is "insufficient" (never NaN or Infinity).
//   - If every numerator weight is 0 the result is "unset" (weights not set), not 0.   [ASSUMPTION]
//   - An item with weight > 0 but no value: settings.missingValue = 'insufficient' (default) makes the result insufficient;
//     'skip' leaves the item out and renormalizes the rest.                              [UNDECIDED default]
import { MISSING_POLICIES, STATUS } from './constants.js';

const isBlank = (w) => w === undefined || w === null;
const isMissing = (v) => v === undefined || v === null || !Number.isFinite(v);
const result = (status, value = null) => ({ status, value });

function checkItems(items, where) {
  if (!Array.isArray(items)) throw new TypeError(`${where} must be an array`);
  for (const [i, item] of items.entries()) {
    if (item === null || typeof item !== 'object') throw new TypeError(`${where}[${i}] must be an object`);
    if (!isBlank(item.weight) && !(typeof item.weight === 'number' && Number.isFinite(item.weight) && item.weight >= 0)) {
      throw new TypeError(`${where}[${i}].weight must be a finite number >= 0 or blank`);
    }
    if (item.value !== undefined && item.value !== null && typeof item.value !== 'number') throw new TypeError(`${where}[${i}].value must be a number or null`);
  }
}

/** Entered weights with blanks resolved: blank = 1 for a one-item side, otherwise 0. */
export function effectiveWeights(items) {
  return items.map((item) => (isBlank(item.weight) ? (items.length === 1 ? 1 : 0) : item.weight));
}

/** Weights scaled to sum 1. Returns null when the sum is not above 0. */
export function normalizeWeights(weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  return sum > 0 ? weights.map((w) => w / sum) : null;
}

/** Items that matter (weight > 0), after applying the missing-value policy. Returns { items, weights } or null when insufficient. */
function activeItems(items, weights, missingValue) {
  const active = [];
  for (const [i, item] of items.entries()) {
    if (!(weights[i] > 0)) continue;
    if (isMissing(item.value)) {
      if (missingValue === 'skip') continue;
      return null;
    }
    active.push({ value: item.value, weight: weights[i] });
  }
  return active.length > 0 ? active : null;
}

/**
 * Join connected items into one number following the weight rules above.
 * @param {{numerator: Array, denominator?: Array}} parts
 * @param {{missingValue?: 'insufficient'|'skip'}} [options]
 * @returns {{status: string, value: number|null}}
 */
export function combine({ numerator, denominator = [] }, { missingValue = 'insufficient' } = {}) {
  if (!MISSING_POLICIES.includes(missingValue)) throw new TypeError(`unknown missingValue policy "${missingValue}"`);
  checkItems(numerator, 'numerator');
  checkItems(denominator, 'denominator');
  if (numerator.length === 0) throw new TypeError('numerator needs at least one item');

  if (numerator.length + denominator.length === 1) { // pass-through
    return isMissing(numerator[0].value) ? result(STATUS.INSUFFICIENT) : result(STATUS.OK, numerator[0].value);
  }

  const nWeights = effectiveWeights(numerator);
  const dWeights = effectiveWeights(denominator);
  const ratioMode = denominator.length > 0 && dWeights.some((w) => w > 0);

  if (!ratioMode) { // SUM mode: raw weights, plain sum
    if (!nWeights.some((w) => w > 0)) return result(STATUS.UNSET);
    const active = activeItems(numerator, nWeights, missingValue);
    if (!active) return result(STATUS.INSUFFICIENT);
    return result(STATUS.OK, active.reduce((sum, a) => sum + a.weight * a.value, 0));
  }

  // RATIO / WEIGHTED-MEAN mode
  if (!nWeights.some((w) => w > 0)) return result(STATUS.UNSET);
  const nActive = activeItems(numerator, nWeights, missingValue);
  const dActive = activeItems(denominator, dWeights, missingValue);
  if (!nActive || !dActive) return result(STATUS.INSUFFICIENT);
  const nNorm = normalizeWeights(nActive.map((a) => a.weight));
  const dNorm = normalizeWeights(dActive.map((a) => a.weight));
  const top = nActive.reduce((sum, a, i) => sum + nNorm[i] * a.value, 0);
  const bottom = dActive.reduce((sum, a, i) => sum + dNorm[i] * a.value, 0);
  if (bottom === 0) return result(STATUS.INSUFFICIENT); // data denominator is 0
  const value = top / bottom;
  return Number.isFinite(value) ? result(STATUS.OK, value) : result(STATUS.INSUFFICIENT);
}
