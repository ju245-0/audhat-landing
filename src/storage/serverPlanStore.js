// Individual design on the SERVER (designer screens): the designer's own participants, and per participant the append-only versions of the activity selection.
// Saving creates a NEW version and does not change the one in use ("사용 지정" does), like the settings versions. Names are not available to designers (profiles are admin / counselor only).
import { messageOf } from './serverApi.js';

const fail = (res, fallback) => { const e = new Error(messageOf(res, fallback)); e.status = res.status; throw e; };

export function createServerPlanStore({ api }) {
  const base = (code) => `/subjects/${encodeURIComponent(code)}/plan`;
  return {
    async listSubjects() { const r = await api.get('/subjects'); if (!r.ok) fail(r, '참가자 목록을 불러오지 못했어요'); return r.body.subjects.map((s) => ({ code: s.code, recordCount: s.recordCount, lastRecordAt: s.lastRecordAt, settingsSource: s.settingsSource })); },
    async listVersions(code) { const r = await api.get(`${base(code)}/versions`); if (!r.ok) fail(r, '선택 목록을 불러오지 못했어요'); return r.body.versions; },
    async getVersion(code, version) { const r = await api.get(`${base(code)}/versions/${version}`); if (r.status === 404) return null; if (!r.ok) fail(r, '선택을 불러오지 못했어요'); return r.body; },
    async getActive(code) { const r = await api.get(base(code)); if (!r.ok) fail(r, '사용 중인 선택을 불러오지 못했어요'); return r.body; },
    async saveVersion(code, document, note = '') { const r = await api.post(`${base(code)}/versions`, { document, note }); if (!r.ok) fail(r, '선택을 저장하지 못했어요'); return r.body; },
    async activate(code, version) { const r = await api.post(`${base(code)}/versions/${version}/activate`); if (!r.ok) fail(r, '사용 지정하지 못했어요'); return r.body; },
  };
}
