// Score ONE activity (one session's judgment units) with an activity definition. Pure function: no storage, no clock.
//
//   definition = {
//     activityId,
//     values:     { <id>: value definition }         see values.js
//     indicators: { <id>: target definition }        see targets.js
//     elements:   { <elementId>: target definition } connections are UNDECIDED, so by default this is empty
//     activityScore: { tagWeights }                  see activityScore.js
//   }
import { computeActivityScore } from './activityScore.js';
import { DEFAULT_SETTINGS, TRIAL_COUNT_ID } from './constants.js';
import { evaluateElements, evaluateIndicators } from './targets.js';
import { validateActivityDefinition } from './validate.js';
import { computeValues } from './values.js';

/** Settings with defaults filled in. */
export const withDefaults = (settings = {}) => ({ ...DEFAULT_SETTINGS, ...settings });

/**
 * @returns {{activityId, trialCount, values, indicators, elements, activityScore, warnings}}
 * values / indicators / elements entries look like { status, value, ... }; see STATUS in constants.js.
 */
export function scoreActivity(definition, units, settings = {}) {
  const s = withDefaults(settings);
  const { errors, warnings } = validateActivityDefinition(definition, s);
  if (errors.length > 0) throw new TypeError(`invalid activity definition:\n- ${errors.join('\n- ')}`);
  const values = computeValues(definition.values ?? {}, units, s);
  return {
    activityId: definition.activityId,
    trialCount: values[TRIAL_COUNT_ID].value,
    values,
    indicators: evaluateIndicators(definition.indicators, values, s),
    elements: evaluateElements(definition.elements, values, s),
    activityScore: computeActivityScore(units, definition.activityScore, s),
    warnings,
  };
}
