// The real default rule set. Every connection list is EMPTY (activity -> element connections are UNDECIDED), so no weight
// exists anywhere: elements show "unset" (가중치 미설정). The activity-score tag weights are all 0 too (the correct-tag weight
// comes from the designer window, it is not fixed at 1), so the activity score is "unset" as well.
// Non-zero weights belong in tests only.
import { DEFAULT_SETTINGS, ACTIVITY_IDS } from './constants.js';
import { defaultTagWeights } from './activityScore.js';

export function createDefaultRuleSet() {
  return {
    version: 'v3-draft',
    settings: { ...DEFAULT_SETTINGS },
    activities: Object.fromEntries(ACTIVITY_IDS.map((id) => [id, {
      activityId: id,
      values: {}, // UNDECIDED: which values each activity calculates
      indicators: {}, // UNDECIDED
      elements: {}, // UNDECIDED: activity -> element connections
      activityScore: { tagWeights: defaultTagWeights() },
    }])),
  };
}
