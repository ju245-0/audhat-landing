// Accounts restructure: an expert (issuer mode) issues a client code (+ its caregiver code), looks after ITS OWN clients only, and can never touch another expert's client.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { PW } from './helpers.js';

const MODE = 'x-audhat-mode';
let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });
const as = (who, mode) => (method, url, body) => w[who].c.call(method, url, body, { headers: { [MODE]: mode } });
const auditRows = (where = '1=1', ...p) => w.s.db.prepare(`SELECT actor, action, target, role FROM audit_log WHERE ${where} ORDER BY id`).all(...p);

describe('issuing a client', () => {
  it('returns the client activation code AND the caregiver activation code; the issuing expert becomes owner and counselor-link; everything is audited with the mode', async () => {
    const r = await as('D2', 'issuer')('POST', '/clients', {});
    expect(r.status).toBe(201);
    expect(r.body.client.code).toMatch(/^C-\d{4}$/); expect(r.body.caregiver.code).toMatch(/^CG-\d{4}$/);
    expect(r.body.client.activationCode).toBeTruthy(); expect(r.body.caregiver.activationCode).toBeTruthy();
    expect(r.body.client.activationCode).not.toBe(r.body.caregiver.activationCode);
    const client = (await w.s.svc.userByCode(r.body.client.code));
    expect(client.ownerDesignerId).toBe((await w.s.svc.userByCode(w.D2.code)).id); expect(client.createdBy).toBe(client.ownerDesignerId);
    expect(w.s.db.prepare('SELECT COUNT(*) AS n FROM counselor_subjects WHERE counselorId = ? AND subjectId = ? AND unlinkedAt IS NULL').get(client.ownerDesignerId, client.id).n).toBe(1);
    const cg = (await w.s.svc.userByCode(r.body.caregiver.code));
    expect(w.s.db.prepare('SELECT clientId FROM client_caregivers WHERE caregiverId = ?').get(cg.id).clientId).toBe(client.id);
    const acts = auditRows('target LIKE ? OR target LIKE ?', `%${r.body.client.code}%`, `%${r.body.caregiver.code}%`);
    expect(acts.map((a) => a.action)).toEqual(['client.issue', 'link.add', 'caregiver.issue']);
    expect(acts.every((a) => a.actor === w.D2.code && a.role === 'issuer')).toBe(true);
    // nobody else can issue: admin, the other expert modes, clients, caregivers
    for (const [who, mode] of [['A'], ['D2', 'designer'], ['D2', 'counselor'], ['S1'], ['CG1']]) expect((await w[who].c.call('POST', '/clients', {}, mode ? { headers: { [MODE]: mode } } : {})).status, `${who}/${mode}`).toBe(403);
  });
  it('the caregiver is 1:1 with the client: the database refuses a second caregiver for a client and a second client for a caregiver', async () => {
    const ids = async (code) => (await w.s.svc.userByCode(code)).id;
    const insert = async (client, caregiver) => w.s.db.prepare('INSERT INTO client_caregivers(clientId, caregiverId, linkedAt) VALUES (?,?,?)').run(await ids(client), await ids(caregiver), 'x');
    await expect(insert(w.S1.code, w.S2.caregiver.code)).rejects.toThrow(/UNIQUE/); // a second caregiver for S1
    await expect(insert(w.S2.code, w.CG1.code)).rejects.toThrow(/UNIQUE/); // CG1 for a second client
    const indexes = w.s.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'client_caregivers'").all().map((r) => r.name);
    expect(indexes).toEqual(expect.arrayContaining(['one_client_per_caregiver', 'one_caregiver_per_client'])); // dropping the second one is all it takes to allow 1:N later
  });
  it('a client made before caregivers existed gets a caregiver code on request, once', async () => {
    const lone = await as('D2', 'issuer')('POST', '/clients', {});
    const id = (await w.s.svc.userByCode(lone.body.client.code)).id;
    w.s.db.prepare('DELETE FROM client_caregivers WHERE clientId = ?').run(id); // (simulates an older account)
    expect((await as('D1', 'issuer')('POST', `/clients/${lone.body.client.code}/caregiver`, {})).status).toBe(403); // not D1's client
    const made = await as('D2', 'issuer')('POST', `/clients/${lone.body.client.code}/caregiver`, {});
    expect(made.status).toBe(201); expect(made.body.caregiver.code).toMatch(/^CG-/);
    expect((await as('D2', 'issuer')('POST', `/clients/${lone.body.client.code}/caregiver`, {})).status).toBe(409);
  });
});

