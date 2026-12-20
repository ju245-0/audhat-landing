// The login session of this page: who is logged in, which storage / settings store the rest of the app uses, and what happens at login / logout.
// The app keeps ONE storage object and ONE designer-store object (these proxies); the manager switches what they point to.
//   not logged in / staff : the plain local storage (IndexedDB)
//   logged-in subject     : local storage + upload queue (createSyncedStorage); settings from GET /my/settings
//   expert (one account, three modes) : the acting mode (counselor / designer / issuer) is chosen by the tab and sent with every request (X-Audhat-Mode); nothing about the account is cached
//   designer mode / admin : designer settings through the server settings-version API
import { setActiveDesigner } from '../designer/active.js';
import { setActivePlan } from '../designer/activePlan.js';
import { createApiClient, ApiNetworkError, createLocalKv, createPlanLoader, createServerDesignerStore, createServerPlanStore, createSettingsLoader, createSwitchableStorage, createSyncedStorage, exportRecords, exportToJson, messageOf } from '../storage/index.js';
import { routeFor } from './roles.js';

export const MESSAGES = Object.freeze({
  badLogin: '아이디 또는 비밀번호가 맞지 않아요.',
  offline: '서버에 연결할 수 없어요. 연결을 확인하고 다시 해 주세요.',
  expired: '로그인이 풀렸어요. 다시 로그인해 주세요. 보내지 못한 기록은 이 기기에 그대로 있어요.',
  tooMany: '시도가 너무 많아요. 잠시 뒤에 다시 해 주세요.',
  busy: '서버가 지금 바빠요. 잠시 뒤에 다시 해 주세요. (입력한 정보는 문제없어요)',
});

