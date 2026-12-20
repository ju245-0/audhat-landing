// IndexedDB schema versions and the upgrade path (migration scaffolding).
//
// Version 1 (now): one object store "records" (keyPath "id") with these indexes:
//   userId, activityId, sessionId   the field of the same name
//   recordedAt                      the record's time as a number (milliseconds), so ranges and ordering compare real instants
//   seq                             the order in which records were first saved (keeps ties in recordedAt in save order)
// Every stored value is the record itself plus two internal fields, `_recordedAtMs` and `_seq`; they are removed on reading.
//
// Adding version 2 later: bump CURRENT_DB_VERSION to 2 and add MIGRATIONS[2] = (db, transaction) => { ... }.
// Each step runs once, in order, inside the upgrade transaction, starting from the version the browser already has
// (a brand-new database starts from 0 and runs every step). Steps must only use the given transaction.
import { StorageVersionError } from './errors.js';

export const DEFAULT_DB_NAME = 'audhat';
export const CURRENT_DB_VERSION = 1;
export const RECORDS_STORE = 'records';
export const INDEXES = Object.freeze({
  userId: 'userId',
  activityId: 'activityId',
  sessionId: 'sessionId',
  recordedAt: '_recordedAtMs',
  seq: '_seq',
});

/** version -> (db, transaction) => void. Add new versions here. */
export const MIGRATIONS = Object.freeze({
  1(db) {
    const store = db.createObjectStore(RECORDS_STORE, { keyPath: 'id' });
    for (const [name, keyPath] of Object.entries(INDEXES)) store.createIndex(name, keyPath, { unique: false });
  },
});

/**
 * Run every missing step from oldVersion + 1 up to newVersion.
 * Throws StorageVersionError when a step is missing (the caller then aborts the upgrade).
 */
export function runMigrations(db, transaction, oldVersion, newVersion, migrations = MIGRATIONS) {
  for (let version = oldVersion + 1; version <= newVersion; version++) {
    const step = migrations[version];
    if (typeof step !== 'function') throw new StorageVersionError(`No migration step for database version ${version}.`);
    step(db, transaction);
  }
}
