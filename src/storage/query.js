// Query rules shared by every storage implementation, so they all filter and order records the same way.
//
// Query (every field optional; all given fields must match; an empty query matches everything):
//   { ids?: string[], userId?, activityId?, sessionId?, kind?, mode?, from?: ISO string, to?: ISO string }
// `from` / `to` are inclusive and compared as instants (time values), not as text.

const STRING_FIELDS = ['userId', 'activityId', 'sessionId', 'kind', 'mode'];
const QUERY_FIELDS = ['ids', 'from', 'to', ...STRING_FIELDS];

/** Throws TypeError when the query is not a plain object of the allowed fields with sensible values. */
export function validateQuery(query) {
  if (query === null || typeof query !== 'object' || Array.isArray(query)) throw new TypeError('query must be an object');
  for (const key of Object.keys(query)) {
    if (!QUERY_FIELDS.includes(key)) throw new TypeError(`unknown query field "${key}"`);
  }
  for (const field of STRING_FIELDS) {
    if (query[field] !== undefined && (typeof query[field] !== 'string' || query[field] === '')) throw new TypeError(`query.${field} must be a non-empty string`);
  }
  if (query.ids !== undefined && (!Array.isArray(query.ids) || query.ids.some((id) => typeof id !== 'string'))) throw new TypeError('query.ids must be an array of strings');
  for (const field of ['from', 'to']) {
    if (query[field] !== undefined && (typeof query[field] !== 'string' || Number.isNaN(Date.parse(query[field])))) throw new TypeError(`query.${field} must be an ISO date-time string`);
  }
  return query;
}

/** True when `record` satisfies every field given in `query`. */
export function matchesQuery(record, query) {
  if (query.ids && !query.ids.includes(record.id)) return false;
  for (const field of STRING_FIELDS) {
    if (query[field] !== undefined && record[field] !== query[field]) return false;
  }
  const at = Date.parse(record.recordedAt);
  if (query.from !== undefined && at < Date.parse(query.from)) return false;
  if (query.to !== undefined && at > Date.parse(query.to)) return false;
  return true;
}

/** Oldest recordedAt first; equal times keep the order in which the records were first saved (`order`). */
export function compareEntries(a, b) {
  return Date.parse(a.record.recordedAt) - Date.parse(b.record.recordedAt) || a.order - b.order;
}
