// Phase B1: login session manager (errors, storage switching, 401 handling, backup) and role routing.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { landingTab, routeFor } from '../../src/auth/roles.js';
import { MESSAGES, createSessionManager } from '../../src/auth/sessionManager.js';
import { createMemoryDesignerStore, createMemoryStorage } from '../../src/storage/index.js';
import { USERS, createFakeServer } from './fakeServer.js';

const kvOf = () => { const m = new Map(); return { get: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), set: (k, v) => m.set(k, JSON.stringify(v)) }; };
const rec = (over = {}) => ({ userId: 'C-0001', activityId: 'dictation', sessionId: 's1', kind: 'session', mode: 'regular', recordedAt: '2026-12-01T00:00:00.000Z', data: { units: [] }, ...over });
const make = (opts = {}) => {
  const server = createFakeServer({ users: USERS, ...opts });
  const local = createMemoryStorage(); const lost = []; const applied = [];
  const kv = kvOf();
  const session = createSessionManager({ fetchFn: server, local, localDesigner: createMemoryDesignerStore(), kv, onSessionLost: (m) => lost.push(m), apply: (d) => applied.push(d), timers: { set: () => 0, clear: () => {} } });
  return { server, local, session, lost, applied, kv };
};
const settle = () => new Promise((r) => setTimeout(r, 5));

describe('routing by account type', () => {
  it('client = activities, admin = admin screens, caregiver = a notice, expert = the three mode tabs, nothing else = none', () => {
    expect(routeFor({ type: 'client', modes: ['client'] })).toEqual({ kind: 'area', area: 'activities' });
    expect(routeFor({ type: 'admin', modes: ['admin'] })).toEqual({ kind: 'area', area: 'admin' });
    expect(routeFor({ type: 'caregiver', modes: ['caregiver'] })).toEqual({ kind: 'area', area: 'caregiver' });
    expect(routeFor({ type: 'expert', modes: ['issuer', 'designer', 'counselor'] })).toEqual({ kind: 'tabs', tabs: ['counselor', 'designer', 'issuer'] }); // shown as 상담자 · 설계자 · 계정 발급
    expect(routeFor({ type: 'expert', modes: [] })).toEqual({ kind: 'none' });
    expect(routeFor({ type: 'subject' })).toEqual({ kind: 'none' }); // the old role names mean nothing any more
    expect(routeFor(null)).toEqual({ kind: 'none' });
  });
  it('landing tab rule: the tab used last in this page when the account holds it, else 상담자, 설계자, 계정 발급 in that order', () => {
    const all = ['issuer', 'designer', 'counselor'];
    expect(landingTab(all, null)).toBe('counselor');
    expect(landingTab(all, 'issuer')).toBe('issuer');
    expect(landingTab(all, 'designer')).toBe('designer');
    expect(landingTab(['issuer', 'designer'], null)).toBe('designer');
    expect(landingTab(['issuer'], null)).toBe('issuer');
    expect(landingTab(['designer', 'counselor'], 'issuer')).toBe('counselor'); // a remembered tab the account no longer holds is ignored
    expect(landingTab([], 'issuer')).toBeNull();
    expect(landingTab(all, 'admin')).toBe('counselor');
  });
});

