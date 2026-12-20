// @vitest-environment jsdom
// Phase B1 screens: login, activation, role routing, admin and designer management, one-time codes, dev launcher still works.
import { afterEach, describe, expect, it } from 'vitest';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createSessionManager } from '../../src/auth/sessionManager.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryDesignerStore, createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';
import { setActiveDesigner } from '../../src/designer/active.js';
import { USERS, createFakeServer } from './fakeServer.js';

const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); } throw new Error(`timed out waiting for ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
const type = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
const submit = (sel) => q(sel).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const text = () => document.body.textContent;

let app = null;
afterEach(() => { app?.dispose(); app = null; setActiveDesigner(null); });

function open({ devEntry = false, ...serverOpts } = {}) {
  const server = createFakeServer({ users: USERS, ...serverOpts });
  const local = createMemoryStorage();
  const copied = [];
  const session = createSessionManager({ fetchFn: server, local, localDesigner: createMemoryDesignerStore(), apply: () => {}, timers: { set: () => 0, clear: () => {} }, onSessionLost: (m) => app.sessionLost(m), onAccountChanged: () => app.accountChanged() });
  const root = document.createElement('div'); document.body.replaceChildren(root);
  app = createApp({ root, services: {
    session, storage: session.storage, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
    createProvider: (m) => createStimulusProvider({ loader: { loadManifest: async () => { throw new Error('none'); }, loadClip: async () => ({}) }, mode: m }),
    clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, download: () => {}, copyText: async (t) => { copied.push(t); }, devEntry, confirm: () => true,
  } });
  app.start();
  return { server, copied, local, session };
}
const login = async (id, pw = 'correct-horse-1') => { await until(() => q('#login-id'), 'login form'); type('#login-id', id); type('#login-password', pw); submit('.login-form'); };

describe('login screen', () => {
  it('shows the login first (not the old code start screen) with the id and password hints; no participant code field, no mode boxes', async () => {
    open();
    await until(() => q('.login-form'), 'login');
    expect(text()).not.toContain('대문자와 소문자를 구분하지 않아요'); expect(text()).not.toContain('AUDHAT 웹');
    expect(q('h1.brand').textContent).toBe('AUDHAT'); expect(q('.logo-slot')).not.toBeNull(); expect(q('img')).toBeNull(); // an empty logo slot, no broken image
    expect(q('label[for="login-id"]').textContent).toBe('ID'); expect(q('#login-id-hint').textContent).toBe('대소문자 구분 없음.'); expect(q('#login-id').getAttribute('aria-describedby')).toBe('login-id-hint');
    expect(q('label[for="login-password"]').textContent).toBe('비밀번호'); expect(q('.login-submit').textContent).toBe('로그인'); expect(q('.to-activate').textContent).toBe('회원가입');
    expect(q('#participant-code')).toBeNull(); expect(q('.mode-toggle')).toBeNull(); expect(q('.counselor-toggle')).toBeNull(); expect(q('.designer-toggle')).toBeNull();
    expect(q('label[for="login-id"]')).not.toBeNull(); expect(q('.error[role="alert"]')).not.toBeNull();
  });
  it('a wrong login shows ONE generic Korean message whether or not the id exists', async () => {
    open();
    await login('nobody.here', 'x-wrong-pass'); await until(() => q('.error').textContent, 'error');
    const first = q('.error').textContent;
    type('#login-id', 'kid.one'); type('#login-password', 'bad-password-1'); submit('.login-form');
    await until(() => q('.error').textContent === first && q('#login-password').value === '', 'same message');
    expect(first).toBe('아이디 또는 비밀번호가 맞지 않아요.');
  });
  it('the login screen no longer offers the backup (the feature itself stays); the offline start still says so plainly', async () => {
    const downloads = []; const server = createFakeServer({ users: USERS }); server.state.down = true;
    const local = createMemoryStorage(); await local.saveRecord({ userId: 'P1', activityId: 'dictation', recordedAt: '2026-12-01T00:00:00.000Z', data: {} });
    const session = createSessionManager({ fetchFn: server, local, localDesigner: createMemoryDesignerStore(), apply: () => {} });
    const root = document.createElement('div'); document.body.replaceChildren(root);
    app = createApp({ root, services: { session, storage: session.storage, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }), createProvider: () => ({}), clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, download: (t) => downloads.push(t) } });
    app.start(); await until(() => q('.login-form'), 'login');
    expect(text()).toContain('서버에 연결할 수 없어요'); // offline at start is said plainly
    expect(q('.backup')).toBeNull(); expect(text()).not.toContain('이 기기의 기록 백업 받기'); expect(text()).not.toContain('백업은 이 기기에 저장된 기록을 파일로 내려받아요');
    expect(downloads).toHaveLength(0);
    expect(JSON.parse(await session.backupJson()).records).toHaveLength(1); // the backup function is still there (staff home: 이 기기의 기록 백업)
  });
});

describe('activation screen', () => {
  it('checks the password length and confirmation before asking the server; shows the server message; success goes back to login', async () => {
    const { server } = open(); await until(() => q('.to-activate'), 'link'); q('.to-activate').click();
    await until(() => q('.activate-form'), 'activate form');
    expect(text()).toContain('비밀번호는 8자 이상이에요'); expect(text()).toContain('대문자로 쓰면 소문자로 바뀌어요');
    expect(q('label[for="act-name"]').textContent).toBe('이름'); expect(q('label[for="act-birth"]').textContent).toBe('생년월일'); expect(q('#act-birth').type).toBe('date');
    expect(q('#act-kind').value).toBe('client'); // a client is the default: name and birth date are asked
    type('#act-code', 'BAD'); type('#act-login-id', 'New.Person'); type('#act-password', 'long-enough-1'); type('#act-password2', 'long-enough-1'); submit('.activate-form');
    expect(q('.error').textContent).toMatch(/빈 칸/); // name and birth date are required for a client
    type('#act-name', '가상 이름'); type('#act-birth', '2999-01-01'); submit('.activate-form');
    expect(q('.error').textContent).toMatch(/오늘 이후/);
    type('#act-birth', '2012-05-05'); type('#act-password', 'short'); type('#act-password2', 'short'); submit('.activate-form');
    expect(q('.error').textContent).toMatch(/8자 이상/);
    type('#act-password', 'long-enough-1'); type('#act-password2', 'different-1'); submit('.activate-form');
    expect(q('.error').textContent).toMatch(/서로 달라요/);
    expect(server.state.calls.some((c) => c.url === '/auth/activate')).toBe(false);
    type('#act-password2', 'long-enough-1'); submit('.activate-form');
    await until(() => q('.error').textContent.includes('활성화 코드를 확인'), 'server message');
    type('#act-code', 'GOOD-CODE'); submit('.activate-form');
    await until(() => q('.login-form'), 'back to login'); expect(text()).toContain('계정이 만들어졌어요');
    const sent = server.state.calls.filter((c) => c.url === '/auth/activate').at(-1);
    expect(JSON.stringify(sent.body ?? sent)).toContain('2012-05-05');
  });
  it('an expert or a caregiver signs up with the code, an id and a password only: no name and no birth date are asked or sent', async () => {
    const { server } = open(); await until(() => q('.to-activate'), 'link'); q('.to-activate').click(); await until(() => q('.activate-form'), 'form');
    for (const kind of ['expert', 'caregiver']) {
      q('#act-kind').value = kind; q('#act-kind').dispatchEvent(new Event('change', { bubbles: true }));
      expect(q('#act-name').closest('.field').hidden).toBe(true); expect(q('#act-birth').closest('.field').hidden).toBe(true);
      type('#act-code', 'GOOD-CODE'); type('#act-login-id', `new.${kind}`); type('#act-password', 'long-enough-1'); type('#act-password2', 'long-enough-1'); submit('.activate-form');
      await until(() => q('.login-form'), `login after ${kind}`);
      const sent = server.state.calls.filter((c) => c.url === '/auth/activate').at(-1).body;
      expect(sent).toEqual({ code: 'GOOD-CODE', loginId: `new.${kind}`, password: 'long-enough-1' });
      q('.to-activate').click(); await until(() => q('.activate-form'), 'form again');
    }
  });
});

describe('screens by account type and the expert tabs', () => {
  it('a client goes straight to the activity flow with a logout button, and sees no sync line or account code while all is well', async () => {
    open(); await login('kid.one');
    await until(() => q('input[name="preferred"]'), 'today');
    expect(text()).toContain('오늘의 활동'); expect(q('.app-header .logout').hidden).toBe(false);
    expect(q('.sync-slot').hidden).toBe(true); expect(text()).not.toContain('모든 기록이 서버에 보내졌어요'); expect(q('.who')).toBeNull(); expect(text()).not.toMatch(/(?:CG|[ACE])-\d{4}/); // client: no sync line, no account code, no reserved space
    expect(q('.expert-tabs')).toBeNull();
  });
  it('G: the client home has no export button (raw records stay with the counselor / designer)', async () => {
    open(); await login('kid.one');
    await until(() => q('input[name="preferred"]'), 'today');
    await until(() => q('.go-home') && !q('.go-home').hidden, 'home button in the header'); q('.go-home').click();
    await until(() => q('.today-summary'), 'home');
    expect(q('.export')).toBeNull(); expect(text()).not.toContain('기록 내보내기');
    expect(q('.tab-results')).not.toBeNull(); // the results tab stays
  });
  it('a caregiver gets only a notice that the caregiver screen opens soon (no client code, no data)', async () => {
    const { server } = open(); await login('care.one'); await until(() => q('.caregiver-pending'), 'notice');
    expect(q('.caregiver-pending').textContent).toMatch(/곧 열려요/); expect(text()).not.toMatch(/C-\d{4}/); expect(q('.expert-tabs')).toBeNull();
    expect(server.state.calls.filter((c) => c.url !== '/auth/login' && c.url !== '/me')).toEqual([]); // nothing is read
  });
  it('the fixed header carries ← 이전 화면 / 처음으로 / 로그아웃; screens have no back link or logout of their own; the header is absent on the login screen', async () => {
    open(); await until(() => q('.login-form'), 'login');
    expect(q('.app-header').hidden).toBe(true);
    await login('exp.one'); await until(() => q('.counselor-empty'), 'counselor tab');
    expect(q('.app-header').hidden).toBe(false); expect(q('.app-header .logout').hidden).toBe(false);
    expect(document.querySelectorAll('.logout').length).toBe(1);
    expect(q('.screen .back')).toBeNull();
  });
  it('logout returns to the login screen', async () => {
    open(); await login('kid.one'); await until(() => q('.app-header .logout'), 'logout'); q('.app-header .logout').click();
    await until(() => q('.login-form'), 'login again');
  });
  it('an expert lands on 상담자 and sees the three tabs 상담자 · 설계자 · 계정 발급 in that order, every request carrying the mode of the tab', async () => {
    const { server } = open(); await login('exp.one'); await until(() => q('.counselor-empty'), 'counselor tab');
    expect(qa('.expert-tabs .frame-tab').map((b) => b.textContent)).toEqual(['상담자', '설계자', '계정 발급']);
    expect(q('.tab-counselor').getAttribute('aria-selected')).toBe('true'); expect(q('.area-designer')).toBeNull(); // no chooser any more
    expect(server.state.calls.filter((c) => c.url === '/subjects').every((c) => c.mode === 'counselor')).toBe(true);
    q('.tab-designer').click(); await until(() => q('.go-designer'), 'designer tab');
    expect(q('.tab-designer').getAttribute('aria-selected')).toBe('true'); expect(q('.go-subjects')).not.toBeNull(); expect(q('.go-accounts')).toBeNull(); expect(q('.go-links')).toBeNull(); expect(q('.go-test')).not.toBeNull();
    expect(server.state.calls.some((c) => c.url === '/settings/versions' && c.mode === 'designer')).toBe(true);
    q('.tab-issuer').click(); await until(() => q('.create-client'), 'issue tab');
    expect(server.state.calls.filter((c) => c.url === '/clients').every((c) => c.mode === 'issuer')).toBe(true);
    q('.tab-counselor').click(); await until(() => q('.counselor-empty'), 'back on the counselor tab');
  });
  it('landing rule: the tab used last in this page comes back when 처음으로 goes home; a new login starts on 상담자 again', async () => {
    open(); await login('exp.one'); await until(() => q('.tab-issuer'), 'tabs');
    q('.tab-issuer').click(); await until(() => q('.create-client'), 'issue tab');
    q('.go-start').click(); await until(() => q('.tab-issuer') && q('.tab-issuer').getAttribute('aria-selected') === 'true' && q('.create-client'), 'back on the last tab');
    q('.app-header .logout').click(); await until(() => q('.login-form'), 'login');
    await login('exp.one'); await until(() => q('.counselor-empty'), 'counselor again'); expect(q('.tab-counselor').getAttribute('aria-selected')).toBe('true');
  });
  it('admin sees the accounts and shared settings, with no tabs; the expert designer tab shows its own account code', async () => {
    open(); await login('exp.one'); await until(() => q('.tab-designer'), 'expert'); q('.tab-designer').click(); await until(() => q('.go-subjects'), 'designer tab'); expect(q('.who').textContent).toBe('E-0001');
    q('.app-header .logout').click(); await until(() => q('.login-form'), 'login');
    await login('admin.one'); await until(() => q('.go-accounts'), 'admin home'); expect(q('.go-subjects')).toBeNull(); expect(q('.go-links')).not.toBeNull(); expect(q('.expert-tabs')).toBeNull();
  });
  it('the designer screens run on the server store and say which version is in use and who it reaches', async () => {
    const { server } = open(); await login('exp.one'); await until(() => q('.tab-designer'), 'tabs'); q('.tab-designer').click(); await until(() => q('.go-designer'), 'home'); q('.go-designer').click();
    await until(() => q('.banner-designer'), 'designer screen');
    await until(() => q('.settings-scope'), 'scope line'); expect(q('.settings-scope').textContent).toMatch(/사용 중인 버전이 없어요|사용 중인 버전/);
    expect(server.state.calls.some((c) => c.url === '/settings/versions')).toBe(true);
  });
  it('a stale mode in an open tab: after the server refuses a mode the account is read again and the tabs follow what the account holds now', async () => {
    const { server } = open(); await login('exp.one'); await until(() => q('.tab-designer'), 'tabs'); q('.tab-designer').click(); await until(() => q('.go-designer'), 'designer tab');
    server.state.users['E-0001'] = { ...server.state.users['E-0001'], modes: ['counselor'] }; server.state.refuseMode = 'designer'; // changed behind the page
    q('.go-designer').click(); // the next request in the designer mode is refused (403)
    await until(() => !q('.tab-designer') && q('.counselor-empty'), 'tabs follow the account');
    expect(qa('.expert-tabs .frame-tab').map((b) => b.textContent)).toEqual(['상담자']);
  });
});

describe('management screens', () => {
  it('admin: lists accounts with type and loginId, creates an expert (code shown once with a copy button), disables and enables', async () => {
    const { server, copied } = open(); await login('admin.one'); await until(() => q('.go-accounts'), 'home'); q('.go-accounts').click();
    await until(() => q('table.users'), 'users');
    expect(q('tr[data-code="C-0001"]').textContent).toContain('kid.one'); expect(q('tr[data-code="C-0001"]').textContent).toContain('내담자'); expect(q('tr[data-code="E-0001"]').textContent).toContain('전문가');
    expect(q('.create-designer')).toBeNull(); expect(q('.create-counselor')).toBeNull(); // no per-role buttons any more
    q('.create-expert').click(); await until(() => q('.once-code'), 'code box');
    expect(q('.once-code .code-value').textContent).toBe('ONE-TIME-EXPERT-CODE'); expect(q('.once-code .warn').textContent).toMatch(/한 번만/);
    q('.copy-code').click(); await until(() => q('.copied').textContent, 'copied'); expect(copied).toEqual(['ONE-TIME-EXPERT-CODE']);
    q('tr[data-code="C-0001"] .disable').click(); await until(() => q('.confirm-yes'), 'confirm disable');
    expect(q('.confirm-text').textContent).toContain('C-0001'); expect(q('.confirm-text').textContent).toContain('보호자'); expect(server.state.calls.some((c) => c.url === '/users/C-0001/disable')).toBe(false); // nothing happens before 예
    q('.confirm-no').click(); expect(q('.confirm-yes')).toBeNull(); expect(server.state.calls.some((c) => c.url === '/users/C-0001/disable')).toBe(false);
    q('tr[data-code="C-0001"] .disable').click(); await until(() => q('.confirm-yes'), 'confirm disable again'); q('.confirm-yes').click(); await until(() => q('tr[data-code="C-0001"] .enable'), 'disabled');
    q('tr[data-code="C-0001"] .enable').click(); await until(() => q('tr[data-code="C-0001"] .disable'), 'enabled');
    expect(server.state.calls.some((c) => c.url === '/users/C-0001/enable')).toBe(true);
    expect(q('tr[data-code="A-0001"] .disable')).toBeNull(); // the admin account has no buttons here
  });
  it('admin: reissues a reset code only after a confirm dialog; the code box stays until it is closed and several codes can be open at once', async () => {
    const { server, copied } = open(); await login('admin.one'); await until(() => q('.go-accounts'), 'home'); q('.go-accounts').click(); await until(() => q('table.users'), 'users');
    q('tr[data-code="C-0001"] .reset-code').click(); await until(() => q('.confirm-yes'), 'confirm reissue');
    expect(q('.confirm-text').textContent).toMatch(/비밀번호 재설정 코드/); expect(q('.confirm-text').textContent).toMatch(/로그인은 모두 풀려요/);
    expect(server.state.calls.some((c) => c.url === '/users/C-0001/reset-code')).toBe(false);
    q('.confirm-no').click(); expect(server.state.calls.some((c) => c.url === '/users/C-0001/reset-code')).toBe(false);
    q('tr[data-code="C-0001"] .reset-code').click(); await until(() => q('.confirm-yes'), 'confirm again'); q('.confirm-yes').click();
    await until(() => q('.once-code'), 'code box'); expect(q('.once-code .code-value').textContent).toBe('ONE-TIME-RESET-ISSUED'); expect(q('.once-code h3').textContent).toContain('재설정');
    q('.create-expert').click(); await until(() => qa('.once-code').length === 2, 'second box'); // the first one was NOT replaced
    expect(qa('.once-code .code-value').map((x) => x.textContent).sort()).toEqual(['ONE-TIME-EXPERT-CODE', 'ONE-TIME-RESET-ISSUED']);
    q('tr[data-code="C-0001"] .disable').click(); await until(() => q('.confirm-yes'), 'disable confirm'); q('.confirm-no').click();
    expect(qa('.once-code')).toHaveLength(2); // other actions do not clear the boxes
    qa('.dismiss-code')[0].click(); expect(qa('.once-code')).toHaveLength(1);
    q('.copy-code').click(); await until(() => q('.copied').textContent, 'copied'); expect(copied).toHaveLength(1);
    q('.back').click(); await until(() => q('.go-accounts'), 'home again'); expect(text()).not.toMatch(/ONE-TIME-(RESET|EXPERT)/); // leaving the screen drops the codes
  });
  it('admin 내담자 관리: no create form (only an expert issues clients), the responsible expert is changed after a confirm, extra experts are linked and unlinked', async () => {
    const { server } = open({ });
    server.state.subjects = [{ code: 'C-0001', status: 'active', resultDisclosure: false, ownerDesignerCode: 'E-0001', settingsSource: { ownerType: 'DESIGNER', version: 1 } }];
    await login('admin.one'); await until(() => q('.go-links'), 'home'); q('.go-links').click();
    await until(() => q('tr[data-code="C-0001"]'), 'clients screen');
    expect(q('.create-subject-form')).toBeNull(); expect(q('.create-subject')).toBeNull(); expect(text()).toContain('내담자 관리');
    expect(q('tr[data-code="C-0001"] .owner-select').textContent).toContain('E-0001'); expect(q('tr[data-code="C-0001"] .owner-select').textContent).toContain('담당 없음');
    expect(q('table.subjects').textContent).not.toMatch(/kid\.one|loginId/);
    const row = () => q('tr[data-code="C-0001"] .owner-select');
    row().value = 'none'; row().dispatchEvent(new Event('change', { bubbles: true })); await until(() => q('.confirm-yes'), 'confirm expert');
    expect(q('.confirm-text').textContent).toMatch(/코드 발급 권한/); expect(server.state.calls.some((c) => c.url === '/subjects/C-0001/designer')).toBe(false);
    q('.confirm-no').click(); await until(() => row().value === 'E-0001', 'select restored');
    row().value = 'none'; row().dispatchEvent(new Event('change', { bubbles: true })); await until(() => q('.confirm-yes'), 'confirm again'); q('.confirm-yes').click();
    await until(() => server.state.subjects[0].ownerDesignerCode === null, 'expert cleared');
    q('tr[data-code="C-0001"] .reset-code').click(); await until(() => q('.confirm-yes'), 'reissue confirm'); q('.confirm-yes').click();
    await until(() => q('.once-code'), 'code'); expect(server.state.calls.some((c) => c.url === '/clients/C-0001/reset-code' && c.mode === 'admin')).toBe(true);
    q('tr[data-code="C-0001"] .manage-links').click(); await until(() => q('.link-add'), 'links screen'); expect(q('.linked-empty')).not.toBeNull();
    expect(q('#link-code-input').placeholder).toBe('E-0001');
    q('#link-code-input').value = 'E-0002'; q('.link-counselor').click(); await until(() => q('.confirm-yes'), 'confirm link'); expect(q('.confirm-text').textContent).toContain('E-0002');
    q('.confirm-yes').click(); await until(() => q('.linked-row[data-counselor="E-0002"]'), 'linked');
    q('.unlink').click(); await until(() => q('.confirm-yes'), 'confirm unlink'); expect(q('.confirm-text').textContent).toContain('지워지지 않아요'); q('.confirm-no').click(); expect(q('.linked-row')).not.toBeNull();
    q('.unlink').click(); await until(() => q('.confirm-yes'), 'again'); q('.confirm-yes').click(); await until(() => q('.linked-empty') && q('.former'), 'unlinked');
  });
  it('expert, 계정 발급: one click makes a client code AND a caregiver code (both shown once), the own clients are listed with name and birth date, codes are reissued after a confirm in the issuer mode', async () => {
    const { server, copied } = open();
    server.state.clients = [{ code: 'C-0001', status: 'active', createdAt: 'x', caregiver: { code: 'CG-0001', status: 'invited' }, profile: { name: '가상 내담자 하나', birthDate: '2015-03-04' } },
      { code: 'C-0005', status: 'active', createdAt: 'x', caregiver: null, profile: null }];
    await login('exp.one'); await until(() => q('.tab-issuer'), 'tabs'); q('.tab-issuer').click(); await until(() => q('table.clients'), 'own clients');
    expect(q('tr[data-code="C-0001"] .profile-name').textContent).toBe('가상 내담자 하나'); expect(q('tr[data-code="C-0001"] .profile-birth').textContent).toBe('2015-03-04');
    expect(q('tr[data-code="C-0001"] .caregiver-code').textContent).toBe('CG-0001'); expect(q('table.clients').textContent).not.toMatch(/kid\.one|loginId/);
    q('.create-client').click(); await until(() => qa('.once-code').length === 2, 'two code boxes');
    expect(qa('.once-code .code-value').map((x) => x.textContent).sort()).toEqual(['ONE-TIME-CAREGIVER-CODE', 'ONE-TIME-CLIENT-CODE']);
    expect(qa('.once-code h3').map((x) => x.textContent).join(' ')).toMatch(/내담자 C-0004/); expect(qa('.once-code h3').map((x) => x.textContent).join(' ')).toMatch(/보호자 CG-0004/);
    expect(server.state.calls.find((c) => c.method === 'POST' && c.url === '/clients').mode).toBe('issuer');
    await until(() => q('tr[data-code="C-0004"]'), 'new row');
    // a reset needs a confirm that names the person (name + code) and goes to the client route
    q('tr[data-code="C-0001"] .reset-code').click(); await until(() => q('.confirm-yes'), 'confirm'); expect(q('.confirm-text').textContent).toContain('가상 내담자 하나'); expect(q('.confirm-text').textContent).toMatch(/이름과 생년월일을 확인/);
    expect(server.state.calls.some((c) => c.url === '/clients/C-0001/reset-code')).toBe(false); q('.confirm-yes').click();
    await until(() => server.state.calls.some((c) => c.url === '/clients/C-0001/reset-code' && c.mode === 'issuer'), 'client reset sent');
    q('tr[data-code="C-0001"] .reset-caregiver-code').click(); await until(() => q('.confirm-yes'), 'confirm caregiver'); q('.confirm-yes').click();
    await until(() => server.state.calls.some((c) => c.url === '/caregivers/CG-0001/reset-code' && c.mode === 'issuer'), 'caregiver reset sent');
    // deactivate takes the caregiver along; a client without a caregiver can get one
    q('tr[data-code="C-0001"] .disable').click(); await until(() => q('.confirm-yes'), 'disable confirm'); expect(q('.confirm-text').textContent).toMatch(/보호자도|보호자는|보호자/); q('.confirm-yes').click();
    await until(() => q('tr[data-code="C-0001"] .enable'), 'disabled'); expect(server.state.clients[0].caregiver.status).toBe('disabled');
    q('tr[data-code="C-0005"] .make-caregiver').click(); await until(() => q('tr[data-code="C-0005"] .caregiver-code').textContent === 'CG-0099', 'caregiver made');
    expect(qa('.once-code .code-value').map((x) => x.textContent)).toContain('ONE-TIME-NEW-CAREGIVER-CODE');
    q('.copy-code').click(); await until(() => q('.copied').textContent, 'copied'); expect(copied).toHaveLength(1);
  });
  it('expert, 설계자 tab: only a read-only list of own participants and the disclosure switch (no create, no codes, no links)', async () => {
    const { server } = open();
    server.state.subjects = [{ code: 'C-0001', status: 'active', resultDisclosure: false, ownerDesignerCode: 'E-0001', settingsSource: { ownerType: 'DESIGNER', version: 1 } }];
    await login('exp.one'); await until(() => q('.tab-designer'), 'tabs'); q('.tab-designer').click(); await until(() => q('.go-subjects'), 'home'); q('.go-subjects').click();
    await until(() => q('tr[data-code="C-0001"]'), 'subjects');
    expect(q('.create-subject')).toBeNull(); expect(q('.create-subject-form')).toBeNull(); expect(q('.reset-code')).toBeNull(); expect(q('.manage-links')).toBeNull(); expect(q('.owner-select')).toBeNull();
    expect(text()).toContain('「계정 발급」');
    expect(q('table.subjects').textContent).not.toMatch(/kid\.one|loginId/);
    q('tr[data-code="C-0001"] .disclosure').click(); await until(() => server.state.subjects[0].resultDisclosure === true, 'disclosure');
    expect(server.state.calls.some((c) => /reset-code|counselors|\/designer$/.test(c.url) || (c.method === 'POST' && c.url === '/subjects'))).toBe(false);
  });
});

describe('password reset screen and the show / hide button', () => {
  it('the login screen links to the reset screen; checks length and confirmation before the server; shows the server message; success returns to login', async () => {
    const { server } = open(); await until(() => q('.to-reset'), 'link'); q('.to-reset').click();
    await until(() => q('.reset-form'), 'reset form');
    expect(q('label[for="reset-code"]')).not.toBeNull(); expect(q('#reset-login-id')).toBeNull(); // the code belongs to one account: no id is asked
    type('#reset-code', 'BAD'); type('#reset-password', 'short'); type('#reset-password2', 'short'); submit('.reset-form');
    expect(q('.error').textContent).toMatch(/8자 이상/);
    type('#reset-password', 'long-enough-1'); type('#reset-password2', 'different-1'); submit('.reset-form');
    expect(q('.error').textContent).toMatch(/서로 달라요/);
    expect(server.state.calls.some((c) => c.url === '/auth/reset')).toBe(false);
    type('#reset-password2', 'long-enough-1'); submit('.reset-form');
    await until(() => q('.error').textContent.includes('코드가 맞지 않거나'), 'server message');
    type('#reset-code', ' GOOD-RESET '); submit('.reset-form');
    await until(() => q('.login-form'), 'back to login'); expect(text()).toContain('비밀번호를 바꿨어요');
    expect(server.state.calls.filter((c) => c.url === '/auth/reset').at(-1).body).toEqual({ code: 'GOOD-RESET', password: 'long-enough-1' }); // trimmed, nothing else sent
  });
  it('every password field has a 보기 / 숨기기 button that does not submit the form (login, activation, reset)', async () => {
    const { server } = open();
    await until(() => q('#login-password'), 'login');
    const check = (ids) => { for (const id of ids) {
      const input = q(`#${id}`); const btn = input.parentElement.querySelector('.pw-toggle');
      expect(btn, id).not.toBeNull(); expect(btn.getAttribute('type')).toBe('button'); expect(input.type).toBe('password'); expect(btn.getAttribute('aria-pressed')).toBe('false');
      btn.click(); expect(input.type, id).toBe('text'); expect(btn.getAttribute('aria-pressed')).toBe('true'); expect(btn.textContent).toBe('숨기기');
      btn.click(); expect(input.type, id).toBe('password'); expect(btn.textContent).toBe('보기');
    } };
    { // the login box has an eye icon INSIDE the box: gray = hidden, black = shown; it does not submit, and Tab skips it
      const input = q('#login-password'); const eye = q('.pw-eye');
      expect(eye.getAttribute('type')).toBe('button'); expect(eye.getAttribute('tabindex')).toBe('-1'); expect(eye.getAttribute('aria-label')).toBe('비밀번호 보기'); expect(eye.getAttribute('aria-pressed')).toBe('false'); expect(input.type).toBe('password');
      eye.click(); expect(input.type).toBe('text'); expect(eye.getAttribute('aria-pressed')).toBe('true'); expect(eye.getAttribute('aria-label')).toBe('비밀번호 숨기기');
      eye.click(); expect(input.type).toBe('password'); expect(eye.getAttribute('aria-pressed')).toBe('false'); expect(eye.getAttribute('aria-label')).toBe('비밀번호 보기');
    }
    q('.to-activate').click(); await until(() => q('.activate-form'), 'activate'); check(['act-password', 'act-password2']);
    q('.back').click(); await until(() => q('.to-reset'), 'login again'); q('.to-reset').click(); await until(() => q('.reset-form'), 'reset'); check(['reset-password', 'reset-password2']);
    expect(server.state.calls.some((c) => c.url === '/auth/login' || c.url === '/auth/activate' || c.url === '/auth/reset')).toBe(false); // toggling never submitted anything
  });
});

