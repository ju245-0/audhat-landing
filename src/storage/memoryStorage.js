// In-memory implementation of the storage interface (see interface.js). Used by tests.
// Nothing is persisted: data lives only as long as the returned object. Each call creates an independent store.
import { normalizeRecord, validateId } from './interface.js';
import { compareEntries, matchesQuery, validateQuery } from './query.js';

const clone = (value) => JSON.parse(JSON.stringify(value));

export function createMemoryStorage() {
  /** @type {Map<string, {record: object, order: number}>} */
  const records = new Map();
  let idCounter = 0;
  let orderCounter = 0;

  const select = (query = {}) => {
    validateQuery(query);
    return [...records.values()]
      .filter(({ record }) => matchesQuery(record, query))
      .sort(compareEntries)
      .map(({ record }) => record);
  };

  return {
    async saveRecord(record) {
      const stored = normalizeRecord(record);
      if (stored.id === undefined) stored.id = `mem-${++idCounter}`;
      const existing = records.get(stored.id);
      // Replacing keeps the original position among records with the same recordedAt.
      records.set(stored.id, { record: stored, order: existing ? existing.order : ++orderCounter });
      return stored.id;
    },

    async deleteRecord(id) {
      validateId(id);
      return records.delete(id);
    },

    async getRecords(query = {}) {
      return select(query).map(clone); // copies: callers cannot change what is stored
    },

    async listRecords(query = {}) {
      return select(query).map((record) => {
        const { data, ...summary } = clone(record); // eslint-disable-line no-unused-vars
        return summary;
      });
    },
  };
}