describe('login', () => {
  it('a server error or a hosting limit page (not our JSON) is "busy", never "wrong password"', async () => {
    const mk = (status, body) => createSessionManager({ fetchFn: async () => ({ status, json: async () => { if (body === undefined) throw new Error('html'); return body; } }), local: createMemoryStorage(), localDesigner: createMemoryDesignerStore(), kv: kvOf(), timers: { set: () => 0, clear: () => {} } });
    expect((await mk(500, { error: 'server_error', message: 'x' }).login('kid.one', 'correct-horse-1')).message).toBe(MESSAGES.busy);
    expect((await mk(503, undefined).login('kid.one', 'correct-horse-1')).message).toBe(MESSAGES.busy);
    expect((await mk(429, undefined).login('kid.one', 'correct-horse-1')).message).toBe(MESSAGES.busy); // a limit page of the host, not our JSON
    expect((await mk(429, { error: 'rate_limited', message: 'x' }).login('kid.one', 'correct-horse-1')).message).toBe(MESSAGES.tooMany);
    expect((await mk(401, { error: 'invalid_credentials', message: 'x' }).login('kid.one', 'wrong')).message).toBe(MESSAGES.badLogin);
    expect(MESSAGES.busy).not.toMatch(/판정/);
  });
  it('unknown id and wrong password give the SAME generic message (nothing about whether the id exists); too many tries and offline have their own', async () => {
    const { session, server } = make();
    const a = await session.login('nobody.here', 'whatever-123'); const b = await session.login('kid.one', 'wrong-password');
    expect(a).toEqual({ ok: false, message: MESSAGES.badLogin }); expect(b).toEqual(a);
    server.state.lockout = true; expect((await session.login('kid.one', 'correct-horse-1')).message).toBe(MESSAGES.tooMany);
    server.state.lockout = false; server.state.down = true; expect((await session.login('kid.one', 'x')).message).toBe(MESSAGES.offline);
  });
  it('ids are not case sensitive (sent trimmed, the server lowercases)', async () => {
    const { session } = make();
    expect((await session.login('  KID.One ', 'correct-horse-1')).ok).toBe(true);
    expect(session.user.code).toBe('C-0001');
  });
  it('restore() uses the cookie session; no session = no user; offline is reported', async () => {
    const m = make(); expect(await m.session.restore()).toEqual({ user: null });
    await m.session.login('kid.one', 'correct-horse-1');
    const again = createSessionManager({ fetchFn: m.server, local: m.local, localDesigner: createMemoryDesignerStore(), kv: kvOf(), apply: () => {}, timers: { set: () => 0, clear: () => {} } });
    expect((await again.restore()).user.code).toBe('C-0001');
    m.server.state.down = true; expect((await createSessionManager({ fetchFn: m.server, local: m.local, localDesigner: createMemoryDesignerStore(), kv: kvOf(), apply: () => {} }).restore()).offline).toBe(true);
  });
  it('activation errors from the server are shown as sent; success only says the account exists (the person logs in next)', async () => {
    const { session } = make();
    expect(await session.activate('BAD', 'new.person', 'long-enough-1')).toEqual({ ok: false, message: '활성화 코드를 확인해 주세요.' });
    expect(await session.activate('GOOD-CODE', 'new.person', 'long-enough-1')).toEqual({ ok: true });
    expect(session.user).toBeNull();
  });
  it('reset: the server message is shown as sent, success logs nobody in, only the code and the password are sent (trimmed code)', async () => {
    const { session, server } = make();
    expect(await session.reset('BAD', 'long-enough-1')).toEqual({ ok: false, message: '코드가 맞지 않거나 이미 썼거나 기간이 지났어요' });
    expect(await session.reset('  GOOD-RESET ', 'long-enough-1')).toEqual({ ok: true });
    expect(session.user).toBeNull();
    expect(server.state.calls.filter((c) => c.url === '/auth/reset').at(-1).body).toEqual({ code: 'GOOD-RESET', password: 'long-enough-1' });
    server.state.down = true;
    expect(await session.reset('GOOD-RESET', 'long-enough-1')).toEqual({ ok: false, message: MESSAGES.offline });
  });
});

