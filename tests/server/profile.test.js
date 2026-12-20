// Counselor redesign, stage 1: name + birth date. Own table, readable by the admin and the LINKED counselors only; never in logs / audit / exports / errors.
// All names here are obviously fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { PW } from './helpers.js';
import { rawCsv } from '../../src/counselor/csvExport.js';

let w;
const NAME = '가상참가자'; const BIRTH = '2000-01-01';
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });
const activateSubject = async (extra, loginId = 'prof.test') => {
  const issued = await w.D1.c.call('POST', '/clients', {}, { headers: { 'x-audhat-mode': 'issuer' } });
  const made = { body: { code: issued.body.client.code, activationCode: issued.body.client.activationCode, caregiver: issued.body.caregiver } };
  const c = w.s.client();
  const res = await c.post('/auth/activate', { code: made.body.activationCode, loginId, password: PW, ...extra });
  return { made, res };
};

describe('sign-up (activation) of a participant needs the name and the birth date', () => {
  it('refuses a missing name, a missing / invalid / future birth date and a name over 40 characters; the messages do not repeat the input', async () => {
    const bad = [{}, { name: NAME }, { birthDate: BIRTH }, { name: '', birthDate: BIRTH }, { name: NAME, birthDate: '2000-13-40' }, { name: NAME, birthDate: '01/01/2000' }, { name: NAME, birthDate: '2999-01-01' }, { name: 'ㄱ'.repeat(41), birthDate: BIRTH }];
    for (const [i, extra] of bad.entries()) {
      const { res } = await activateSubject(extra, `bad.profile.${i}`);
      expect(res.status, JSON.stringify(extra)).toBe(422);
      expect(JSON.stringify(res.body)).not.toContain(NAME);
    }
  });
  it('a valid sign-up stores the profile; a staff account does not need (and does not get) one', async () => {
    const { made, res } = await activateSubject({ name: `  ${NAME} `, birthDate: BIRTH }, 'good.profile');
    expect(res.status).toBe(200);
    expect((await w.A.c.get(`/subjects/${made.body.code}/profile`)).body).toEqual({ code: made.body.code, profile: { name: NAME, birthDate: BIRTH } });
    const staff = await w.A.c.post('/experts', {});
    expect((await w.s.client().post('/auth/activate', { code: staff.body.activationCode, loginId: 'staff.noprofile', password: PW })).status).toBe(200);
    expect(w.s.db.prepare('SELECT COUNT(*) AS n FROM subject_profiles WHERE subjectId = (SELECT id FROM users WHERE code = ?)').get(staff.body.code).n).toBe(0);
    // a caregiver (or an expert) gives no name or birth date: sending one is refused
    const issued = await w.D1.c.call('POST', '/clients', {}, { headers: { 'x-audhat-mode': 'issuer' } });
    const cg = await w.s.client().post('/auth/activate', { code: issued.body.caregiver.activationCode, loginId: 'cg.with.name', password: PW, name: NAME, birthDate: BIRTH });
    expect(cg.status).toBe(422); expect(cg.body.error).toBe('profile_only_clients');
    expect((await w.s.client().post('/auth/activate', { code: issued.body.caregiver.activationCode, loginId: 'cg.plain', password: PW })).status).toBe(200);
  });
});

