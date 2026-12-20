// Helpers that decide WHICH records take part in an aggregation (weekly summaries, trends).
// Pure functions: the caller reads records through src/storage and passes them in.
import { RECORD_MODES } from '../storage/index.js';

export const DEFAULT_AGGREGATION_MODES = Object.freeze(['regular']);

/**
 * Keep only the records that belong in an aggregation. Default: regular records only, so test, demo and check
 * records never leak into weekly / trend numbers. Trends of other modes are viewed per mode by asking for them explicitly
 * (includeModes: ['test']).
 * [ASSUMPTION] a record WITHOUT a `mode` (older data) counts as regular; that is only true for records saved before modes existed.
 */
export function selectRecordsForAggregation(records, { includeModes = DEFAULT_AGGREGATION_MODES } = {}) {
  if (!Array.isArray(records)) throw new TypeError('records must be an array');
  if (!Array.isArray(includeModes)) throw new TypeError('includeModes must be an array');
  for (const m of includeModes) if (!RECORD_MODES.includes(m)) throw new TypeError(`unknown mode "${m}"`);
  const allowed = new Set(includeModes);
  return records.filter((r) => allowed.has(r.mode ?? 'regular'));
}
