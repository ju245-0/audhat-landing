// Tags and judgment units.
//
// A judgment unit (one trial / opportunity) looks like:
//   { id?, tags: ['LAT', 'WRG'], measures: { rt_ms: 640 }, attrs: { cue: 'switch' }, practice?: boolean, invalid?: boolean }
// Practice and invalid units are left out of every calculation.
import { AUXILIARY_TAGS, CORRECT_TAGS, ERROR_TAGS, TAG_SUBTYPES } from './constants.js';

/** 'ANT:PREP' -> { code: 'ANT', sub: 'PREP' }; 'HIT' -> { code: 'HIT', sub: null }. Throws on unknown codes or sub types. */
export function parseTag(tag) {
  if (typeof tag !== 'string' || tag === '') throw new TypeError('tag must be a non-empty string');
  const [code, sub = null, ...rest] = tag.split(':');
  if (rest.length > 0) throw new TypeError(`tag "${tag}" has too many parts`);
  const known = CORRECT_TAGS.includes(code) || ERROR_TAGS.includes(code) || AUXILIARY_TAGS.includes(code);
  if (!known) throw new TypeError(`unknown tag code "${code}"`);
  if (sub !== null) {
    const allowed = TAG_SUBTYPES[code];
    if (!allowed || !allowed.includes(sub)) throw new TypeError(`tag "${tag}" has an unknown sub type`);
  }
  return { code, sub };
}

/** 'correct' | 'error' | 'auxiliary' */
export function tagKind(tag) {
  const { code } = parseTag(tag);
  if (CORRECT_TAGS.includes(code)) return 'correct';
  if (ERROR_TAGS.includes(code)) return 'error';
  return 'auxiliary';
}

/** True when a unit tag satisfies a tag reference: 'ANT' matches ANT, ANT:PREP and ANT:POST; 'ANT:PREP' matches only itself. */
export function tagMatches(unitTag, refTag) {
  if (unitTag === refTag) return true;
  const { code, sub } = parseTag(unitTag);
  return !refTag.includes(':') && code === refTag && sub !== null;
}

export const isExcluded = (unit) => Boolean(unit.practice || unit.invalid);

/**
 * Throws TypeError unless the unit follows the rules:
 *  - tags is an array of known, non-repeated tags
 *  - exactly one of: one correct tag, OR at least one error tag (never both, never neither)
 *  - measures: finite numbers or null; attrs: plain object
 * Excluded (practice / invalid) units are not checked.
 */
export function validateUnit(unit) {
  if (unit === null || typeof unit !== 'object' || Array.isArray(unit)) throw new TypeError('unit must be an object');
  if (isExcluded(unit)) return;
  const where = `unit ${unit.id ?? '?'}`;
  if (!Array.isArray(unit.tags)) throw new TypeError(`${where}: tags must be an array`);
  if (new Set(unit.tags).size !== unit.tags.length) throw new TypeError(`${where}: tags must not repeat`);
  const kinds = unit.tags.map(tagKind);
  const correct = kinds.filter((k) => k === 'correct').length;
  const errors = kinds.filter((k) => k === 'error').length;
  if (correct > 1) throw new TypeError(`${where}: at most one correct tag`);
  if (correct === 1 && errors > 0) throw new TypeError(`${where}: a unit is either correct or error, not both`);
  if (correct === 0 && errors === 0) throw new TypeError(`${where}: needs one correct tag or at least one error tag`);
  for (const [name, value] of Object.entries(unit.measures ?? {})) {
    if (value !== null && !(typeof value === 'number' && Number.isFinite(value))) throw new TypeError(`${where}: measure ${name} must be a finite number or null`);
  }
  if (unit.attrs !== undefined && (unit.attrs === null || typeof unit.attrs !== 'object' || Array.isArray(unit.attrs))) throw new TypeError(`${where}: attrs must be an object`);
}

/** Number of units that carry the tag (a unit counts once even if two of its tags match). */
export function countTag(units, refTag) {
  parseTag(refTag);
  return units.filter((u) => u.tags.some((t) => tagMatches(t, refTag))).length;
}

/** Filter used by aggregate values: { tagsAll?, tagsAny?, tagsNone?, attrs? }. */
export function unitMatchesWhere(unit, where = {}) {
  const has = (ref) => unit.tags.some((t) => tagMatches(t, ref));
  if ((where.tagsAll ?? []).some((ref) => !has(ref))) return false;
  if (where.tagsAny && where.tagsAny.length > 0 && !where.tagsAny.some(has)) return false;
  if ((where.tagsNone ?? []).some(has)) return false;
  for (const [key, expected] of Object.entries(where.attrs ?? {})) {
    if ((unit.attrs ?? {})[key] !== expected) return false;
  }
  return true;
}

/**
 * Predicate over one judgment unit (used by 'unit_ratio' values): { mode: 'all' | 'any' | 'none', tags: [tag...] }.
 *   all  = every valid unit (tags are ignored)   any = the unit carries at least one listed tag   none = the unit carries none of the listed tags
 * A unit is tested once, so a unit that carries several listed tags is still counted once.
 */
export function unitMatchesPredicate(unit, predicate) {
  const { mode, tags = [] } = predicate;
  if (mode === 'all') return true;
  const hit = tags.some((ref) => unit.tags.some((t) => tagMatches(t, ref)));
  if (mode === 'any') return hit;
  if (mode === 'none') return !hit;
  throw new TypeError(`unknown predicate mode "${mode}"`);
}

/**
 * Static check that every unit matching `num` also matches `den` (numerator units are a subset of denominator units), judged from the predicates alone.
 *   den all -> always.   any(A) in any(B) -> A is a subset of B.   none(A) in none(B) -> B is a subset of A.   everything else -> false (not guaranteed).
 */
export function predicateIsSubset(num, den) {
  if (den.mode === 'all') return true;
  const a = new Set(num.tags ?? []); const b = new Set(den.tags ?? []);
  if (num.mode === 'any' && den.mode === 'any') return [...a].every((t) => b.has(t));
  if (num.mode === 'none' && den.mode === 'none') return [...b].every((t) => a.has(t));
  return false;
}