describe('who can read it (default deny)', () => {
  it('the admin and the LINKED counselor can; an unlinked counselor, a designer (even the owner), a participant (even the person) and a guest cannot', async () => {
    await w.A.c.put(`/subjects/${w.S1.code}/profile`, { name: NAME, birthDate: BIRTH });
    const url = `/subjects/${w.S1.code}/profile`;
    expect((await w.A.c.get(url)).body.profile).toEqual({ name: NAME, birthDate: BIRTH });
    expect((await w.C1.c.get(url)).body.profile).toEqual({ name: NAME, birthDate: BIRTH });
    for (const who of ['C2', 'D1', 'D2', 'S1', 'S2']) expect((await w[who].c.get(url)).status, who).toBe(403); // D1 = the owner, in designer mode
    expect((await w.D1.c.call('GET', url, undefined, { headers: { 'x-audhat-mode': 'issuer' } })).status).toBe(403); // the route is for admin / counselor mode only (issuer mode gets names through GET /clients)
    expect((await w.D1.c.call('GET', url, undefined, { headers: { 'x-audhat-mode': 'counselor' } })).status).toBe(200); // D1 is also the counselor of its own client
    expect((await w.anon.c.get(url)).status).toBe(401);
    // a participant that sends a name to the profile route is refused too
    expect((await w.S1.c.put(url, { name: 'x', birthDate: BIRTH })).status).toBe(403);
    expect((await w.C1.c.put(url, { name: 'x', birthDate: BIRTH })).status).toBe(403);
  });
  it('the subject list carries the profile for the admin and the linked counselor only; an account without a profile shows null', async () => {
    const forC1 = (await w.C1.c.get('/subjects')).body.subjects.find((s) => s.code === w.S1.code);
    expect(forC1.profile).toEqual({ name: NAME, birthDate: BIRTH });
    const forD1 = (await w.D1.c.get('/subjects')).body.subjects.find((s) => s.code === w.S1.code);
    expect(forD1).toBeTruthy(); expect('profile' in forD1).toBe(false); expect(JSON.stringify(forD1)).not.toContain(NAME);
    const forA = (await w.A.c.get('/subjects')).body.subjects.find((s) => s.code === w.S2.code);
    expect(forA.profile).toBeTruthy(); // the world sign-ups carry a fictional name too
    const bare = w.s.db.prepare("SELECT id FROM users WHERE code = ?").get(w.S3.code);
    w.s.db.prepare('DELETE FROM subject_profiles WHERE subjectId = ?').run(bare.id); // (an "existing account" from before this feature)
    expect((await w.A.c.get('/subjects')).body.subjects.find((s) => s.code === w.S3.code).profile).toBeNull();
  });
  it('the participant and the designer never see it in /me or /my/*', async () => {
    for (const body of [(await w.S1.c.get('/me')).body, (await w.S1.c.get('/my/records')).body, (await w.S1.c.get('/my/settings')).body, (await w.D1.c.get('/me')).body]) expect(JSON.stringify(body)).not.toContain(NAME);
  });
});

describe('admin: correction through the admin screen route', () => {
  it('the admin corrects a name / birth date; a half-filled pair or a future date is refused; nobody else may', async () => {
    const url = `/subjects/${w.S1.code}/profile`;
    expect((await w.A.c.put(url, { name: NAME })).status).toBe(422);
    expect((await w.A.c.put(url, { name: NAME, birthDate: '2999-01-01' })).status).toBe(422);
    expect((await w.A.c.put(url, { name: NAME, birthDate: BIRTH })).status).toBe(200);
    expect((await w.D1.c.call('PUT', url, { name: 'x', birthDate: BIRTH }, { headers: { 'x-audhat-mode': 'issuer' } })).status).toBe(403);
  });
});

describe('the name and the birth date stay out of everything else', () => {
  it('not in the audit log, not in the stored records, not in the counselor CSV, not in notes, not in error messages', async () => {
    await w.C1.c.post(`/subjects/${w.S1.code}/notes`, { text: 'ordinary note' });
    const audit = JSON.stringify(w.s.db.prepare('SELECT * FROM audit_log').all());
    expect(audit).not.toContain(NAME); expect(audit).not.toContain(BIRTH);
    expect(audit).toContain('profile.set');
    const raw = (await w.C1.c.get(`/subjects/${w.S1.code}/raw-records`)).body;
    expect(JSON.stringify(raw)).not.toContain(NAME);
    expect(rawCsv(raw.records.map((x) => x.record))).not.toContain(NAME);
    expect(JSON.stringify((await w.C1.c.get(`/subjects/${w.S1.code}/notes`)).body)).not.toContain(NAME);
    expect(JSON.stringify(w.s.db.prepare('SELECT * FROM records').all())).not.toContain(NAME);
    expect(JSON.stringify(w.s.db.prepare('SELECT * FROM counselor_notes').all())).not.toContain(NAME);
  });
});
