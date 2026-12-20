// A tiny in-memory stand-in for the AUDHAT server, for client tests (the real server is tested in tests/server). fetch-shaped.
export function createFakeServer({ users = {}, records = [], settings = null } = {}) {
  const state = { users: { ...users }, cookie: null, calls: [], records: [...records], versions: [], active: null, settings, down: false, uploadStatus: 201 };
  const res = (status, body = {}) => ({ status, json: async () => body });
  const MODES_OF = { admin: ['admin'], expert: ['issuer', 'designer', 'counselor'], client: ['client'], caregiver: ['caregiver'] };
  const view = (u) => ({ code: u.code, type: u.type, modes: u.modes ?? MODES_OF[u.type], loginId: u.loginId, status: u.status ?? 'active' });
  const json = (b) => (b ? JSON.parse(b) : undefined);
  let m0;
  async function fetchFn(url, init = {}) {
    if (state.down) throw new TypeError('Failed to fetch');
    const method = init.method ?? 'GET'; const body = json(init.body);
    const mode = init.headers?.['X-Audhat-Mode'] ?? null;
    state.calls.push({ method, url, body, mode });
    const me = state.cookie ? state.users[state.cookie] : null;
    if (me && state.refuseMode && mode === state.refuseMode && url !== '/me') return res(403, { error: 'forbidden', message: '권한이 없어요' }); // a stale mode: the account changed behind the page
    const need = () => (me ? null : res(401, { error: 'unauthorized' }));
    if (url === '/me') return need() ?? res(200, view(me));
    if (url === '/auth/login') {
      const u = Object.values(state.users).find((x) => x.loginId === String(body.loginId).trim().toLowerCase() && x.password === body.password);
      if (state.lockout) return res(429, { error: 'too_many' });
      if (!u) return res(401, { error: 'bad_login', message: '아이디 또는 비밀번호가 맞지 않아요' });
      state.cookie = u.code; return res(200, view(u));
    }
    if (url === '/auth/logout') { state.cookie = null; return res(200, { ok: true }); }
    if (url === '/auth/reset') return body.code === 'GOOD-RESET' ? res(200, { code: 'C-0001' }) : res(400, { error: 'invalid_code', message: '코드가 맞지 않거나 이미 썼거나 기간이 지났어요' });
    if (url === '/auth/activate') return body.code === 'GOOD-CODE' ? res(200, { ok: true }) : res(422, { error: 'bad_code', message: '활성화 코드를 확인해 주세요.' });
    if (url === '/my/settings') return need() ?? res(200, { settingsUsed: { ownerType: state.settings ? 'DESIGNER' : 'CONFIG', ownerId: state.settings ? 'E-0001' : null, version: state.settings?.settingsVersion ?? null, isActive: true }, document: state.settings });
    if (url === '/my/records') return need() ?? res(200, { subject: { code: me.code }, records: state.records.map((r) => ({ clientRecordId: r.id, uploadedAt: 'x', record: r })) });
    if (url === '/records') { if (!me) return res(401); if (state.uploadStatus === 201) state.records.push(body.record); return res(state.uploadStatus, {}); }
    if (url === '/guardian/results' && method === 'GET') return need() ?? res(200, state.guardianResults ?? { subject: null, activityIds: [], days: [] });
    if (url === '/subjects' && method === 'GET') return need() ?? res(200, { subjects: state.subjects ?? [] });
    if (url === '/subjects' && method === 'POST') { return res(404, { error: 'not_found' }); } // removed: only an expert issues clients (POST /clients)
    if (url === '/users' && method === 'GET') return need() ?? res(200, { users: Object.values(state.users).map((u) => ({ code: u.code, type: u.type, modes: u.modes ?? MODES_OF[u.type], status: u.status ?? 'active', loginId: u.loginId, issuedByCode: u.issuedByCode ?? null, ...(u.type === 'client' ? { caregiverCode: u.caregiverCode ?? null } : {}), ...(u.type === 'caregiver' ? { clientCode: u.clientCode ?? null } : {}) })) });
    if (url === '/experts' && method === 'POST') return res(201, { code: 'E-0009', activationCode: 'ONE-TIME-EXPERT-CODE', expiresAt: '2026-12-10T00:00:00.000Z' });
    if (url === '/clients' && method === 'POST') {
      const n = (state.clients ?? []).length + 2;
      (state.clients ??= []).push({ code: `C-000${n}`, status: 'invited', createdAt: 'x', caregiver: { code: `CG-000${n}`, status: 'invited' }, ...(state.showProfiles ? { profile: null } : {}) });
      return res(201, { client: { code: `C-000${n}`, activationCode: 'ONE-TIME-CLIENT-CODE', expiresAt: '2026-12-10T00:00:00.000Z' }, caregiver: { code: `CG-000${n}`, activationCode: 'ONE-TIME-CAREGIVER-CODE', expiresAt: '2026-12-10T00:00:00.000Z' } });
    }
    if (url === '/clients' && method === 'GET') return need() ?? res(200, { clients: state.clients ?? [] });
    m0 = /^\/clients\/(C-\d+)\/caregiver$/.exec(url);
    if (m0 && method === 'POST') { const c = (state.clients ?? []).find((x) => x.code === m0[1]); c.caregiver = { code: 'CG-0099', status: 'invited' }; return res(201, { caregiver: { code: 'CG-0099', activationCode: 'ONE-TIME-NEW-CAREGIVER-CODE', expiresAt: '2026-12-10T00:00:00.000Z' } }); }
    m0 = /^\/clients\/(C-\d+)\/(disable|enable)$/.exec(url);
    if (m0) { const c = (state.clients ?? []).find((x) => x.code === m0[1]); if (c) { c.status = m0[2] === 'disable' ? 'disabled' : 'active'; if (c.caregiver) c.caregiver.status = c.status; } return res(200, {}); }
    let m = /^\/(?:users|clients|caregivers)\/([A-Z]+-\d+)\/reset-code$/.exec(url);
    if (m && method === 'POST') { const u = state.users[m[1]] ?? (state.subjects ?? []).find((x) => x.code === m[1]) ?? (state.clients ?? []).find((x) => x.code === m[1]) ?? (state.clients ?? []).map((x) => x.caregiver).find((x) => x?.code === m[1]); const invited = (u?.status ?? 'active') === 'invited'; return res(200, { code: m[1], purpose: invited ? 'activation' : 'reset', ...(invited ? { activationCode: 'ONE-TIME-ACTIVATION-REISSUE' } : { resetCode: 'ONE-TIME-RESET-ISSUED' }), expiresAt: '2026-12-10T00:00:00.000Z' }); }
    m = /^\/subjects\/(C-\d+)\/designer$/.exec(url); if (m && method === 'PUT') { const s = state.subjects.find((x) => x.code === m[1]); s.ownerDesignerCode = body.designerCode; return res(200, { code: m[1], ownerDesignerCode: body.designerCode }); }
    m = /^\/users\/([A-Z]+-\d+)\/(disable|enable)$/.exec(url); if (m) { state.users[m[1]] && (state.users[m[1]].status = m[2] === 'disable' ? 'disabled' : 'active'); return res(200, {}); }
    m = /^\/subjects\/(C-\d+)\/counselors$/.exec(url);
    if (m) {
      const links = (state.links ??= {}); const l = (links[m[1]] ??= { linked: [], former: [] });
      if (method === 'GET') return res(200, { subject: { code: m[1] }, ...l });
      if (method === 'POST') { l.linked.push({ counselorCode: body.counselorCode, linkedAt: '2026-12-03T00:00:00.000Z', unlinkedAt: null }); return res(201, { linked: true }); }
      if (method === 'DELETE') { const i = l.linked.findIndex((x) => x.counselorCode === body.counselorCode); if (i >= 0) l.former.push({ ...l.linked.splice(i, 1)[0], unlinkedAt: '2026-12-03T01:00:00.000Z' }); return res(200, { linked: false }); }
    }
    m = /^\/subjects\/(C-\d+)\/notes$/.exec(url); if (m && method === 'GET') return res(200, { notes: state.notes ?? [], excludedRecordIds: [] });
    m = /^\/subjects\/(C-\d+)\/disclosure$/.exec(url); if (m) { const s = state.subjects.find((x) => x.code === m[1]); s.resultDisclosure = body.resultDisclosure; return res(200, {}); }
    const base = /^\/settings(\/system)?\/versions/.exec(url);
    if (base) {
      const rest = url.slice(base[0].length);
      if (rest === '' && method === 'GET') return need() ?? res(200, { versions: state.versions.map((v) => ({ version: v.version, savedAt: v.savedAt, note: v.note, active: v.version === state.active })) });
      if (rest === '' && method === 'POST') { const version = state.versions.length + 1; state.versions.push({ version, savedAt: '2026-12-02T00:00:00.000Z', note: body.note ?? '', document: { ...body.document, settingsVersion: version } }); return res(201, { version, savedAt: 'x', note: body.note ?? '', warnings: [] }); }
      const act = /^\/(\d+)\/activate$/.exec(rest); if (act) { state.active = Number(act[1]); return res(200, { version: state.active, active: true }); }
      const one = /^\/(\d+)$/.exec(rest); if (one) { const v = state.versions.find((x) => x.version === Number(one[1])); return v ? res(200, { version: v.version, document: v.document, active: v.version === state.active }) : res(404); }
    }
    return res(404, { error: 'not_found' });
  }
  fetchFn.state = state;
  return fetchFn;
}
export const USERS = {
  'C-0001': { code: 'C-0001', type: 'client', loginId: 'kid.one', password: 'correct-horse-1' },
  'E-0001': { code: 'E-0001', type: 'expert', loginId: 'exp.one', password: 'correct-horse-1' },
  'A-0001': { code: 'A-0001', type: 'admin', loginId: 'admin.one', password: 'correct-horse-1' },
  'CG-0001': { code: 'CG-0001', type: 'caregiver', loginId: 'care.one', password: 'correct-horse-1', clientCode: 'C-0001' },
};
