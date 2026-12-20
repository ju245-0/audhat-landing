// Checks one activity definition before it is used. Returns { errors, warnings } (errors make scoreActivity throw).
//
// Rules from the brief that are checked here:
//  - every ② value must connect to an indicator OR an element (directly, or through another connected value)
//  - one value may feed many targets, but a value is never split (a -> a', a''): define a new value instead
//    (this is a modelling rule; the code only guarantees that each target receives the whole value)
//  - RT-type (time_ms) values are never mixed with other types in one target and stay in raw ms
//  - direction alignment ('lower') is only allowed on rate values
import {
  ACTIVITY_IDS, AGGREGATE_FUNCTIONS, DEFAULT_SETTINGS, ELEMENT_IDS, STUB_IDS, TRIAL_COUNT_ID, UNIT_RATIO_MODES, VALUE_KINDS, VALUE_TYPES, WM_LABELS,
} from './constants.js';
import { checkTagWeights, defaultTagWeights, resolveCorrectWeight } from './activityScore.js';
import { parseRef } from './refs.js';
import { parseTag, predicateIsSubset } from './tags.js';

const ID_PATTERN = /^[A-Za-z0-9_]+$/;
const weightOk = (w) => w === undefined || w === null || (typeof w === 'number' && Number.isFinite(w) && w >= 0);