describe('a logged-in subject', () => {
  it('loads settings from the server, merges the server records, saves local-first and uploads; staff storage stays plain', async () => {
    const settings = { schemaVersion: 1, settingsVersion: 7 };
    const m = make({ settings, records: [rec({ id: 'srv-1', sessionId: 'on-server' })] });
    await m.session.login('kid.one', 'correct-horse-1');
    expect(m.applied.at(-1)).toEqual(settings);
    expect((await m.local.getRecords({})).map((r) => r.id)).toContain('srv-1'); // so the allocation also works on a new device
    const id = await m.session.storage.saveRecord(rec());
    await settle();
    expect((await m.local.getRecords({ ids: [id] })).length).toBe(1);
    expect(m.server.state.records.some((r) => r.id === id)).toBe(true);
    expect(m.session.syncStatus()).toMatchObject({ pending: 0, settings: 'server' });
    expect((await m.local.getRecords({ ids: [id] }))[0].settingsUsed).toMatchObject({ ownerType: 'DESIGNER', version: 7 });
  });
  it('offline at login: cached settings are used when known, records stay local and go up later', async () => {
    const m = make({ settings: { schemaVersion: 1, settingsVersion: 2 } });
    await m.session.login('kid.one', 'correct-horse-1');
    await m.session.logout();
    m.server.state.cookie = 'C-0001'; m.server.state.down = true; // cookie still valid but the network is gone
    await m.session.restore();
    expect(m.session.user).toBeNull();
    m.server.state.down = false; await m.session.login('kid.one', 'correct-horse-1');
    m.server.state.down = true;
    const id = await m.session.storage.saveRecord(rec({ sessionId: 'offline-one' })); await settle();
    expect(m.session.syncStatus().pending).toBe(1); expect((await m.local.getRecords({ ids: [id] })).length).toBe(1);
    m.server.state.down = false; await m.session.retrySync();
    expect(m.session.syncStatus().pending).toBe(0);
  });
  it('a 401 in the middle sends the person to the login with the queue kept; after login the waiting records go up', async () => {
    const m = make();
    await m.session.login('kid.one', 'correct-horse-1');
    m.server.state.cookie = null; // the session expired on the server
    const id = await m.session.storage.saveRecord(rec({ sessionId: 'expired' })); await settle();
    expect(m.lost).toEqual([MESSAGES.expired]); expect(m.session.user).toBeNull();
    expect((await m.local.getRecords({ ids: [id] })).length).toBe(1); // nothing lost
    expect(m.server.state.records.find((r) => r.id === id)).toBeUndefined();
    await m.session.login('kid.one', 'correct-horse-1'); await settle();
    expect(m.server.state.records.find((r) => r.id === id)).toBeTruthy();
  });
  it('logout forgets the user and goes back to plain local storage (no uploads)', async () => {
    const m = make();
    await m.session.login('kid.one', 'correct-horse-1'); await m.session.logout();
    expect(m.session.user).toBeNull(); expect(m.applied.at(-1)).toBeNull();
    const before = m.server.state.calls.length;
    await m.session.storage.saveRecord(rec({ sessionId: 'after-logout' })); await settle();
    expect(m.server.state.calls.length).toBe(before);
  });
});

