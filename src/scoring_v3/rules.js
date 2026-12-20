// Rule sets and re-scoring.
//
// Re-scoring principle [CONFIRMED]: only raw data (judgment units + tags) is the source of truth. Scores are computed from the
// raw data on demand with ONE rule set. If any rule changes, everything is scored again with the new rule, so all displayed
// values always follow the same rule version. A cache may only reuse results of the SAME rule (keyed by the rule set's
// fingerprint, i.e. by its content - a changed weight can never hit an old entry).
// Not implemented on purpose: saving rules, or comparing scores under different rules side by side.
//
//   ruleSet = { version: 'v3-draft', settings: {...}, activities: { <activityId>: activity definition } }
//   session = { activityId, sessionId, recordedAt, units: [...] }       (see sessionFromRecord for storage records)
import { scoreActivity, withDefaults } from './activity.js';
import { ACTIVITY_IDS, ELEMENT_IDS, MISSING_POLICIES, OVERLAP_RULES } from './constants.js';
import { aggregateOverTime, resolvePeriod } from './timeAggregation.js';

// ---- fingerprint ---------------------------------------------------------------------------------------
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Short deterministic text that changes whenever the content changes (FNV-1a, 32 bit + length). Not a security hash. */
export function fingerprint(value) {
  const text = canonicalJson(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, '0')}-${text.length}`;
}

// ---- validation ----------------------------------------------------------------------------------------
export function validateRuleSet(ruleSet) {
  const errors = [];
  if (ruleSet === null || typeof ruleSet !== 'object') return ['rule set must be an object'];
  if (typeof ruleSet.version !== 'string' || ruleSet.version === '') errors.push('rule set needs a version label');
  const s = ruleSet.settings ?? {};
  if (s.overlapRule !== undefined && !OVERLAP_RULES.includes(s.overlapRule)) errors.push(`unknown overlapRule "${s.overlapRule}"`);
  if (s.missingValue !== undefined && !MISSING_POLICIES.includes(s.missingValue)) errors.push(`unknown missingValue "${s.missingValue}"`);
  if (s.activityScoreUnitFloor !== undefined && typeof s.activityScoreUnitFloor !== 'boolean') errors.push('activityScoreUnitFloor must be true or false');
  if (s.utcOffsetMinutes !== undefined && !Number.isFinite(s.utcOffsetMinutes)) errors.push('utcOffsetMinutes must be a number');
  if (s.rtElementId !== undefined && s.rtElementId !== null && !ELEMENT_IDS.includes(s.rtElementId)) errors.push(`unknown rtElementId "${s.rtElementId}"`);
  for (const [id, def] of Object.entries(ruleSet.activities ?? {})) {
    if (!ACTIVITY_IDS.includes(id)) errors.push(`unknown activity "${id}"`);
    else if (def?.activityId !== id) errors.push(`activity "${id}": definition.activityId must be "${id}"`);
  }
  return errors;
}

// ---- cache ---------------------------------------------------------------------------------------------
/** In-memory result cache. getOrCompute(ruleFingerprint, key, compute): same rule + same key reuses the result. */
export function createRuleCache() {
  const store = new Map();
  const stats = { hits: 0, misses: 0 };
  return {
    stats,
    get size() { return store.size; },
    getOrCompute(ruleFingerprint, key, compute) {
      const full = `${ruleFingerprint}|${key}`;
      if (store.has(full)) { stats.hits++; return store.get(full); }
      stats.misses++;
      const value = compute();
      store.set(full, value);
      return value;
    },
  };
}

/** resolvePeriod with the day boundary taken from the rule set's settings (default: Korea time, UTC+9). */
export function resolvePeriodForRules(ruleSet, spec, anchor) {
  return resolvePeriod(spec, anchor, { utcOffsetMinutes: withDefaults(ruleSet.settings).utcOffsetMinutes });
}

// ---- scoring -------------------------------------------------------------------------------------------
const emptyDefinition = (activityId) => ({ activityId, values: {}, indicators: {}, elements: {}, activityScore: {} });

/** Turn a stored record (see src/storage) whose data is { units: [...] } into a session. */
export function sessionFromRecord(record) {
  if (!record || typeof record !== 'object' || !record.data || !Array.isArray(record.data.units)) {
    throw new TypeError('record.data.units must be an array of judgment units');
  }
  return { activityId: record.activityId, sessionId: record.sessionId ?? record.id, recordedAt: record.recordedAt, units: record.data.units };
}

/** Score one session with the rule set. */
export function scoreSession(ruleSet, session, { cache } = {}) {
  const errors = validateRuleSet(ruleSet);
  if (errors.length > 0) throw new TypeError(`invalid rule set:\n- ${errors.join('\n- ')}`);
  if (!ACTIVITY_IDS.includes(session.activityId)) throw new TypeError(`unknown activity "${session.activityId}"`);
  const definition = ruleSet.activities?.[session.activityId] ?? emptyDefinition(session.activityId);
  const compute = () => scoreActivity(definition, session.units, ruleSet.settings);
  if (!cache) return compute();
  return cache.getOrCompute(fingerprint(ruleSet), `${session.activityId}|${fingerprint(session.units)}`, compute);
}

/**
 * Score every session from the raw data with ONE rule set, then aggregate over the period.
 * @param {object} ruleSet
 * @param {Array} sessions
 * @param {{period?: {from, to}, weightFn?: Function, cache?: object}} [options] period: see resolvePeriod (omit = all sessions)
 */
export function scoreAll(ruleSet, sessions, { period, weightFn, cache } = {}) {
  const perSession = sessions.map((session) => ({
    activityId: session.activityId, sessionId: session.sessionId, recordedAt: session.recordedAt,
    result: scoreSession(ruleSet, session, { cache }),
  }));
  const whole = { from: '1970-01-01T00:00:00.000Z', to: '9999-12-31T23:59:59.999Z' };
  return {
    ruleVersion: ruleSet.version,
    ruleFingerprint: fingerprint(ruleSet),
    settings: withDefaults(ruleSet.settings),
    perSession,
    aggregated: aggregateOverTime(perSession, { period: period ?? whole, weightFn }),
  };
}
