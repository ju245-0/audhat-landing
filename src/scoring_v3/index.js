// Entry point of the v3 scoring module (pure functions; it never reads or writes storage).
export * from './constants.js';
export { parseTag, tagKind, tagMatches, validateUnit, countTag, unitMatchesWhere, unitMatchesPredicate, predicateIsSubset, isExcluded } from './tags.js';
export { combine, effectiveWeights, normalizeWeights } from './combine.js';
export { computeValues, validUnits } from './values.js';
export { evaluateTarget, evaluateIndicators, evaluateElements } from './targets.js';
export { checkTagWeights, computeActivityScore, defaultTagWeights, resolveCorrectWeight, unitDeduction } from './activityScore.js';
export { validateActivityDefinition } from './validate.js';
export { scoreActivity, withDefaults } from './activity.js';
export { PERIOD_PRESETS, aggregateOverTime, resolvePeriod } from './timeAggregation.js';
export { createRuleCache, fingerprint, resolvePeriodForRules, scoreAll, scoreSession, sessionFromRecord, validateRuleSet } from './rules.js';
export { createDefaultRuleSet } from './defaults.js';
export { UNDECIDED_ITEMS } from './undecided.js';
