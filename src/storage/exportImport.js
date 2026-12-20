// Export / import of records as one JSON document. Pure functions: they only use the storage interface
// (getRecords / listRecords / saveRecord), so they work with any backend. No UI, no files (see browserFiles.js).
//
// Document:
//   { format: 'audhat-records', schemaVersion: 1, exportedAt: '<ISO time>', records: [ <record>, ... ] }
// Only raw records (tags, measured values, metadata) are exported. No audio, no derived scores.
//
// Import rules:
//   - the document must be valid JSON of this format; a schemaVersion NEWER than this code knows is rejected
//   - every record must follow the record envelope (userId, activityId, recordedAt, data) and have an id
//     [ASSUMPTION] a record without an id is rejected: without an id the same file could be imported twice and duplicate everything
//   - mode 'skip-existing' (default): a record whose id already exists is skipped, never overwritten
//     mode 'overwrite' (must be asked for): an existing id is replaced
//   - [ASSUMPTION] the import is not one all-or-nothing transaction. If the storage fails half way (e.g. quota), the error is thrown
//     and `error.importReport` tells what was done so far; records already saved stay saved.
import { StorageFormatError } from './errors.js';
import { validateRecord } from './interface.js';

export const EXPORT_FORMAT = 'audhat-records';
export const EXPORT_SCHEMA_VERSION = 1;
export const IMPORT_MODES = Object.freeze(['skip-existing', 'overwrite']);
const ID_CHUNK = 500; // how many ids are looked up at once

/**
 * Build the export document from the records that match `filter` (same fields as getRecords; default = everything).
 * @param {{getRecords: Function}} storage
 * @param {object} [filter]
 * @param {{now?: () => Date}} [options]  `now` makes the exportedAt time predictable in tests
 */
export async function exportRecords(storage, filter = {}, { now = () => new Date() } = {}) {
  const records = await storage.getRecords(filter);
  return { format: EXPORT_FORMAT, schemaVersion: EXPORT_SCHEMA_VERSION, exportedAt: now().toISOString(), records };
}

/** The export document as JSON text (what goes into the file). */
export const exportToJson = (document) => JSON.stringify(document, null, 2);

/** Check an export document (object or JSON text) and return it. Throws StorageFormatError when it is not usable. */
export function parseExport(input) {
  let doc = input;
  if (typeof input === 'string') {
    try {
      doc = JSON.parse(input);
    } catch (error) {
      throw new StorageFormatError('The file is not valid JSON.', { cause: error });
    }
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) throw new StorageFormatError('The file is not an AUDHAT records export.');
  if (doc.format !== EXPORT_FORMAT) throw new StorageFormatError(`The file is not an AUDHAT records export (format must be "${EXPORT_FORMAT}").`);
  if (!Number.isInteger(doc.schemaVersion) || doc.schemaVersion < 1) throw new StorageFormatError('The file has no valid schemaVersion.');
  if (doc.schemaVersion > EXPORT_SCHEMA_VERSION) {
    throw new StorageFormatError(`The file was made by a newer version of the app (schemaVersion ${doc.schemaVersion}; this version understands up to ${EXPORT_SCHEMA_VERSION}). Update the app first.`);
  }
  if (!Array.isArray(doc.records)) throw new StorageFormatError('The file has no records list.');
  return doc;
}

/** Ids from `ids` that already exist in the storage. */
async function existingIds(storage, ids) {
  const found = new Set();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    for (const summary of await storage.listRecords({ ids: ids.slice(i, i + ID_CHUNK) })) found.add(summary.id);
  }
  return found;
}

/**
 * Import an export document (object or JSON text) into `storage`.
 * @param {{saveRecord: Function, listRecords: Function}} storage
 * @param {object|string} input
 * @param {{mode?: 'skip-existing'|'overwrite'}} [options]
 * @returns {Promise<{added: number, overwritten: number, skipped: number, rejected: Array<{index: number, reason: string}>}>}
 */
export async function importRecords(storage, input, { mode = 'skip-existing' } = {}) {
  if (!IMPORT_MODES.includes(mode)) throw new TypeError(`unknown import mode "${mode}"`);
  const doc = parseExport(input);
  const report = { added: 0, overwritten: 0, skipped: 0, rejected: [] };

  const valid = [];
  doc.records.forEach((record, index) => {
    try {
      validateRecord(record);
      if (record.id === undefined) throw new TypeError('record.id is required for import');
      valid.push({ index, record });
    } catch (error) {
      report.rejected.push({ index, reason: error.message });
    }
  });

  const existing = await existingIds(storage, [...new Set(valid.map(({ record }) => record.id))]);
  const handled = new Set(); // ids already saved by this import (the same id twice in one file)
  try {
    for (const { record } of valid) {
      const exists = existing.has(record.id) || handled.has(record.id);
      if (exists && mode === 'skip-existing') { report.skipped += 1; continue; }
      await storage.saveRecord(record);
      handled.add(record.id);
      if (exists) report.overwritten += 1;
      else report.added += 1;
    }
  } catch (error) {
    if (error && typeof error === 'object') error.importReport = report;
    throw error;
  }
  return report;
}
