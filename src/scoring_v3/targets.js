// Stage (3): the branches that read the ② values: indicators (지표) and elements (요소).
// They are independent of each other. An element is NOT computed from indicators.
//
// A target definition:
//   { numerator: [{ref:'value:<id>', weight?, direction?}], denominator?: [...], label?, wmLabel? }
// `direction: 'lower'` marks a rate where lower is better; its value is turned into (1 - value) before it is combined
// (the only normalization left). Rates and times stay as they are otherwise: rates stay rates, ms stays ms.
import { combine } from './combine.js';
import { ELEMENTS, STATUS } from './constants.js';
import { parseRef } from './refs.js';

function itemParts(items = [], values) {
  return items.map((item) => {
    const ref = parseRef(item.ref);
    let value;
    if (ref.kind === 'const') value = ref.number;
    else if (ref.kind === 'value') {
      const v = values[ref.id];
      if (!v) throw new TypeError(`unknown value "${ref.id}"`);
      value = v.status === STATUS.OK ? v.value : null;
    } else throw new TypeError(`targets may only reference values or constants (got "${item.ref}")`);
    if (item.direction === 'lower' && value !== null) value = 1 - value; // direction alignment for lower-is-better rates
    return { value, weight: item.weight };
  });
}

/** Evaluate one target definition. Returns { status, value } (+ label / wmLabel when defined). */
export function evaluateTarget(def, values, settings = {}) {
  const { status, value } = combine({ numerator: itemParts(def.numerator, values), denominator: itemParts(def.denominator, values) }, settings);
  const out = { status, value };
  if (def.label !== undefined) out.label = def.label;
  if (def.wmLabel !== undefined) out.wmLabel = def.wmLabel;
  return out;
}

/** Indicators: every defined indicator id -> { status, value }. */
export function evaluateIndicators(indicatorDefs = {}, values, settings = {}) {
  return Object.fromEntries(Object.entries(indicatorDefs).map(([id, def]) => [id, evaluateTarget(def, values, settings)]));
}

/** Elements: ALL six elements are listed. An element without any connection is "unset" (가중치 미설정). */
export function evaluateElements(elementDefs = {}, values, settings = {}) {
  return Object.fromEntries(ELEMENTS.map(({ id }) => {
    const def = elementDefs[id];
    if (!def) return [id, { status: STATUS.UNSET, value: null, reason: 'no_connections' }];
    return [id, evaluateTarget(def, values, settings)];
  }));
}