export function createSessionManager({ fetchFn, local, localDesigner, kv = createLocalKv(), now, timers, onSessionLost = () => {}, onAccountChanged = () => {}, apply = setActiveDesigner } = {}) {
  const api = createApiClient({ fetchFn, onUnauthorized: () => sessionLost(), getMode: () => mode, onForbidden: () => { recheck(); } });
  let mode = null; // the acting mode of this page: admin / client / caregiver have one; an expert chooses (setMode)
  let user = null; let synced = null; let loader = null; let serverDesigner = null; let designerScope = 'designer';
  const listeners = new Set();
  const emit = () => { for (const l of listeners) l(syncStatus()); };

  const current = () => synced ?? local;
  const storage = createSwitchableStorage(current);
  const designerStore = new Proxy({}, { get: (_o, name) => { const t = serverDesigner ?? localDesigner; const v = t[name]; return typeof v === 'function' ? (...a) => v.apply(t, a) : v; } });

  async function setUser(u) {
    user = u; mode = u.type === 'expert' ? null : (u.modes?.[0] ?? null); synced = null; loader = null; serverDesigner = null; setActivePlan(null);
    if (u.type === 'client') {
      loader = createSettingsLoader({ api, kv, userCode: u.code, apply });
      await loader.load();
      try { await createPlanLoader({ api, kv, userCode: u.code }).load(); } catch { setActivePlan(null); } // the individual selection (nothing selected = the whole pool)
      synced = createSyncedStorage({ inner: local, api, userCode: u.code, kv, now, timers, stamp: () => loader.stamp() });
      synced.queue.onChange(emit);
      try { await synced.mergeFromServer(); } catch { /* offline: the local copy is what we have */ }
      try { await synced.queueUnsent(); } catch { /* ignore */ }
      synced.queue.resume().catch(() => {});
    } else if (u.type === 'admin') {
      useDesignerScope('system');
      try { apply(await serverDesigner.getActiveDesignerSettings()); } catch { apply(null); }
    }
    emit();
  }
  /** An expert picks the mode of the tab it is in. The designer mode loads that expert's own settings; the other modes need nothing here. */
  async function setMode(m) {
    if (!user || user.type !== 'expert' || !user.modes.includes(m)) return false;
    mode = m;
    if (m === 'designer') {
      useDesignerScope('designer');
      try { apply(await serverDesigner.getActiveDesignerSettings()); } catch { apply(null); }
    }
    return true;
  }
  /** After a 403 the account may have changed (another type, another mode set, disabled): read /me again. Nothing is kept from before. */
  let rechecking = false;
  async function recheck() {
    if (rechecking || !user) return;
    rechecking = true;
    try {
      const r = await api.get('/me', { anonymous: true });
      if (r.status === 401) { sessionLost(); return; }
      if (r.ok && typeof r.body?.type === 'string') {
        const changed = r.body.type !== user.type || JSON.stringify(r.body.modes) !== JSON.stringify(user.modes);
        if (changed) { const keep = mode; await setUser(r.body); if (r.body.type === 'expert' && keep && r.body.modes.includes(keep)) mode = keep; onAccountChanged(r.body); }
      }
    } catch { /* offline: nothing to learn now */ } finally { rechecking = false; }
  }
  /** designer: own versions; admin: the SYSTEM versions (shared defaults). */
  function useDesignerScope(scope) {
    designerScope = scope === 'system' && user?.type === 'admin' ? 'system' : 'designer';
    serverDesigner = createServerDesignerStore({ api, scope: designerScope });
  }
  function sessionLost() {
    if (!user) return;
    synced?.queue.pause(); // the queue stays on this device (it is stored); it goes on after the next login
    user = null; mode = null; synced = null; loader = null; serverDesigner = null; apply(null); setActivePlan(null); emit();
    onSessionLost(MESSAGES.expired);
  }

  // A server error, or an answer that is not the app's own JSON (e.g. a hosting limit page), is NOT a wrong password: say the server is busy.
  const failure = (res) => ((res.body === null || res.status >= 500) ? MESSAGES.busy : (res.status === 429 ? MESSAGES.tooMany : null));
  return {
    api, storage, designerStore, useDesignerScope, setMode, planStore: createServerPlanStore({ api }),
    get user() { return user; },
    get designerScope() { return designerScope; },
    get mode() { return mode; },
    route: () => routeFor(user),
    /** At page start: is there a session cookie that still works? -> { user } | { user: null, offline? } */
    async restore() {
      try {
        const r = await api.get('/me', { anonymous: true });
        if (r.ok && typeof r.body?.type === 'string') { await setUser(r.body); return { user }; }
        return r.ok ? { user: null, offline: true } : { user: null }; // a page that is not the API (200 without a user) = no server behind this address
      } catch (e) { if (e instanceof ApiNetworkError) return { user: null, offline: true }; throw e; }
    },
    async login(loginId, password) {
      try {
        const r = await api.post('/auth/login', { loginId: String(loginId ?? '').trim(), password: String(password ?? '') }, { anonymous: true });
        if (r.ok && typeof r.body?.type === 'string') { await setUser(r.body); return { ok: true, user }; }
        if (r.ok) return { ok: false, message: MESSAGES.offline };
        return { ok: false, message: failure(r) ?? MESSAGES.badLogin }; // never says whether the id exists
      } catch (e) { if (e instanceof ApiNetworkError) return { ok: false, message: MESSAGES.offline }; throw e; }
    },
    async activate(code, loginId, password, profile = null) {
      try {
        const r = await api.post('/auth/activate', { code: String(code ?? '').trim(), loginId: String(loginId ?? '').trim(), password: String(password ?? ''), ...(profile ? { name: String(profile.name ?? '').trim(), birthDate: String(profile.birthDate ?? '').trim() } : {}) }, { anonymous: true });
        return r.ok ? { ok: true } : { ok: false, message: failure(r) ?? messageOf(r, '코드나 입력한 내용을 확인해 주세요.') };
      } catch (e) { if (e instanceof ApiNetworkError) return { ok: false, message: MESSAGES.offline }; throw e; }
    },
    /** The password reset code (made by the admin) + a new password. No login is created: the person logs in afterwards. */
    async reset(code, password) {
      try {
        const r = await api.post('/auth/reset', { code: String(code ?? '').trim(), password: String(password ?? '') }, { anonymous: true });
        return r.ok ? { ok: true } : { ok: false, message: failure(r) ?? messageOf(r, '코드나 입력한 내용을 확인해 주세요.') };
      } catch (e) { if (e instanceof ApiNetworkError) return { ok: false, message: MESSAGES.offline }; throw e; }
    },
    async logout() {
      synced?.queue.pause();
      try { await api.post('/auth/logout', {}, { anonymous: true }); } catch { /* the cookie is cleared by the server when it can be reached; here we just forget the user */ }
      user = null; mode = null; synced = null; loader = null; serverDesigner = null; apply(null); setActivePlan(null); emit();
    },
    /** The participant's own records from the server (null when offline / not a subject): merged with the local ones by the results tab, server wins. */
    async myRecords() {
      if (!synced) return null;
      try { const r = await api.get('/my/records'); return r.ok ? (r.body?.records ?? []).map((x) => ({ ...x.record, id: x.clientRecordId })) : null; } catch { return null; }
    },
    syncStatus: () => (synced ? { ...synced.queue.status(), settings: loader?.current()?.source ?? null } : null),
    retrySync: () => synced?.queue.flush({ force: true }),
    onSyncChange: (l) => { listeners.add(l); return () => listeners.delete(l); },
    /** Backup of every record on this device, no network, works before login. */
    async backupJson() { return exportToJson(await exportRecords(local)); },
  };
  function syncStatus() { return synced ? { ...synced.queue.status(), settings: loader?.current()?.source ?? null } : null; }
}
