// Built-in SYNTHETIC sample units for the re-scoring preview (no participant data): per activity ten units made from its tag dictionary.
// Seven correct, then one unit for each of the first three error tags (the third also carries an auxiliary tag when the activity has one).
import { ACTIVITY_IDS, TAG_DICTIONARY } from './dictionary.js';

export function sampleUnits(activityId) {
  const d = TAG_DICTIONARY[activityId];
  const units = [];
  for (let i = 0; i < 7; i += 1) units.push({ id: `sample:c${i}`, tags: [d.correct[i % d.correct.length]], measures: { rt_ms: 400 + i * 50 }, attrs: { trialId: `sample${i}` } });
  d.errors.slice(0, 3).forEach((t, k) => units.push({ id: `sample:e${k}`, tags: [t, ...(k === 2 && d.aux[0] ? [d.aux[0]] : [])], measures: { rt_ms: 900 + k * 100 }, attrs: { trialId: `sample${7 + k}` } }));
  return units;
}

/** { activityId: units[] } for every activity. */
export const sampleSet = () => Object.fromEntries(ACTIVITY_IDS.map((a) => [a, sampleUnits(a)]));
