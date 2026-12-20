// The time budget the app uses: the part 1 config with the part 2 overrides laid over it (per activity, key by key).
// Keeping the overrides in their own file leaves the earlier config file untouched.
import base from '../config/activityTimeBudget.json';
import overrides from '../config/activityTimeBudgetOverrides.json';

export function mergeBudget(baseConfig, over) {
  const activities = { ...baseConfig.activities };
  for (const [id, values] of Object.entries(over.activities ?? {})) {
    if (!activities[id]) throw new TypeError(`override for unknown activity "${id}"`);
    const { _comment, ...rest } = values; // eslint-disable-line no-unused-vars
    activities[id] = { ...activities[id], ...rest };
  }
  return { ...baseConfig, activities };
}

export const budget = mergeBudget(base, overrides);
