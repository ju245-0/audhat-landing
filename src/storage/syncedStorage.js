// Wraps a record storage so every FINAL record is also queued for upload. The wrapped storage is always written first (local-first).
// Flow ("day session") records are saved repeatedly while they are in progress; only the final version is queued, because the server keeps the
// first upload of an id and answers 409 to a different content under the same id.
// Scores are never stored here. Audio is never stored or queued (records hold text and times only).
import { createUploadQueue } from './uploadQueue.js';

const isFinal = (record) => record?.data?.status !== 'in_progress'; // day records and crash-safety checkpoints of a session are not final

/** @returns the storage interface (saveRecord / getRecords / listRecords / deleteRecord) plus .queue and .mergeFromServer */
export function createSyncedStorage({ inner, api, userCode, kv, now, timers, autoRetry, stamp = () => null }) {
  const queue = createUploadQueue({ api, kv, now, timers, autoRetry, userCode, load: async (id) => (await inner.getRecords({ ids: [id] }))[0] ?? null });
  return {
    ...inner,
    queue,
    async saveRecord(record) {
      const settingsUsed = stamp(); // the settings actually in use when the record was made (top-level, not part of the raw data)
      const id = await inner.saveRecord(settingsUsed && record.settingsUsed === undefined ? { ...record, settingsUsed } : record);
      // A day record is saved again after it is final (resultsViewedAt). The server keeps the first upload, so a second version would be a 409:
      // once queued or sent, later saves of the same day record stay on this device only (the local copy is always the newest).
      if (record.kind === 'flow' && (queue.has(id) || queue.isSent(id))) return id;
      if (isFinal({ ...record, id })) queue.enqueue(id).catch(() => {});
      return id;
    },
    /** After login: put the server's own records on this device when they are missing (so the allocation also works on a new device). Local records are never changed. */
    async mergeFromServer() {
      const res = await api.get('/my/records');
      if (!res.ok) return { added: 0, ok: false };
      const have = new Set((await inner.getRecords({})).map((r) => r.id));
      let added = 0;
      for (const item of res.body?.records ?? []) {
        const r = item.record;
        if (!r) continue;
        queue.markSent(item.clientRecordId);
        if (have.has(item.clientRecordId)) continue;
        await inner.saveRecord({ ...r, id: item.clientRecordId });
        added += 1;
      }
      return { added, ok: true };
    },
    /** Local records of this user that were never queued (e.g. saved before the login existed or while logged out): queue them. */
    async queueUnsent() {
      let n = 0;
      for (const r of await inner.getRecords({ userId: userCode })) { if (isFinal(r) && !queue.has(r.id) && !queue.isSent(r.id)) { await queue.enqueue(r.id); n += 1; } }
      return n;
    },
  };
}