describe('the acting mode of a request', () => {
  it('an expert sends no mode until a tab is chosen, then X-Audhat-Mode with every request; the designer mode loads that expert\'s own settings; a mode the account does not hold is refused here', async () => {
    const m = make(); const doc = { schemaVersion: 1, settingsVersion: 3 };
    await m.session.login('exp.one', 'correct-horse-1');
    expect(m.session.mode).toBeNull();
    expect(await m.session.setMode('admin')).toBe(false); expect(await m.session.setMode('client')).toBe(false); expect(m.session.mode).toBeNull();
    expect(await m.session.setMode('issuer')).toBe(true); await m.session.api.get('/clients');
    expect(m.server.state.calls.at(-1)).toMatchObject({ url: '/clients', mode: 'issuer' });
    await m.session.setMode('counselor'); await m.session.api.get('/subjects');
    expect(m.server.state.calls.at(-1)).toMatchObject({ url: '/subjects', mode: 'counselor' });
    await m.session.setMode('designer'); expect(m.server.state.calls.some((c) => c.url.startsWith('/settings/versions') && c.mode === 'designer')).toBe(true);
    expect(m.session.designerScope).toBe('designer'); void doc;
  });
  it('admin / client / caregiver have their one mode from the start; /me is asked without a mode', async () => {
    for (const [id, mode] of [['admin.one', 'admin'], ['kid.one', 'client'], ['care.one', 'caregiver']]) {
      const m = make(); await m.session.login(id, 'correct-horse-1');
      expect(m.session.mode).toBe(mode);
    }
    const m = make(); await m.session.login('exp.one', 'correct-horse-1'); await m.session.setMode('issuer'); await m.session.restore();
    expect(m.server.state.calls.filter((c) => c.url === '/me').every((c) => c.mode === null)).toBe(true);
  });
  it('the mode is not remembered after logout or a lost session (nothing about the account is cached)', async () => {
    const m = make(); await m.session.login('exp.one', 'correct-horse-1'); await m.session.setMode('issuer');
    await m.session.logout(); expect(m.session.mode).toBeNull(); expect(m.session.user).toBeNull();
    await m.session.login('exp.one', 'correct-horse-1'); expect(m.session.mode).toBeNull();
  });
  it('a stale mode: when the server answers 403 the account is read again; a changed account is taken over (the page is told) and a disabled one is sent to the login', async () => {
    const m = make(); const changed = [];
    const session = createSessionManager({ fetchFn: m.server, local: m.local, localDesigner: createMemoryDesignerStore(), kv: kvOf(), apply: () => {}, onSessionLost: (x) => m.lost.push(x), onAccountChanged: (u) => changed.push(u.type), timers: { set: () => 0, clear: () => {} } });
    await session.login('exp.one', 'correct-horse-1'); await session.setMode('designer');
    m.server.state.users['E-0001'] = { ...m.server.state.users['E-0001'], modes: ['counselor'] }; // behind the page the account lost two modes
    m.server.state.refuseMode = 'designer';
    await session.api.get('/settings/versions'); await settle();
    expect(changed).toEqual(['expert']); expect(session.user.modes).toEqual(['counselor']); expect(session.mode).toBeNull(); // the old mode is not kept
    m.server.state.refuseMode = 'counselor'; m.server.state.cookie = null; // the session itself is gone
    await session.setMode('counselor'); await session.api.get('/subjects'); await settle();
    expect(m.lost).toEqual([MESSAGES.expired]);
  });
});

describe('staff settings store and backup', () => {
  it('a designer saves / lists / activates through /settings/versions; an admin through /settings/system/versions', async () => {
    for (const [loginId, prefix] of [['exp.one', '/settings/versions'], ['admin.one', '/settings/system/versions']]) {
      const m = make(); await m.session.login(loginId, 'correct-horse-1'); await m.session.setMode('designer'); // an expert works in the designer mode here (an admin has its one mode)
      const saved = await m.session.designerStore.saveDesignerSettings({ schemaVersion: 1, settingsVersion: 0, note: '첫' });
      expect(saved.settingsVersion).toBe(1);
      expect((await m.session.designerStore.listDesignerSettings())[0]).toMatchObject({ settingsVersion: 1, active: true });
      expect((await m.session.designerStore.getActiveDesignerSettings()).settingsVersion).toBe(1);
      expect(JSON.stringify(m.server.state.calls.map((c) => c.url))).toContain(prefix);
    }
  });
  it('backup downloads every browser record as JSON with no network, also before login', async () => {
    const m = make(); await m.local.saveRecord(rec({ sessionId: 'old-1' })); m.server.state.down = true;
    const before = m.server.state.calls.length;
    const text = await m.session.backupJson();
    expect(JSON.parse(text).records.length).toBe(1); expect(m.server.state.calls.length).toBe(before);
  });
});

describe('the client codes 8888 and 9999 are gone', () => {
  it('no code box, no code file reader, no DESIGNER_ENTRY export', () => {
    const app = readFileSync('src/ui/app.js', 'utf8');
    expect(app).not.toMatch(/counselor-code|designer-code|counselorEntry|DESIGNER_ENTRY|'8888'|'9999'/);
    expect(readFileSync('src/config/modeCodes.js', 'utf8')).not.toMatch(/DESIGNER_ENTRY|designerEntry/);
    expect(readFileSync('src/config/counselorEntry.json', 'utf8')).not.toMatch(/9999/);
    expect(readFileSync('src/config/designerEntry.json', 'utf8')).not.toMatch(/8888/);
  });
});