describe('an expert sees and manages only its own clients (plus the ones the admin linked)', () => {
  it('GET /clients lists own clients with caregiver code and status; name and birth date appear because the same expert is that client\'s counselor', async () => {
    const mine = (await as('D1', 'issuer')('GET', '/clients')).body.clients;
    const s1 = mine.find((c) => c.code === w.S1.code);
    expect(s1).toMatchObject({ code: w.S1.code, status: 'active', caregiver: { code: w.CG1.code, status: 'active' }, profile: { name: '가상내담자', birthDate: '2000-01-01' } });
    const theirs = (await as('D2', 'issuer')('GET', '/clients')).body.clients.map((c) => c.code);
    expect(theirs).not.toContain(w.S1.code); expect(theirs).toContain(w.S2.code);
    const other = (await as('D2', 'issuer')('GET', '/clients')).body.clients;
    expect(JSON.stringify(other)).not.toContain('loginId'); // never a login id
  });
  it('EVERY route that takes a client / caregiver code refuses another expert, in every mode that route allows (S1 and CG1 belong to D1)', async () => {
    const bodies = { 'POST /subjects/:code/notes': { text: 'x' }, 'POST /subjects/:code/consultations': { consultDate: '2026-12-03' }, 'POST /subjects/:code/plan/versions': { document: { schemaVersion: 1, activities: [], rule: 'none' } }, 'PUT /subjects/:code/disclosure': { resultDisclosure: true },
      'POST /subjects/:code/counselors': { counselorCode: w.D2.code }, 'DELETE /subjects/:code/counselors': { counselorCode: w.D2.code }, 'PUT /subjects/:code/designer': { designerCode: w.D2.code }, 'PUT /subjects/:code/profile': { name: 'x', birthDate: '2000-01-01' }, 'POST /records': { record: {} } };
    const bad = []; let calls = 0;
    for (const r of w.s.routeTable.filter((x) => !x.public && x.url.includes(':code'))) {
      const target = r.url.startsWith('/caregivers') ? w.CG1.code : w.S1.code;
      const url = r.url.replace(':code', target).replace(':v', '1');
      for (const mode of r.roles.filter((m) => ['issuer', 'designer', 'counselor'].includes(m))) {
        const res = await w.D2.c.call(r.method, url, bodies[`${r.method} ${r.url}`] ?? (r.method === 'GET' || r.method === 'DELETE' ? undefined : {}), { headers: { [MODE]: mode } });
        calls += 1;
        if (res.status !== 403) bad.push(`${r.method} ${r.url} as D2/${mode}: ${res.status}`);
      }
    }
    expect(calls).toBeGreaterThan(25);
    expect(bad).toEqual([]);
  });
  it('another expert cannot read a client\'s profile, in any mode; designer mode cannot read any profile, not even of its own client', async () => {
    for (const mode of ['issuer', 'designer', 'counselor']) expect((await as('D2', mode)('GET', `/subjects/${w.S1.code}/profile`)).status, mode).toBe(403);
    expect((await as('D2', 'counselor')('GET', `/subjects/${w.S1.code}/consultations`)).status).toBe(403);
    // designer mode of the OWNER: the list has no profile, the profile route and consultations are closed
    const own = (await as('D1', 'designer')('GET', '/subjects')).body.subjects.find((s) => s.code === w.S1.code);
    expect(own).toBeTruthy(); expect('profile' in own).toBe(false);
    expect((await as('D1', 'designer')('GET', `/subjects/${w.S1.code}/profile`)).status).toBe(403);
    expect((await as('D1', 'designer')('GET', `/subjects/${w.S1.code}/consultations`)).status).toBe(403);
    // a client / caregiver never reads a profile (not even their own)
    for (const who of ['S1', 'CG1']) expect((await w[who].c.get(`/subjects/${w.S1.code}/profile`)).status, who).toBe(403);
    expect(JSON.stringify((await as('D2', 'issuer')('GET', '/clients')).body.clients.filter((c) => c.code === w.S1.code))).toBe('[]');
  });
  it('an admin-linked extra expert is a counselor of that client only: it reads and writes notes in counselor mode, but cannot issue, reset, deactivate or design for it', async () => {
    expect((await w.A.c.post(`/subjects/${w.S2.code}/counselors`, { counselorCode: w.C2.code })).status).toBe(201);
    expect((await as('C2', 'counselor')('GET', `/subjects/${w.S2.code}/raw-records`)).status).toBe(200);
    expect((await as('C2', 'counselor')('GET', `/subjects/${w.S2.code}/profile`)).status).toBe(200);
    expect((await as('C2', 'counselor')('POST', `/subjects/${w.S2.code}/notes`, { text: 'linked' })).status).toBe(201);
    expect((await as('C2', 'designer')('GET', `/subjects/${w.S2.code}/records`)).status).toBe(403);
    expect((await as('C2', 'issuer')('POST', `/clients/${w.S2.code}/reset-code`, {})).status).toBe(403);
    expect((await as('C2', 'issuer')('POST', `/clients/${w.S2.code}/disable`, {})).status).toBe(403);
    expect((await as('C2', 'issuer')('GET', '/clients')).body.clients).toEqual([]); // not its clients (only the admin-linked ones are readable, in counselor mode)
    expect((await w.A.c.del(`/subjects/${w.S2.code}/counselors`, { counselorCode: w.C2.code })).status).toBe(200);
  });
  it('the old formats are rejected: S-0001, D-0001 and codes with too few digits fail validation on every code parameter and body field', async () => {
    for (const bad of ['S-0001', 'D-0001', 'E-1', 'CG-12', 'c-0001', 'X-0001']) {
      expect((await w.A.c.get(`/subjects/${bad}/records`)).status, bad).toBe(422);
      expect((await w.A.c.post(`/users/${bad}/disable`)).status, bad).toBe(422);
      expect((await w.A.c.post('/links/counselor-subject', { counselorCode: bad, subjectCode: w.S1.code })).status, bad).toBe(422);
      expect((await as('D1', 'issuer')('POST', `/clients/${bad}/reset-code`, {})).status, bad).toBe(422);
    }
    expect((await w.A.c.get('/subjects/C-9999/records')).status).toBe(403); // well-formed but unknown: the same answer as "not yours"
    expect((await as('D2', 'designer')('GET', `/subjects/${w.S1.code}/records`)).status).toBe(403);
  });
});

