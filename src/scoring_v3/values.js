// Stage (2): per-activity calculated values ("values").
//
// A value definition is one of:
//   { kind: 'map', type, numerator: [{ref, weight?}], denominator?: [...] }
//       counts and rates made from tag counts (and other values) through the weight rules in combine.js.
//       e.g. extra_input_count = MUL + ADI:   { kind:'map', type:'count', numerator:[{ref:'tag:MUL',weight:1},{ref:'tag:ADI',weight:1}] }
//   { kind: 'aggregate', type, fn: 'mean'|'median'|'sd', measure, where? }
//       mean / median / SD of a measured value over the units that match `where`. DEFINED BY CODE, outside the weight map.
//   { kind: 'difference', type, minuend: 'value:<id>', subtrahend: 'value:<id>' }
//       minuend - subtrahend (e.g. a switch cost in ms). DEFINED BY CODE, outside the weight map.
//   { kind: 'unit_ratio', type: 'rate', numerator: {mode, tags}, denominator: {mode, tags} }
//       count(units matching numerator AND denominator) / count(units matching denominator), per judgment unit (each unit once). Denominator count 0 -> insufficient.
//       mode: 'all' (every valid unit) | 'any' (has any listed tag) | 'none' (has none of the listed tags). Designer-defined (kind of the ①→② menu).
//   { kind: 'stub', type, stub: 'dprime'|'beta'|'pcot'|'switch_cost_accuracy' }
//       UNDECIDED definitions. Always results in status "undecided".
// `type` is one of count | rate | time_ms | other. Rates are fractions (0..1), not percent.
//
// The built-in value `trial_count` (number of valid units) always exists, so rates can divide by it: { ref: 'value:trial_count' }.
import { fmean, median, stdev } from '../core/scoring/util.js';
import { combine } from './combine.js';
import { STATUS, TRIAL_COUNT_ID } from './constants.js';
import { parseRef } from './refs.js';
import { countTag, isExcluded, unitMatchesPredicate, unitMatchesWhere, validateUnit } from './tags.js';

const AGGREGATES = {
  mean: { minCount: 1, run: fmean },
  median: { minCount: 1, run: median },
  sd: { minCount: 2, run: stdev }, // sample standard deviation
};

const make = (status, value, type, source) => ({ status, value, type, source });

/** Units that take part in the calculation (practice and invalid units are dropped), validated. */
export function validUnits(units) {
  if (!Array.isArray(units)) throw new TypeError('units must be an array');
  units.forEach(validateUnit);
  return units.filter((u) => !isExcluded(u));
}

/**
 * Compute every value of one activity.
 * @returns {Record<string, {status, value, type, source}>}  source: 'builtin' | 'map' | 'code' | 'stub'
 */
export function computeValues(valueDefs, units, settings = {}) {
  const valid = validUnits(units);
  const results = {
    [TRIAL_COUNT_ID]: make(STATUS.OK, valid.length, 'count', 'builtin'),
  };
  const visiting = new Set();

  const resolve = (id) => {
    if (results[id]) return results[id];
    const def = valueDefs[id];
    if (!def) throw new TypeError(`unknown value "${id}"`);
    if (visiting.has(id)) throw new TypeError(`value "${id}" depends on itself`);
    visiting.add(id);
    results[id] = evaluate(def);
    visiting.delete(id);
    return results[id];
  };

  const itemValue = (item) => {
    const ref = parseRef(item.ref);
    if (ref.kind === 'tag') return countTag(valid, ref.tag);
    if (ref.kind === 'const') return ref.number;
    const r = resolve(ref.id);
    return r.status === STATUS.OK ? r.value : null;
  };
  const toParts = (items = []) => items.map((item) => ({ value: itemValue(item), weight: item.weight }));

  const evaluate = (def) => {
    const type = def.type ?? 'other';
    if (def.kind === 'map') {
      const { status, value } = combine({ numerator: toParts(def.numerator), denominator: toParts(def.denominator) }, settings);
      return make(status, value, type, 'map');
    }
    if (def.kind === 'aggregate') {
      const spec = AGGREGATES[def.fn];
      const series = valid
        .filter((u) => unitMatchesWhere(u, def.where))
        .map((u) => (u.measures ?? {})[def.measure])
        .filter((v) => typeof v === 'number' && Number.isFinite(v));
      if (series.length < spec.minCount) return make(STATUS.INSUFFICIENT, null, type, 'code');
      return make(STATUS.OK, spec.run(series), type, 'code');
    }
    if (def.kind === 'unit_ratio') {
      const den = valid.filter((u) => unitMatchesPredicate(u, def.denominator));
      if (den.length === 0) return make(STATUS.INSUFFICIENT, null, type, 'unit_ratio'); // undefined, not 0
      const num = den.filter((u) => unitMatchesPredicate(u, def.numerator));
      return make(STATUS.OK, num.length / den.length, type, 'unit_ratio');
    }
    if (def.kind === 'difference') {
      const a = resolve(parseRef(def.minuend).id);
      const b = resolve(parseRef(def.subtrahend).id);
      if (a.status !== STATUS.OK || b.status !== STATUS.OK) return make(STATUS.INSUFFICIENT, null, type, 'code');
      return make(STATUS.OK, a.value - b.value, type, 'code');
    }
    if (def.kind === 'stub') return make(STATUS.UNDECIDED, null, type, 'stub');
    throw new TypeError(`unknown value kind "${def.kind}"`);
  };

  for (const id of Object.keys(valueDefs)) resolve(id);
  return results;
}
