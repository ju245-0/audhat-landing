// Storage boundary: the ONLY place the rest of the app talks to when it saves or reads performance records.
//
// Rules (see CLAUDE.md):
//   - Activities, screens and scoring (including src/scoring_v3/) never touch IndexedDB, localStorage, fetch, etc. directly.
//   - Scoring functions are pure: the caller reads records through this interface and passes the data in.
//   - Swapping IndexedDB for server storage later must only change the implementation behind this interface.
//
// The interface is backend-agnostic: four async functions, plain JSON-serializable values in and out,
// no backend types (no IDBRequest, no Response, no Blob) ever leak out.
//
// A storage object has exactly these methods:
//
//   saveRecord(record)    -> Promise<string>        Stores a record (upsert by id). Returns the record id.
//   getRecords(query)     -> Promise<Record[]>      Full records that match the query (oldest recordedAt first).
//   listRecords(query)    -> Promise<Summary[]>     Same matches, but without the `data` payload (cheap listing).
//   deleteRecord(id)      -> Promise<boolean>       Deletes ONE record by id. true = it existed and is gone;
//                                                   false = there was no such record (not an error).
//                                                   No bulk delete here; asking "are you sure?" belongs to the future UI.
//
// Record (envelope + payload):
//   {
//     id?:                  string   assigned by the storage when missing; saving again with the same id replaces that record
//     userId:               string   participant code assigned by the counselor (NOT personal information; there is no login yet).
//                                    Non-empty, not only whitespace, at most MAX_USER_ID_LENGTH characters; no other character limits.
//     activityId:           string   e.g. 'song_word'
//     sessionId?:           string
//     kind?:                string   free label for the record type (e.g. 'trial', 'session')
//     recordedAt:           string   ISO 8601 UTC timestamp, e.g. '2026-11-18T09:00:00.000Z'
//     recordSchemaVersion?: integer  version of this record shape; stored as DEFAULT_RECORD_SCHEMA_VERSION (1) when missing;
//                                    must be an integer >= 1 when given; kept through export / import
//     stimulusSetVersion?:  string   which stimulus set the session used (e.g. 'legacy-v0'); optional, 1-64 chars, not only whitespace.
//                                    Never filled in by the storage: the caller sets it; older records simply do not have it.
//     mode?:                string   'regular' | 'test' | 'demo' | 'check' (see RECORD_MODES). Which mode produced the record. Optional and NEVER
//                                    filled in by the storage: the activity framework always sets it. Records without it are older ones.
//     partial?:             boolean  true when the session was aborted before it finished
//     completedTrials?:     integer  >= 0, how many trials were completed (meaningful together with `partial`)
//     data:                 object   the payload: raw data only (tags, measured values, trial units), JSON-serializable.
//                                    Derived scores must not be stored: keys named like DERIVED_SCORE_KEYS are rejected at any depth.
//   }
//
// Query (every field optional; all given fields must match; an empty query matches everything):
//   { ids?: string[], userId?, activityId?, sessionId?, kind?, mode?, from?: ISO string, to?: ISO string }
//   `from` and `to` are inclusive and compared on `recordedAt` as instants (time values), not as text.
//
// Summary: the record without `data`.
//
// Backends: memoryStorage.js (tests) and indexedDbStorage.js (the browser). createStorage() in factory.js picks one.
// Both must pass the same contract tests (tests/storage/contract.js). A backend may also offer an optional close().
// Errors: a record, id or query that breaks the rules is a TypeError; storage failures are typed errors from errors.js
// (StorageUnavailableError, StorageBlockedError, StorageQuotaError, StorageVersionError).
//
// Re-scoring principle: store raw data + tags here, never derived scores as the source of truth.

export const STORAGE_METHODS = Object.freeze(['saveRecord', 'getRecords', 'listRecords', 'deleteRecord']);

export const MAX_USER_ID_LENGTH = 64; // [ASSUMPTION] generous for a counselor-assigned code
export const DEFAULT_RECORD_SCHEMA_VERSION = 1;
export const MAX_STIMULUS_SET_VERSION_LENGTH = 64;
export const RECORD_MODES = Object.freeze(['regular', 'test', 'demo', 'check']);

/**
 * Key names that mean "derived score". A record whose data contains one of them (at any depth) is rejected,
 * because only raw data may be stored; scores are always recomputed from raw. Easy to edit: add names here.
 * [ASSUMPTION] matching ignores letter case and "_" / "-" (so activity_score and ActivityScore match too) and compares the whole key.
 */
export const DERIVED_SCORE_KEYS = Object.freeze(['score', 'activityScore', 'elementScore', 'indicatorScore', 'points', 'grade', 'rating']);
const normalizeKey = (key) => key.toLowerCase().replace(/[_-]/g, '');
const DERIVED_SET = new Set(DERIVED_SCORE_KEYS.map(normalizeKey));