describe('deactivation, reactivation and password reset by the issuing expert', () => {
  it('deactivating a client takes its caregiver along (sessions end at once); reactivating brings both back; another expert cannot do either', async () => {
    const mk = await w.s.account(w.A.c, null, 'cascade.kid', { subject: true, ownerDesignerCode: w.D1.code, caregiverLoginId: 'cascade.cg' });
    expect((await as('D2', 'issuer')('POST', `/clients/${mk.code}/disable`, {})).status).toBe(403);
    expect((await as('D1', 'issuer')('POST', `/clients/${mk.code}/disable`, {})).status).toBe(200);
    expect((await w.s.svc.userByCode(mk.code)).status).toBe('disabled'); expect((await w.s.svc.userByCode(mk.caregiver.code)).status).toBe('disabled');
    expect((await mk.c.get('/my/records')).status).toBe(401); expect((await mk.caregiver.c.get('/me')).status).toBe(401);
    expect((await w.s.client('10.7.7.1').post('/auth/login', { loginId: 'cascade.kid', password: PW })).status).toBe(401);
    expect((await as('D2', 'issuer')('POST', `/clients/${mk.code}/enable`, {})).status).toBe(403);
    expect((await as('D1', 'issuer')('POST', `/clients/${mk.code}/enable`, {})).status).toBe(200);
    expect((await w.s.svc.userByCode(mk.code)).status).toBe('active'); expect((await w.s.svc.userByCode(mk.caregiver.code)).status).toBe('active');
    expect((await w.s.client('10.7.7.2').post('/auth/login', { loginId: 'cascade.cg', password: PW })).status).toBe(200);
    expect(auditRows('action IN (?, ?)', 'account.disable', 'account.enable').filter((a) => a.actor === w.D1.code).every((a) => a.role === 'issuer')).toBe(true);
  });
  it('an expert resets the password of its OWN client and caregiver (audited with the acting mode); not of another expert\'s, not of an expert, not of an admin', async () => {
    const own = await as('D1', 'issuer')('POST', `/clients/${w.S1.code}/reset-code`, {});
    expect(own.status).toBe(200); expect(own.body.purpose).toBe('reset'); expect(own.body.resetCode).toBeTruthy();
    const cg = await as('D1', 'issuer')('POST', `/caregivers/${w.CG1.code}/reset-code`, {});
    expect(cg.status).toBe(200); expect(cg.body.purpose).toBe('reset');
    expect(auditRows('action = ? AND actor = ?', 'password.reset-code', w.D1.code).map((a) => [a.target, a.role])).toEqual(expect.arrayContaining([[w.S1.code, 'issuer'], [w.CG1.code, 'issuer']]));
    // the client sets the new password with the code, the old session is gone
    expect((await w.anon.c.post('/auth/reset', { code: own.body.resetCode, password: 'a-new-secret-pw-1' })).status).toBe(200);
    expect((await w.S1.c.get('/my/records')).status).toBe(401);
    for (const [url, who] of [[`/clients/${w.S2.code}/reset-code`, 'D1'], [`/caregivers/${w.S2.caregiver.code}/reset-code`, 'D1'], [`/clients/${w.D1.code}/reset-code`, 'D2'], [`/clients/${w.A.code}/reset-code`, 'D1'], [`/caregivers/${w.A.code}/reset-code`, 'D1']]) {
      expect((await as(who, 'issuer')('POST', url, {})).status, `${who} ${url}`).toBe(403);
    }
    expect((await w.s.client('10.7.7.3').post('/auth/login', { loginId: 'subject.one', password: 'a-new-secret-pw-1' })).status).toBe(200);
    w.S1.password = 'a-new-secret-pw-1';
  });
  it('a client that already signed up cannot sign up again with the same code; a forgotten password goes through the expert\'s reset code', async () => {
    const r = await as('D2', 'issuer')('POST', '/clients', {});
    const first = await w.anon.c.post('/auth/activate', { code: r.body.client.activationCode, loginId: 'once.only', password: PW, name: '가상', birthDate: '2001-02-03' });
    expect(first.status).toBe(200);
    const again = await w.anon.c.post('/auth/activate', { code: r.body.client.activationCode, loginId: 'twice.try', password: PW, name: '가상', birthDate: '2001-02-03' });
    expect(again.status).toBe(400);
    const reset = await as('D2', 'issuer')('POST', `/clients/${r.body.client.code}/reset-code`, {});
    expect(reset.body.purpose).toBe('reset');
  });
  it('a never-activated client / caregiver gets a NEW activation code on reissue (the old one stops working)', async () => {
    const r = await as('D2', 'issuer')('POST', '/clients', {});
    const again = await as('D2', 'issuer')('POST', `/caregivers/${r.body.caregiver.code}/reset-code`, {});
    expect(again.body.purpose).toBe('activation');
    expect((await w.anon.c.post('/auth/activate', { code: r.body.caregiver.activationCode, loginId: 'old.code.cg', password: PW })).status).toBe(400);
    expect((await w.anon.c.post('/auth/activate', { code: again.body.activationCode, loginId: 'new.code.cg', password: PW })).status).toBe(200);
  });
});

