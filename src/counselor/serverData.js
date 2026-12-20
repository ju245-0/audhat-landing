// The counselor's view of the SERVER (B2a). Network only through the api client (src/storage/serverApi.js). No score is stored here:
// the screens compute with buildReport from these raw records.
import { messageOf } from '../storage/index.js';

export class CounselorApiError extends Error {
  constructor(res, fallback) { super(messageOf(res, fallback)); this.name = 'CounselorApiError'; this.status = res?.status ?? 0; }
}
const need = (res, fallback) => { if (!res.ok) throw new CounselorApiError(res, fallback); return res.body; };
const PAGE = 200;

/** @param {{api: {get: Function, post: Function}}} o */
export function createServerCounselorData({ api }) {
  const cache = new Map(); // subject code -> raw record array (kept until reload())
  return {
    async subjects() { return need(await api.get('/subjects'), '참가자 목록을 불러오지 못했어요').subjects; },
    /** All raw records of one subject (pages of 200). The stored records, unchanged. */
    async records(code, { fresh = false } = {}) {
      if (!fresh && cache.has(code)) return cache.get(code);
      const out = []; let after = 0;
      for (let guard = 0; guard < 500; guard++) {
        const b = need(await api.get(`/subjects/${encodeURIComponent(code)}/raw-records?limit=${PAGE}&after=${after}`), '기록을 불러오지 못했어요');
        out.push(...b.records.map((x) => x.record));
        if (b.nextCursor === null || b.nextCursor === undefined) break;
        after = b.nextCursor;
      }
      cache.set(code, out);
      return out;
    },
    /** { active, used:[{…, records}], selected:{settingsUsed, document} }; `pick` = {version, owner} or null (= the one in force). */
    async settings(code, pick = null) {
      const q = pick ? `?version=${Number(pick.version)}&owner=${pick.owner === 'SYSTEM' ? 'system' : 'designer'}` : '';
      return need(await api.get(`/subjects/${encodeURIComponent(code)}/settings${q}`), '설정을 불러오지 못했어요');
    },
    /** { notes, excludedRecordIds } */
    async log(code) { return need(await api.get(`/subjects/${encodeURIComponent(code)}/notes`), '메모를 불러오지 못했어요'); },
    async addNote(code, text) { return need(await api.post(`/subjects/${encodeURIComponent(code)}/notes`, { text }), '메모를 저장하지 못했어요'); },
    async exclude(code, recordId, reason) { return need(await api.post(`/subjects/${encodeURIComponent(code)}/notes`, { entryType: 'exclusion', recordId, reason }), '제외 표시를 저장하지 못했어요'); },
    async revoke(code, recordId, reason = '') { return need(await api.post(`/subjects/${encodeURIComponent(code)}/notes`, { entryType: 'exclusion_revoked', recordId, ...(reason ? { reason } : {}) }), '제외를 취소하지 못했어요'); },
    /** { versions, current }: every saved version of the consultation records and the latest version of each consult date. */
    async consultations(code) { return need(await api.get(`/subjects/${encodeURIComponent(code)}/consultations`), '상담 기록을 불러오지 못했어요'); },
    /** Saves a NEW version (the server never overwrites). payload = { consultDate, story, opinion, prescription }. */
    async saveConsultation(code, payload) { return need(await api.post(`/subjects/${encodeURIComponent(code)}/consultations`, payload), '상담 메모를 저장하지 못했어요'); },
    forget() { cache.clear(); },
  };
}