describe('the developer launcher still reaches the same screens (DEV build only)', () => {
  it('7777 in the id field opens the launcher; 상담가 화면 and 설계자 모드 work without logging in', async () => {
    open({ devEntry: true });
    await until(() => q('.login-form'), 'login'); type('#login-id', '7777'); submit('.login-form');
    await until(() => q('.dev-launcher'), 'launcher');
    q('.dev-counselor').click(); await until(() => q('.toggle-modes'), 'counselor screen');
    q('.go-start').click();
    await until(() => q('.login-form') || q('.dev-launcher'), 'back');
    if (!q('.dev-launcher')) { type('#login-id', '7777'); submit('.login-form'); await until(() => q('.dev-launcher'), 'launcher again'); }
    q('.dev-designer').click(); await until(() => q('.banner-designer'), 'designer screen');
  });
});

describe('participant UI text round: login keyboard, sync notice, account code', () => {
  it('login: Tab goes ID -> password -> 로그인 (the eye icon is skipped but clickable); Enter in either box or on the button logs in once', async () => {
    const { server } = open(); await until(() => q('.login-form'), 'login');
    const tabbable = qa('.login-form input, .login-form button').filter((el) => el.tabIndex >= 0).map((el) => el.id || el.className);
    expect(tabbable).toEqual(['login-id', 'login-password', 'login-submit']);
    expect(q('.pw-eye').tabIndex).toBe(-1); expect(q('.pw-eye').disabled).toBe(false);
    const logins = () => server.state.calls.filter((c) => c.url === '/auth/login').length;
    const enter = (sel) => q(sel).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    type('#login-id', 'kid.one'); type('#login-password', 'correct-horse-1');
    enter('#login-id'); await until(() => logins() === 1, 'login by Enter in the ID box');
    await until(() => q('input[name="preferred"]'), 'today');
    q('.logout').click(); await until(() => q('.login-form'), 'login again');
    type('#login-id', 'kid.one'); type('#login-password', 'correct-horse-1');
    enter('#login-password'); await until(() => logins() === 2, 'login by Enter in the password box');
    await until(() => q('input[name="preferred"]'), 'today again');
    q('.logout').click(); await until(() => q('.login-form'), 'login a third time');
    type('#login-id', 'kid.one'); type('#login-password', 'correct-horse-1');
    q('.login-submit').click(); await until(() => logins() === 3, 'login by the button (Enter on a focused button clicks it)');
  });

  it('login: the gap above 로그인 and the labels (ID / 비밀번호), the hint under the ID box, no backup text', async () => {
    open(); await until(() => q('.login-form'), 'login');
    expect([...q('.login-form').children].map((c) => c.className.split(' ')[0])).toEqual(['field', 'field', 'login-submit', 'error']);
    expect(q('.login-id-hint').parentElement.querySelector('#login-id')).not.toBeNull(); // the small line sits under the ID box, inside its field
    expect(text()).not.toContain('백업');
  });

  it('participant: a problem shows the sync notice (no account code), and it is gone as soon as the problem is gone; staff keep the account code', async () => {
    const { session } = open(); await login('kid.one'); await until(() => q('input[name="preferred"]'), 'today');
    const states = { offline: { pending: 2, conflict: 0, invalid: 0, paused: false, offline: true, message: '서버에 연결할 수 없어요.', settings: null },
      paused: { pending: 1, conflict: 0, invalid: 0, paused: true, offline: false, message: '로그인이 필요해요.', settings: null },
      failed: { pending: 3, conflict: 0, invalid: 0, paused: false, offline: false, message: '서버가 바빠요. 잠시 뒤 다시 보내요.', settings: null },
      conflict: { pending: 0, conflict: 1, invalid: 0, paused: false, offline: false, message: '', settings: null },
      invalid: { pending: 0, conflict: 0, invalid: 2, paused: false, offline: false, message: '', settings: null },
      settings: { pending: 0, conflict: 0, invalid: 0, paused: false, offline: false, message: '', settings: 'builtin' } };
    const normal = { pending: 0, conflict: 0, invalid: 0, paused: false, offline: false, message: '', settings: null };
    const sending = { ...normal, pending: 1 }; // a record is on its way, nothing has failed: no notice
    const original = session.syncStatus;
    const redraw = async () => { // alternate between 홈 and 오늘의 활동 so a new screen is drawn each time
      if (q('.today-summary')) { q('.tab-today').click(); await until(() => q('input[name="preferred"]'), 'today'); } else { q('.go-home').click(); await until(() => q('.today-summary'), 'home'); }
    };
    const expected = { offline: '서버에 연결되지 않아', paused: '로그인이 필요해요', failed: '보낼 기록 3개', conflict: '보내지 못한 기록 1개', invalid: '받지 않은 기록 2개', settings: '기본 설정을 쓰고 있어요' };
    for (const [name, status] of Object.entries(states)) {
      session.syncStatus = () => status;
      await redraw(); // any screen draws the slot again
      await until(() => !q('.sync-slot').hidden && q('.sync-slot').textContent.includes(expected[name]), `notice ${name}`);
      expect(q('.sync-slot').hidden, name).toBe(false); expect(q('.sync-slot').textContent, name).toContain(expected[name]); expect(q('.who'), name).toBeNull(); expect(text(), name).not.toMatch(/(?:CG|[ACE])-\d{4}/);
    }
    for (const status of [normal, sending]) {
      session.syncStatus = () => status;
      await redraw(); await until(() => q('.sync-slot').hidden, 'notice gone');
      expect(q('.sync-slot').hidden).toBe(true); expect(q('.sync-slot').childElementCount).toBe(0); expect(text()).not.toContain('모든 기록이 서버에 보내졌어요');
    }
    session.syncStatus = original;
  });

  it('staff screens keep the account code (admin, expert designer tab); the counselor tab list does not show it', async () => {
    open(); await login('admin.one'); await until(() => q('.go-accounts'), 'admin home');
    expect(q('.who').textContent).toBe('A-0001'); expect(q('.sync-slot').hidden).toBe(false);
    q('.logout').click(); await until(() => q('.login-form'), 'login');
    await login('exp.one'); await until(() => text().includes('Results'), 'counselor tab'); expect(q('.who')).toBeNull(); expect(text()).not.toContain('E-0001'); // the counselor list no longer shows the account code
    q('.tab-designer').click(); await until(() => q('.go-subjects'), 'designer tab'); expect(q('.who').textContent).toBe('E-0001');
  });
});