/** Throws TypeError when `value` (any depth) has a key that looks like a derived score. */
export function assertRawOnly(value, path = 'record.data') {
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertRawOnly(item, `${path}[${i}]`));
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (DERIVED_SET.has(normalizeKey(key))) {
        throw new TypeError(`${path}.${key}: derived scores must not be stored (only raw data); remove "${key}" and recompute it from the raw data when needed`);
      }
      assertRawOnly(item, `${path}.${key}`);
    }
  }
}

const REQUIRED_STRING_FIELDS = ['userId', 'activityId', 'recordedAt'];
const OPTIONAL_STRING_FIELDS = ['id', 'sessionId', 'kind'];
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** True for objects made by `{}` / JSON (no class instances such as Date, Map, Set). */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Throws TypeError unless `value` can survive a trip through JSON unchanged
 * (finite numbers, strings, booleans, null, arrays, plain objects). `undefined` is rejected on purpose:
 * JSON would silently drop it, which hides bugs. Omit the key instead.
 */
export function assertJsonSafe(value, path = 'record') {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${path}: number must be finite (got ${value})`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertJsonSafe(item, `${path}[${i}]`));
    return;
  }
  if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) assertJsonSafe(item, `${path}.${key}`);
    return;
  }
  throw new TypeError(`${path}: not JSON-serializable (${value === undefined ? 'undefined' : typeof value})`);
}

/** Throws TypeError when the record does not follow the envelope described above. */
export function validateRecord(record) {
  if (!isPlainObject(record)) throw new TypeError('record must be a plain object');
  for (const field of REQUIRED_STRING_FIELDS) {
    if (typeof record[field] !== 'string' || record[field] === '') throw new TypeError(`record.${field} must be a non-empty string`);
  }
  for (const field of OPTIONAL_STRING_FIELDS) {
    if (field in record && (typeof record[field] !== 'string' || record[field] === '')) throw new TypeError(`record.${field} must be a non-empty string when present`);
  }
  if (record.userId.trim() === '') throw new TypeError('record.userId must not be only whitespace');
  if (record.userId.length > MAX_USER_ID_LENGTH) throw new TypeError(`record.userId must be at most ${MAX_USER_ID_LENGTH} characters`);
  if ('recordSchemaVersion' in record && (!Number.isInteger(record.recordSchemaVersion) || record.recordSchemaVersion < 1)) {
    throw new TypeError('record.recordSchemaVersion must be an integer >= 1 when present');
  }
  if ('stimulusSetVersion' in record) {
    const v = record.stimulusSetVersion;
    if (typeof v !== 'string' || v.trim() === '' || v.length > MAX_STIMULUS_SET_VERSION_LENGTH) {
      throw new TypeError(`record.stimulusSetVersion must be a non-empty string of at most ${MAX_STIMULUS_SET_VERSION_LENGTH} characters when present`);
    }
  }
  if ('mode' in record && !RECORD_MODES.includes(record.mode)) throw new TypeError(`record.mode must be one of ${RECORD_MODES.join(', ')} when present`);
  if ('partial' in record && typeof record.partial !== 'boolean') throw new TypeError('record.partial must be true or false when present');
  if ('completedTrials' in record && (!Number.isInteger(record.completedTrials) || record.completedTrials < 0)) {
    throw new TypeError('record.completedTrials must be an integer >= 0 when present');
  }
  if (!ISO_UTC.test(record.recordedAt)) throw new TypeError('record.recordedAt must be an ISO 8601 UTC string like 2026-11-18T09:00:00.000Z');
  if (!isPlainObject(record.data)) throw new TypeError('record.data must be a plain object');
  assertJsonSafe(record);
  assertRawOnly(record.data);
}

/** Validate, then return a JSON copy with recordSchemaVersion filled in (default 1). Backends store this copy. */
export function normalizeRecord(record) {
  validateRecord(record);
  const copy = JSON.parse(JSON.stringify(record));
  if (copy.recordSchemaVersion === undefined) copy.recordSchemaVersion = DEFAULT_RECORD_SCHEMA_VERSION;
  return copy;
}

/** Throws TypeError unless `id` is a non-empty string (argument check for deleteRecord). */
export function validateId(id) {
  if (typeof id !== 'string' || id === '') throw new TypeError('id must be a non-empty string');
  return id;
}

/** Throws TypeError unless `storage` offers the interface methods of the interface. */
export function assertStorage(storage) {
  for (const method of STORAGE_METHODS) {
    if (!storage || typeof storage[method] !== 'function') throw new TypeError(`storage.${method} is missing`);
  }
}