describe('responsible expert changes: the issuing authority moves with it', () => {
  it('after the admin hands a client to another expert, the old expert loses issuing, the new one gains it and is also linked as counselor (can read the name)', async () => {
    const r = await as('D1', 'issuer')('POST', '/clients', {});
    const code = r.body.client.code;
    expect((await as('D2', 'issuer')('POST', `/clients/${code}/reset-code`, {})).status).toBe(403);
    expect((await w.A.c.put(`/subjects/${code}/designer`, { designerCode: w.D2.code })).status).toBe(200);
    expect((await as('D1', 'issuer')('POST', `/clients/${code}/reset-code`, {})).status).toBe(403); // the old expert is out at once
    expect((await as('D2', 'issuer')('POST', `/clients/${code}/reset-code`, {})).status).toBe(200);
    expect((await as('D1', 'issuer')('GET', '/clients')).body.clients.map((c) => c.code)).not.toContain(code);
    expect((await as('D2', 'issuer')('GET', '/clients')).body.clients.map((c) => c.code)).toContain(code);
    expect(auditRows('action = ? AND target = ?', 'link.add', `${w.D2.code}>${code}`)).toEqual([{ actor: w.A.code, action: 'link.add', target: `${w.D2.code}>${code}`, role: 'admin' }]);
    // the caregiver follows its client
    expect((await as('D2', 'issuer')('POST', `/caregivers/${r.body.caregiver.code}/reset-code`, {})).status).toBe(200);
    expect((await as('D1', 'issuer')('POST', `/caregivers/${r.body.caregiver.code}/reset-code`, {})).status).toBe(403);
  });
});

