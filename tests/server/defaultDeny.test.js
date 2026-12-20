// DEFAULT DENY, judged by the MODE of the request. Every route is public on purpose or lists the modes allowed to use it. A request acts in ONE mode (header X-Audhat-Mode);
// the server checks on every request that the account type holds that mode and that the route allows it. There is no union of permissions. A wrong mode gets 403 (a guest 401)
// BEFORE the body is looked at. The matrix below is route x account type x mode.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { SETTINGS } from './helpers.js';
import { MODES_OF } from '../../server/services.js';

const MODE = 'x-audhat-mode';
const ANY = ['admin', 'issuer', 'designer', 'counselor', 'client', 'caregiver'];
/** The whole route x mode table of the server, written out. A new or changed route fails this test until the table (and docs/server-api.md) is updated on purpose. */
const EXPECTED = {
  'GET /healthz': 'public', 'POST /auth/login': 'public', 'POST /auth/activate': 'public', 'POST /auth/reset': 'public',
  'POST /auth/logout': ANY, 'GET /me': ANY,
  'POST /experts': ['admin'], 'GET /users': ['admin'], 'POST /users/:code/disable': ['admin'], 'POST /users/:code/reset-code': ['admin'], 'POST /users/:code/enable': ['admin'],
  'POST /clients': ['issuer'], 'GET /clients': ['issuer'], 'POST /clients/:code/reset-code': ['admin', 'issuer'], 'POST /caregivers/:code/reset-code': ['admin', 'issuer'],
  'POST /clients/:code/disable': ['admin', 'issuer'], 'POST /clients/:code/enable': ['admin', 'issuer'], 'POST /clients/:code/caregiver': ['admin', 'issuer'],
  'PUT /subjects/:code/disclosure': ['admin', 'designer'],
  'POST /links/counselor-subject': ['admin'], 'DELETE /links/counselor-subject': ['admin'],
  'GET /settings/system/versions': ['admin'], 'POST /settings/system/versions': ['admin'], 'GET /settings/system/versions/:v': ['admin'], 'POST /settings/system/versions/:v/activate': ['admin'],
  'GET /settings/versions': ['designer'], 'POST /settings/versions': ['designer'], 'GET /settings/versions/:v': ['designer'], 'POST /settings/versions/:v/activate': ['designer'],
  'GET /settings/resolved': ['admin', 'designer'],
  'PUT /subjects/:code/designer': ['admin'],
  'POST /subjects/:code/counselors': ['admin'], 'DELETE /subjects/:code/counselors': ['admin'], 'GET /subjects/:code/counselors': ['admin'],
  'GET /subjects': ['admin', 'designer', 'counselor'], 'GET /subjects/:code/records': ['admin', 'designer', 'counselor'], 'GET /subjects/:code/raw-records': ['admin', 'designer', 'counselor'],
  'GET /subjects/:code/settings': ['admin', 'designer', 'counselor'], 'GET /subjects/:code/notes': ['admin', 'designer', 'counselor'],
  'GET /subjects/:code/profile': ['admin', 'counselor'], 'PUT /subjects/:code/profile': ['admin'],
  'GET /subjects/:code/plan/versions': ['admin', 'designer'], 'POST /subjects/:code/plan/versions': ['designer'], 'GET /subjects/:code/plan/versions/:v': ['admin', 'designer'],
  'POST /subjects/:code/plan/versions/:v/activate': ['designer'], 'GET /subjects/:code/plan': ['admin', 'designer'], 'GET /my/plan': ['client'],
  'GET /subjects/:code/consultations': ['admin', 'counselor'], 'POST /subjects/:code/consultations': ['counselor'],
  'POST /subjects/:code/notes': ['counselor'], 'POST /notes/:id/correct': ['counselor'],
  'POST /records': ['client', 'admin', 'designer'], 'GET /my/records': ['client'], 'GET /my/settings': ['client'], 'GET /guardian/results': ['caregiver'],
};

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });

const routes = () => w.s.routeTable.filter((r) => r.method !== 'HEAD' && r.method !== 'OPTIONS');
const fill = (url) => url.replace(':code', w.S1.code).replace(':v', '1').replace(':id', '1');
/** Every (account, mode) a request can come from. An expert has three; the others have their one. */
const actors = () => [
  { who: 'admin', type: 'admin', mode: 'admin', c: w.A.c }, { who: 'expert', type: 'expert', mode: 'issuer', c: w.D2.c }, { who: 'expert', type: 'expert', mode: 'designer', c: w.D2.c },
  { who: 'expert', type: 'expert', mode: 'counselor', c: w.D2.c }, { who: 'client', type: 'client', mode: 'client', c: w.S2.c }, { who: 'caregiver', type: 'caregiver', mode: 'caregiver', c: w.CG1.c },
];
const send = (a, r, mode = a.mode) => a.c.call(r.method, fill(r.url), undefined, { headers: { [MODE]: mode } }); // no body on purpose: the mode check must come first (before validation)

describe('account types and their modes', () => {
  it('admin = admin, expert = the fixed bundle issuer + designer + counselor, client = client, caregiver = caregiver', () => {
    expect(MODES_OF).toEqual({ admin: ['admin'], expert: ['issuer', 'designer', 'counselor'], client: ['client'], caregiver: ['caregiver'] });
  });
});

describe('route table', () => {
  it('every route is public on purpose or lists its modes, and the list is exactly the expected table', () => {
    const got = Object.fromEntries(routes().map((r) => [`${r.method} ${r.url}`, r.public ? 'public' : r.roles]));
    expect(routes().filter((r) => !r.public && !r.roles)).toEqual([]);
    expect(got).toEqual(EXPECTED);
  });
  it('the public routes are only login, activate, reset and the health check', () => {
    expect(routes().filter((r) => r.public).map((r) => `${r.method} ${r.url}`).sort()).toEqual(['GET /healthz', 'POST /auth/activate', 'POST /auth/login', 'POST /auth/reset']);
  });
  it('the old routes are gone', () => {
    const got = new Set(routes().map((r) => `${r.method} ${r.url}`));
    for (const old of ['POST /users', 'POST /users/:code/roles', 'POST /subjects', 'POST /subjects/:code/reset-code']) expect(got.has(old), old).toBe(false);
  });
});