export function validateActivityDefinition(def, settings = DEFAULT_SETTINGS) {
  const errors = [];
  const warnings = [];
  if (def === null || typeof def !== 'object') return { errors: ['definition must be an object'], warnings };
  const name = def.activityId ?? '?';
  const err = (message) => errors.push(`${name}: ${message}`);
  if (!ACTIVITY_IDS.includes(def.activityId)) err(`unknown activityId "${def.activityId}"`);

  const valueDefs = def.values ?? {};
  const typeOf = (id) => (id === TRIAL_COUNT_ID ? 'count' : valueDefs[id]?.type ?? 'other');
  const exists = (id) => id === TRIAL_COUNT_ID || Object.hasOwn(valueDefs, id);

  /** Checks a list of {ref, weight, direction} items. allowed = ref kinds that may appear. Returns the value ids it points at. */
  const checkItems = (items, where, allowed) => {
    const deps = [];
    if (items !== undefined && !Array.isArray(items)) { err(`${where} must be an array`); return deps; }
    const seen = new Set();
    for (const [i, item] of (items ?? []).entries()) {
      const at = `${where}[${i}]`;
      let ref;
      try { ref = parseRef(item?.ref); } catch (e) { err(`${at}: ${e.message}`); continue; }
      if (!allowed.includes(ref.kind)) err(`${at}: "${item.ref}" is not allowed here`);
      if (seen.has(item.ref)) err(`${at}: "${item.ref}" is listed twice`);
      seen.add(item.ref);
      if (!weightOk(item.weight)) err(`${at}: weight must be a finite number >= 0 or blank`);
      if (item.direction !== undefined && !['lower', 'higher'].includes(item.direction)) err(`${at}: direction must be "lower" or "higher"`);
      if (ref.kind === 'value') {
        if (!exists(ref.id)) err(`${at}: unknown value "${ref.id}"`);
        else {
          deps.push(ref.id);
          if (item.direction === 'lower' && typeOf(ref.id) !== 'rate') err(`${at}: direction "lower" is only for rate values ("${ref.id}" is ${typeOf(ref.id)})`);
        }
      } else if (item.direction === 'lower') err(`${at}: direction "lower" needs a rate value`);
    }
    return deps;
  };

  // ---- values
  const dependsOn = {};
  for (const [id, v] of Object.entries(valueDefs)) {
    if (!ID_PATTERN.test(id) || id === TRIAL_COUNT_ID) { err(`bad value id "${id}"`); continue; }
    if (v === null || typeof v !== 'object') { err(`value "${id}" must be an object`); continue; }
    if (v.type !== undefined && !VALUE_TYPES.includes(v.type)) err(`value "${id}": unknown type "${v.type}"`);
    if (!VALUE_KINDS.includes(v.kind)) { err(`value "${id}": unknown kind "${v.kind}"`); continue; }
    const where = `values.${id}`;
    dependsOn[id] = [];
    if (v.kind === 'map') {
      if (!Array.isArray(v.numerator) || v.numerator.length === 0) err(`${where}: numerator needs at least one item`);
      dependsOn[id].push(...checkItems(v.numerator, `${where}.numerator`, ['tag', 'value', 'const']), ...checkItems(v.denominator, `${where}.denominator`, ['tag', 'value', 'const']));
    } else if (v.kind === 'unit_ratio') {
      const preds = { numerator: v.numerator, denominator: v.denominator };
      let okPreds = true;
      for (const [side, p] of Object.entries(preds)) {
        if (p === null || typeof p !== 'object' || !UNIT_RATIO_MODES.includes(p.mode)) { err(`${where}.${side}: mode must be one of ${UNIT_RATIO_MODES.join(', ')}`); okPreds = false; continue; }
        if (!Array.isArray(p.tags ?? [])) { err(`${where}.${side}: tags must be a list`); okPreds = false; continue; }
        for (const t of p.tags ?? []) { try { parseTag(t); } catch (e) { err(`${where}.${side}: ${e.message}`); okPreds = false; } }
        if (p.mode === 'all' && (p.tags ?? []).length > 0) err(`${where}.${side}: "all" takes no tags`);
        if (p.mode !== 'all' && (p.tags ?? []).length === 0) err(`${where}.${side}: "${p.mode}" needs at least one tag`);
      }
      if (okPreds && !predicateIsSubset(v.numerator, v.denominator)) err(`${where}: the numerator units must be a subset of the denominator units`);
      if (v.type !== undefined && v.type !== 'rate') err(`${where}: a unit_ratio value is a rate`);
    } else if (v.kind === 'aggregate') {
      if (!AGGREGATE_FUNCTIONS.includes(v.fn)) err(`${where}: fn must be one of ${AGGREGATE_FUNCTIONS.join(', ')}`);
      if (typeof v.measure !== 'string' || v.measure === '') err(`${where}: measure must be a non-empty string`);
    } else if (v.kind === 'difference') {
      dependsOn[id].push(...checkItems([{ ref: v.minuend }, { ref: v.subtrahend }], where, ['value']));
    } else if (v.kind === 'stub' && !STUB_IDS.includes(v.stub)) err(`${where}: unknown stub "${v.stub}"`);
  }

  // ---- circular dependencies among values
  const state = {};
  const visit = (id, path) => {
    if (state[id] === 'done' || !dependsOn[id]) return;
    if (state[id] === 'visiting') { err(`values depend on each other in a circle: ${[...path, id].join(' -> ')}`); return; }
    state[id] = 'visiting';
    for (const dep of dependsOn[id]) visit(dep, [...path, id]);
    state[id] = 'done';
  };
  Object.keys(dependsOn).forEach((id) => visit(id, []));

  // ---- targets (indicators and elements)
  const targetDeps = [];
  const checkTarget = (kind, id, target) => {
    const where = `${kind}.${id}`;
    if (target === null || typeof target !== 'object') { err(`${where} must be an object`); return; }
    if (!Array.isArray(target.numerator) || target.numerator.length === 0) err(`${where}: numerator needs at least one item`);
    const deps = [...checkItems(target.numerator, `${where}.numerator`, ['value', 'const']), ...checkItems(target.denominator, `${where}.denominator`, ['value', 'const'])];
    targetDeps.push(...deps);
    const types = new Set(deps.map(typeOf));
    if (types.has('time_ms') && types.size > 1) err(`${where}: time (ms) values must not be mixed with other kinds of values in one target`);
    if (target.wmLabel !== undefined) {
      if (kind !== 'indicators') err(`${where}: wmLabel is only for indicators`);
      else if (!WM_LABELS.some((l) => l.id === target.wmLabel)) err(`${where}: unknown wmLabel "${target.wmLabel}"`);
    }
    if (kind === 'elements' && types.has('time_ms')) {
      if (settings.rtElementId == null) warnings.push(`${name}: ${where} uses an RT value, but settings.rtElementId (the RT element) is not decided yet`);
      else if (settings.rtElementId !== id) err(`${where}: RT values may only go to the RT element "${settings.rtElementId}"`);
    }
  };
  for (const [id, t] of Object.entries(def.indicators ?? {})) {
    if (!ID_PATTERN.test(id)) err(`bad indicator id "${id}"`);
    checkTarget('indicators', id, t);
  }
  for (const [id, t] of Object.entries(def.elements ?? {})) {
    if (!ELEMENT_IDS.includes(id)) err(`unknown element "${id}"`);
    checkTarget('elements', id, t);
  }

  // ---- activity score tag weights (an error weight above the correct weight is NOT an error here: it becomes status "invalid" when scoring)
  if (def.activityScore?.tagWeights !== undefined) {
    try {
      checkTagWeights(def.activityScore.tagWeights);
      resolveCorrectWeight({ ...defaultTagWeights(), ...def.activityScore.tagWeights });
    } catch (e) { err(`activityScore.tagWeights: ${e.message}`); }
  }

  // ---- every ② value must be connected to an indicator or an element
  const connected = new Set();
  const mark = (id) => {
    if (connected.has(id)) return;
    connected.add(id);
    (dependsOn[id] ?? []).forEach(mark);
  };
  targetDeps.forEach(mark);
  for (const id of Object.keys(dependsOn)) {
    if (!connected.has(id)) err(`value "${id}" is not connected to any indicator or element`);
  }

  return { errors, warnings };
}