describe('admin: experts, the last admin, stale modes', () => {
  it('the admin creates experts (E-), cannot create clients, and cannot reset or write like an expert', async () => {
    const e = await w.A.c.post('/experts', {});
    expect(e.status).toBe(201); expect(e.body.code).toMatch(/^E-\d{4}$/); expect(e.body.type).toBe('expert');
    expect((await w.A.c.post('/clients', {})).status).toBe(403);
    expect((await w.A.c.post(`/subjects/${w.S1.code}/notes`, { text: 'admin writes?' })).status).toBe(403);
    expect((await w.A.c.post('/settings/versions', { document: { schemaVersion: 1 } })).status).toBe(403);
    expect(auditRows('action = ? AND target = ?', 'account.create', e.body.code)).toEqual([{ actor: w.A.code, action: 'account.create', target: e.body.code, role: 'admin' }]);
    const list = (await w.A.c.get('/users')).body.users;
    expect(list.find((u) => u.code === e.body.code)).toMatchObject({ type: 'expert', modes: ['issuer', 'designer', 'counselor'] });
    expect(list.find((u) => u.code === w.S1.code)).toMatchObject({ type: 'client', caregiverCode: w.CG1.code, issuedByCode: w.D1.code });
    expect(list.find((u) => u.code === w.CG1.code)).toMatchObject({ type: 'caregiver', clientCode: w.S1.code });
  });
  it('the last admin cannot be deactivated (and nobody can deactivate themselves)', async () => {
    const svc = w.s.svc;
    expect((await w.A.c.post(`/users/${w.A.code}/disable`)).status).toBe(422); // self
    await svc.createAdmin({ loginId: 'second.admin', password: PW });
    const a2 = { ...svc.userByCode('A-0002'), mode: 'admin' };
    const a1 = { ...svc.userByCode(w.A.code), mode: 'admin' };
    expect(await svc.disableUser(a1, 'A-0002')).toMatchObject({ status: 'disabled' }); // two active admins: one can go
    await expect(svc.disableUser(a2, w.A.code)).rejects.toThrow(/마지막 남은 관리자/); // a stale actor: the other one is the last active admin
    expect((await svc.userByCode(w.A.code)).status).toBe('active');
  });
  it('a stale mode in an open tab: after the expert is deactivated every mode fails at once (401), and a mode header the account does not hold fails (403)', async () => {
    const spare = await w.s.account(w.A.c, ['designer'], 'stale.expert');
    const call = (mode) => spare.c.call('GET', '/subjects', undefined, { headers: { [MODE]: mode } });
    expect((await call('designer')).status).toBe(200);
    expect((await call('client')).status).toBe(403);
    await w.A.c.post(`/users/${spare.code}/disable`);
    for (const mode of ['issuer', 'designer', 'counselor']) expect((await call(mode)).status, mode).toBe(401);
  });
});