describe('route x account type x mode: a mode that is not on the list gets 403 (a guest 401), with no body at all', () => {
  it('every route, every account type in every mode it holds', async () => {
    const bad = [];
    for (const r of routes().filter((x) => !x.public)) {
      for (const a of actors()) {
        if (r.roles.includes(a.mode)) continue; // allowed: those calls change state and are covered by the feature tests
        const res = await send(a, r);
        if (res.status !== 403 || res.body?.error !== 'forbidden') bad.push(`${r.method} ${r.url} as ${a.type}/${a.mode}: ${res.status}`);
      }
      const guest = await w.anon.c.call(r.method, fill(r.url), undefined);
      if (guest.status !== 401) bad.push(`${r.method} ${r.url} as guest: ${guest.status}`);
    }
    expect(bad).toEqual([]);
  });
  it('NO UNION: the same expert account is refused in a mode the route does not list, even though it holds that mode on other routes', async () => {
    const bad = [];
    const expert = actors().filter((a) => a.type === 'expert');
    for (const r of routes().filter((x) => !x.public && x.roles.length !== ANY.length)) {
      const allowedForExpert = r.roles.filter((m) => MODES_OF.expert.includes(m));
      if (allowedForExpert.length === 0) { // an expert-only-wrong route (admin / client only): every expert mode is refused
        for (const a of expert) { const res = await send(a, r); if (res.status !== 403) bad.push(`${r.method} ${r.url} as expert/${a.mode}: ${res.status}`); }
      }
    }
    expect(bad).toEqual([]);
  });
  it('an account cannot claim a mode its type does not hold: admin as expert modes, expert as admin / client / caregiver, client as staff, caregiver as client', async () => {
    const r = { method: 'GET', url: '/subjects' };
    for (const [a, m] of [[actors()[0], 'counselor'], [actors()[0], 'designer'], [actors()[1], 'admin'], [actors()[1], 'client'], [actors()[1], 'caregiver'], [actors()[4], 'counselor'], [actors()[4], 'admin'], [actors()[5], 'client'], [actors()[5], 'counselor']]) {
      const res = await send(a, r, m);
      expect([a.type, m, res.status]).toEqual([a.type, m, 403]);
    }
    expect((await send(actors()[1], { method: 'GET', url: '/subjects' }, 'nonsense')).status).toBe(403);
  });
  it('an expert must say which mode it works in (400 mode_required); /me and logout need no mode; admin / client / caregiver need no header', async () => {
    const noHeader = w.s.client('10.8.8.1'); await noHeader.post('/auth/login', { loginId: 'designer.two', password: 'correct-horse-1' });
    const r = await noHeader.call('GET', '/subjects'); expect(r.status).toBe(400); expect(r.body.error).toBe('mode_required');
    expect((await noHeader.call('GET', '/me')).status).toBe(200);
    expect((await w.A.c.call('GET', '/users', undefined, { headers: { 'x-test': '1' } })).status).toBe(200);
    expect((await w.S2.c.call('GET', '/my/records')).status).toBe(200);
  });
  it('the mode is judged per request from the database: a disabled expert is refused at once, in every mode', async () => {
    const spare = await w.s.account(w.A.c, ['counselor'], 'will.be.disabled');
    expect((await spare.c.get('/subjects')).status).toBe(200);
    await w.A.c.post(`/users/${spare.code}/disable`);
    for (const m of ['issuer', 'designer', 'counselor']) expect((await spare.c.call('GET', '/subjects', undefined, { headers: { [MODE]: m } })).status, m).toBe(401);
  });
});

describe('the settings document (weights, connection map) does not leave through routes a client, a counselor-mode expert, a caregiver or a guest can reach', () => {
  it('GET /settings/resolved: 403 for client, caregiver and the other expert modes, 401 for a guest, nothing of the document in the body', async () => {
    const created = await w.A.c.post('/settings/system/versions', { document: SETTINGS(77), note: 'leak probe' });
    await w.A.c.post(`/settings/system/versions/${created.body.version}/activate`);
    const probes = [['S1', undefined, 403], ['S2', undefined, 403], ['CG1', undefined, 403], ['C1', 'counselor', 403], ['D1', 'issuer', 403], ['D1', 'counselor', 403], ['anon', undefined, 401]];
    for (const [who, mode, status] of probes) {
      const r = await w[who].c.call('GET', '/settings/resolved', undefined, mode ? { headers: { [MODE]: mode } } : {});
      expect(r.status, `${who}/${mode}`).toBe(status);
      expect(JSON.stringify(r.body), who).not.toMatch(/activityScoreWeights|calcValueMaps|activityElementLinks|\b77\b/);
    }
    for (const [who, mode] of [['A'], ['D1', 'designer'], ['D2', 'designer'], ['M', 'designer']]) expect((await w[who].c.call('GET', '/settings/resolved', undefined, mode ? { headers: { [MODE]: mode } } : {})).status, who).toBe(200);
  });
  it('a client still gets what the app needs to run: /my/settings (the one document of that client)', async () => {
    const r = await w.S1.c.get('/my/settings');
    expect(r.status).toBe(200);
    expect(r.body.document).toBeTruthy();
    expect((await w.S1.c.get('/my/records')).status).toBe(200);
  });
  it('the caregiver mode is listed on exactly ONE route: GET /guardian/results (computed final results of its linked client); no raw records, no settings, no write (see guardian.test.js)', () => {
    const listed = routes().filter((x) => !x.public && x.roles.length !== ANY.length && x.roles.includes('caregiver')).map((r) => `${r.method} ${r.url}`);
    expect(listed).toEqual(['GET /guardian/results']);
  });
});
