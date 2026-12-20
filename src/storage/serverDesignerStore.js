// The designer-settings store on the SERVER (same interface as designerStore.js). Versions are immutable on the server; "save" = create a new
// version and make it the active one (same behavior as the local store). scope 'designer' = my own versions, 'system' = the SYSTEM versions (admin).
import { messageOf } from './serverApi.js';

const fail = (res, fallback) => { const e = new Error(messageOf(res, fallback)); e.status = res.status; throw e; };

export function createServerDesignerStore({ api, scope = 'designer' }) {
  const base = scope === 'system' ? '/settings/system/versions' : '/settings/versions';
  const list = async () => { const r = await api.get(base); if (!r.ok) fail(r, '설정 목록을 불러오지 못했어요'); return r.body.versions; };
  const get = async (v) => { const r = await api.get(`${base}/${v}`); if (r.status === 404) return null; if (!r.ok) fail(r, '설정을 불러오지 못했어요'); return r.body.document; };
  const rename = (doc, v) => ({ ...doc, settingsVersion: v });
  return {
    scope,
    /** Creates a NEW immutable version. `activate` (default true, the old behavior) also makes it the one in use; the designer screens pass false (B2b). */
    async saveDesignerSettings(doc, { activate = true } = {}) {
      const { settingsVersion, savedAt, ...document } = doc; // eslint-disable-line no-unused-vars
      const c = await api.post(base, { document, note: doc.note ?? '' });
      if (!c.ok) fail(c, '설정을 저장하지 못했어요');
      if (activate) {
        const a = await api.post(`${base}/${c.body.version}/activate`);
        if (!a.ok) fail(a, '새 버전을 사용 중으로 바꾸지 못했어요');
      }
      return rename(await get(c.body.version), c.body.version);
    },
    async listDesignerSettings() { return (await list()).map((v) => ({ settingsVersion: v.version, savedAt: v.savedAt, note: v.note ?? '', active: v.active, authorCode: v.authorCode ?? null })); },
    async getDesignerSettings(version) { const d = await get(version); return d ? rename(d, version) : null; },
    async getActiveDesignerSettings() { const a = (await list()).find((v) => v.active); return a ? rename(await get(a.version), a.version) : null; },
    async activateDesignerSettings(version) {
      const a = await api.post(`${base}/${version}/activate`);
      if (!a.ok) fail(a, '사용 중으로 바꾸지 못했어요');
      return rename(await get(version), version);
    },
    /** How many subjects the version in use reaches: a designer's own subjects; for SYSTEM the subjects whose designer has no active version. null = unknown. */
    async impact() {
      const subs = await api.get('/subjects');
      if (!subs.ok) return null;
      return scope === 'system' ? subs.body.subjects.filter((s) => s.settingsSource?.ownerType !== 'DESIGNER').length : subs.body.subjects.length;
    },
    /** One line for the designer screen: which version is in use and which subjects it reaches. */
    async describe() {
      const active = (await list()).find((v) => v.active);
      if (scope === 'system') return active ? `사용 중인 전체 기본 설정: 버전 ${active.version}. 담당 설계자의 설정이 없는 모든 참가자에게 적용돼요.` : '사용 중인 전체 기본 설정이 없어요(내장 기본값 사용).';
      const subs = await api.get('/subjects');
      const mine = subs.ok ? subs.body.subjects.length : null;
      return active ? `사용 중인 버전: ${active.version}. 내 참가자 ${mine ?? '?'}명에게 바로 적용돼요.` : `사용 중인 버전이 없어요. 내 참가자 ${mine ?? '?'}명은 전체 기본 설정(또는 내장 기본값)을 써요.`;
    },
  };
}
