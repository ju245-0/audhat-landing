// The result card: ONE summary of the day's activities, one line per activity run today, with its ACTIVITY SCORE (0-100).
// The score is computed here from the saved raw records with scoring_v3 (computeActivityScore) and is NEVER stored.
// Weights: the real config weights are all 0, so the card says 가중치 미설정. PROVISIONAL demo weights (activityScoreWeights.demo.json) are
// used only when activityScoreFlags.json says so. The card shows no element and no indicator value.
import flags from '../config/activityScoreFlags.json';
import demoWeights from '../config/activityScoreWeights.demo.json';
import cardTexts from '../config/flowResultTexts.json';
import { defaultTagWeights } from '../scoring_v3/index.js';
import { EXAMPLE_NOTE, scoreActivityUnits, scoreUsesExample } from '../designer/evaluate.js';
import { getActiveDesigner } from '../designer/active.js';
import { unitsForScoring } from '../designer/retag.js'; // tags re-derived from the raw data with the active thresholds // designer settings first, then this file's config fallback

export function activityScoreWeights({ useProvisional = flags.useProvisionalActivityScoreWeights } = {}) {
  return useProvisional ? { ...defaultTagWeights(), ...demoWeights.tagWeights } : defaultTagWeights();
}

/** Text of one card line for a score result. */
export function scoreText(result) {
  if (result.status === 'ok') return cardTexts.scoreTemplate.replace('{value}', String(Math.round(result.value)));
  if (result.status === 'unset') return cardTexts.weightsNotSet;
  return cardTexts.notComputable; // invalid weights, or no valid unit
}

/**
 * @param {Array} plan  flow plan rows { activityId, name, status, sessionId }
 * @param {Map<string, object>} recordsBySession  saved activity records of the day-session
 * @returns {Array<{activityId, name, text, failed}>}
 */
export function buildResultCards(plan, recordsBySession, options = {}) {
  return scoredCards(plan, recordsBySession, options).map(({ status, value, ...card }) => card); // eslint-disable-line no-unused-vars
}

/** Same cards plus the numeric result of each activity (status / value), for the results tab. `designer` = the settings in force. */
export function scoredCards(plan, recordsBySession, { useProvisional, designer = getActiveDesigner() } = {}) {
  const cards = [];
  for (const row of plan) {
    if (row.status === 'failed') { cards.push({ activityId: row.activityId, name: row.name, text: cardTexts.errorMark, failed: true, status: 'failed', value: null }); continue; }
    if (row.status !== 'completed') continue;
    const record = recordsBySession.get(row.sessionId);
    const result = record ? scoreActivityUnits(unitsForScoring(record, designer), row.activityId, { useProvisional, designer }) : null;
    const text = result ? scoreText(result) : cardTexts.notComputable;
    const example = result?.status === 'ok' && scoreUsesExample(row.activityId, designer); // an example (starter) weight contributed to this number
    cards.push({ activityId: row.activityId, name: row.name, text, failed: false, status: result?.status ?? 'none', value: result?.status === 'ok' ? result.value : null, ...(example ? { example: true, note: EXAMPLE_NOTE } : {}) });
  }
  return cards;
}
