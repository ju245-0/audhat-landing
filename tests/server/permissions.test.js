// Permission matrix: every role against every endpoint (allowed and forbidden), plus scope rules (cross-designer, cross-counselor, unlinked, multi-role).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { rec } from './helpers.js';

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });
const who = (...names) => names.map((n) => w[n]);
// an actor is a world name ('D1') or 'name:mode' ('M:counselor'): that request is sent in that mode (an expert works in ONE mode per request)
const call = (actor, method, url, body, mode) => actor.c.call(method, url, body, mode ? { headers: { 'x-audhat-mode': mode } } : {});
const expectStatus = async (names, method, url, body, status, label = '') => {
  for (const n of names) { const [nm, md] = n.split(':'); const r = await call(w[nm], method, typeof url === 'function' ? url(w) : url, typeof body === 'function' ? body(w) : body, md); expect(r.status, `${label} ${method} ${typeof url === 'function' ? url(w) : url} as ${n}`).toBe(status); }
};
const ALL = ['A', 'D1', 'D2', 'C1', 'C2', 'M', 'S1', 'S2', 'S3', 'anon'];
const except = (...names) => ALL.filter((n) => !names.includes(n));

describe('anonymous', () => {
  it('every protected endpoint answers 401', async () => {
    const routes = [['GET', '/me'], ['GET', '/users'], ['GET', '/subjects'], ['GET', '/settings/versions'], ['GET', '/settings/system/versions'], ['POST', '/records', { record: {} }], ['POST', '/clients', {}], ['POST', '/experts', {}]];
    for (const [m, u, b] of routes) expect((await call(w.anon, m, u, b)).status, u).toBe(401);
  });
});

describe('admin-only endpoints', () => {
  it('POST /experts, GET /users', async () => {
    await expectStatus(except('A', 'anon'), 'POST', '/experts', {}, 403);
    await expectStatus(['D1:issuer', 'D1:designer', 'D1:counselor'], 'POST', '/experts', {}, 403); // an expert cannot create experts in any mode
    await expectStatus(except('A', 'anon'), 'GET', '/users', undefined, 403);
    expect((await call(w.A, 'POST', '/experts', {})).status).toBe(201);
    const list = await call(w.A, 'GET', '/users');
    expect(list.status).toBe(200); expect(list.body.users.find((u) => u.code === w.D1.code).loginId).toBe('designer.one');
  });
  it('disable / reset-code / (no role granting any more)', async () => {
    const spare = await call(w.A, 'POST', '/experts', {});
    await expectStatus(except('A', 'anon'), 'POST', `/users/${spare.body.code}/disable`, {}, 403);
    await expectStatus(except('A', 'anon'), 'POST', `/users/${spare.body.code}/reset-code`, {}, 403);
    await expectStatus(['A'], 'POST', `/users/${spare.body.code}/roles`, { role: 'designer' }, 404); // the route is gone: the three expert modes are one fixed bundle
    expect((await call(w.A, 'POST', `/users/${spare.body.code}/reset-code`, {})).status).toBe(200);
    expect((await call(w.A, 'POST', `/users/${spare.body.code}/disable`, {})).status).toBe(200);
  });
  it('links (admin) and SYSTEM settings', async () => {
    const b = (x) => ({ counselorCode: x.C2.code, subjectCode: x.S1.code });
    await expectStatus(except('A', 'anon'), 'POST', '/links/counselor-subject', b, 403);
    await expectStatus(except('A', 'anon'), 'DELETE', '/links/counselor-subject', b, 403);
    expect((await call(w.A, 'POST', '/links/counselor-subject', b(w))).status).toBe(201);
    expect((await call(w.C2, 'GET', `/subjects/${w.S1.code}/records`)).status).toBe(200);
    expect((await call(w.A, 'DELETE', '/links/counselor-subject', b(w))).status).toBe(200);
    expect((await call(w.C2, 'GET', `/subjects/${w.S1.code}/records`)).status).toBe(403);
    await expectStatus(except('A', 'anon'), 'GET', '/settings/system/versions', undefined, 403);
    await expectStatus(except('A', 'anon'), 'POST', '/settings/system/versions', { document: { schemaVersion: 1 } }, 403);
    await expectStatus(except('A', 'anon'), 'POST', '/settings/system/versions/1/activate', {}, 403);
    expect((await call(w.A, 'GET', '/settings/system/versions')).status).toBe(200);
  });
});

describe('designer endpoints', () => {
  it('own settings versions: designers only (admin without the designer role is refused)', async () => {
    await expectStatus(except('D1', 'D2', 'M', 'anon'), 'GET', '/settings/versions', undefined, 403);
    await expectStatus(except('D1', 'D2', 'M', 'anon'), 'POST', '/settings/versions', { document: { schemaVersion: 1 } }, 403);
    await expectStatus(['D1', 'D2', 'M'], 'GET', '/settings/versions', undefined, 200);
    await expectStatus(['D1:counselor', 'D1:issuer', 'M:counselor'], 'GET', '/settings/versions', undefined, 403); // the same account in another mode has no designer rights
  });
  it('client issuance: issuer mode of an expert only (not the admin, not the other expert modes, not clients)', async () => {
    await expectStatus(['A', 'D1:designer', 'D1:counselor', 'C1:counselor', 'S1', 'S2', 'S3'], 'POST', '/clients', {}, 403);
    const owned = await call(w.D1, 'POST', '/clients', {}, 'issuer');
    expect(owned.status).toBe(201);
    expect((await w.s.svc.userByCode(owned.body.client.code)).ownerDesignerId).toBe((await w.s.svc.userByCode(w.D1.code)).id); // the issuing expert owns the client
    await expectStatus(['A'], 'POST', '/subjects', {}, 404); // the old ways in are gone
    await expectStatus(['A'], 'POST', '/users', { roles: ['subject'] }, 404);
  });
  it('counselor links: admin only (also for the owning expert); reset codes: the admin, and an expert only for its own clients (see accountsExpert tests)', async () => {
    for (const [url, method, body] of [[`/subjects/${w.S1.code}/counselors`, 'POST', { counselorCode: w.C1.code }], [`/subjects/${w.S1.code}/counselors`, 'GET', undefined]]) {
      await expectStatus(['A'], method, url, body, method === 'POST' ? 201 : 200, 'admin');
      await expectStatus(except('A', 'anon'), method, url, body, 403, 'everyone else incl. the owning expert');
      await expectStatus(['anon'], method, url, body, 401);
    }
    await expectStatus(['A'], 'POST', `/users/${w.S1.code}/reset-code`, {}, 200);
    await expectStatus(except('A', 'anon'), 'POST', `/users/${w.S1.code}/reset-code`, {}, 403);
    await expectStatus(['A'], 'DELETE', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code }, 200);
    await expectStatus(['A'], 'POST', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code }, 201); // restore
    await expectStatus(['D1', 'D2', 'M'], 'DELETE', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code }, 403);
    await expectStatus(['A'], 'POST', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.S2.code }, 422); // a client is not an expert
  });
  it('disclosure (who sees the results) stays with the owning designer and the admin; M owns S3 only', async () => {
    await expectStatus(['A', 'D1'], 'PUT', `/subjects/${w.S1.code}/disclosure`, { resultDisclosure: false }, 200);
    await expectStatus(except('A', 'D1', 'anon'), 'PUT', `/subjects/${w.S1.code}/disclosure`, { resultDisclosure: false }, 403);
    await expectStatus(['M'], 'PUT', `/subjects/${w.S2.code}/disclosure`, { resultDisclosure: true }, 403);
    await expectStatus(['M'], 'PUT', `/subjects/${w.S3.code}/disclosure`, { resultDisclosure: false }, 200);
    await expectStatus(['M:counselor', 'M:issuer', 'D1:counselor'], 'PUT', `/subjects/${w.S3.code}/disclosure`, { resultDisclosure: false }, 403);
  });
  it('the owner designer is changed by the admin only; settings follow the new owner', async () => {
    const url = `/subjects/${w.S1.code}/designer`;
    await expectStatus(except('A', 'anon'), 'PUT', url, { designerCode: w.D2.code }, 403);
    await expectStatus(['anon'], 'PUT', url, { designerCode: w.D2.code }, 401);
    expect((await call(w.A, 'PUT', url, { designerCode: w.S2.code })).status).toBe(422); // a client is not an expert
    expect((await call(w.A, 'PUT', url, { designerCode: w.D2.code })).status).toBe(200);
    expect((await w.s.svc.userByCode(w.S1.code)).ownerDesignerId).toBe((await w.s.svc.userByCode(w.D2.code)).id);
    expect((await call(w.D1, 'GET', `/subjects/${w.S1.code}/records`)).status).toBe(403); // the old owner is out at once
    expect((await call(w.A, 'PUT', url, { designerCode: null })).status).toBe(200);
    expect((await w.s.svc.userByCode(w.S1.code)).ownerDesignerId).toBeNull();
    expect((await call(w.A, 'PUT', url, { designerCode: w.D1.code })).status).toBe(200); // restore
    const last = w.s.db.prepare("SELECT actor, action, role FROM audit_log WHERE action = 'subject.designer.set' ORDER BY id DESC LIMIT 1").get();
    expect(last).toEqual({ actor: w.A.code, action: 'subject.designer.set', role: 'admin' });
  });
  it('a designer cannot reset or read through another designer (unknown and forbidden look the same)', async () => {
    const forbidden = await call(w.D2, 'GET', `/subjects/${w.S1.code}/records`);
    const unknown = await call(w.D2, 'GET', '/subjects/C-9999/records');
    expect(forbidden.status).toBe(403); expect(unknown.status).toBe(403); expect(forbidden.body).toEqual(unknown.body);
  });
});

describe('reading subjects', () => {
  it('GET /subjects lists exactly the subjects in each role scope', async () => {
    const codes = async (n) => (await call(w[n], 'GET', '/subjects')).body.subjects.map((x) => x.code).filter((c) => [w.S1.code, w.S2.code, w.S3.code].includes(c)).sort();
    expect(await codes('D1')).toEqual([w.S1.code]); expect(await codes('D2')).toEqual([w.S2.code]);
    expect(await codes('C1')).toEqual([w.S1.code]); expect(await codes('C2')).toEqual([]);
    expect(await codes('M')).toEqual([w.S3.code]); // designer mode: only the client it owns
    const asCounselor = (await call(w.M, 'GET', '/subjects', undefined, 'counselor')).body.subjects.map((x) => x.code).sort();
    expect(asCounselor).toEqual([w.S2.code, w.S3.code].sort()); // counselor mode: the linked ones (S2 by the admin, S3 from the issuing)
    expect(await codes('A')).toEqual([w.S1.code, w.S2.code, w.S3.code].sort());
    await expectStatus(['S1', 'S2', 'S3'], 'GET', '/subjects', undefined, 403);
  });
  it('GET /subjects/:code/records', async () => {
    await expectStatus(['A', 'D1', 'C1'], 'GET', `/subjects/${w.S1.code}/records`, undefined, 200);
    await expectStatus(['D2', 'C2', 'M', 'S1', 'S2', 'S3'], 'GET', `/subjects/${w.S1.code}/records`, undefined, 403); // incl. a subject reading ANOTHER subject (and S1 reading itself here: not a staff route)
    await expectStatus(['A', 'D2', 'M:counselor'], 'GET', `/subjects/${w.S2.code}/records`, undefined, 200); // M as linked counselor
    await expectStatus(['D1', 'C1', 'C2', 'M:designer'], 'GET', `/subjects/${w.S2.code}/records`, undefined, 403); // no union: M's counselor link does not open designer mode
    await expectStatus(['A', 'M:designer', 'M:counselor'], 'GET', `/subjects/${w.S3.code}/records`, undefined, 200);
    await expectStatus(['D1', 'D2', 'C1', 'C2'], 'GET', `/subjects/${w.S3.code}/records`, undefined, 403);
  });
  it('an unlinked counselor loses access at once; relinking restores it (history kept)', async () => {
    expect((await call(w.A, 'DELETE', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code })).status).toBe(200);
    expect((await call(w.C1, 'GET', `/subjects/${w.S1.code}/records`)).status).toBe(403);
    expect((await call(w.C1, 'POST', `/subjects/${w.S1.code}/notes`, { text: 'x' })).status).toBe(403);
    expect((await call(w.A, 'POST', `/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code })).status).toBe(201);
    expect((await call(w.C1, 'GET', `/subjects/${w.S1.code}/records`)).status).toBe(200);
    expect(w.s.db.prepare('SELECT COUNT(*) AS n FROM counselor_subjects WHERE unlinkedAt IS NOT NULL').get().n).toBeGreaterThan(0);
  });
});

describe('notes', () => {
  it('only a linked counselor adds notes; others are refused; reading is limited too', async () => {
    await expectStatus(['C1'], 'POST', `/subjects/${w.S1.code}/notes`, { text: 'first note' }, 201);
    await expectStatus(['A', 'D1', 'D2', 'C2', 'M', 'S1', 'S2'], 'POST', `/subjects/${w.S1.code}/notes`, { text: 'nope' }, 403);
    await expectStatus(['M:counselor'], 'POST', `/subjects/${w.S2.code}/notes`, { text: 'linked counselor mode works for S2' }, 201);
    await expectStatus(['M:counselor'], 'POST', `/subjects/${w.S3.code}/notes`, { text: 'the issuing expert is also the counselor of its own client' }, 201);
    await expectStatus(['M:designer', 'M:issuer'], 'POST', `/subjects/${w.S3.code}/notes`, { text: 'designer / issuer mode never writes notes' }, 403);
    await expectStatus(['A', 'C1', 'D1'], 'GET', `/subjects/${w.S1.code}/notes`, undefined, 200); // D1 = owning designer: exclusion entries only (B2b)
    await expectStatus(['D2', 'C2', 'M', 'M:counselor', 'S1'], 'GET', `/subjects/${w.S1.code}/notes`, undefined, 403);
  });
});

describe('subject endpoints', () => {
  it('POST /records: only accounts with the subject role upload regular records; staff cannot', async () => {
    await expectStatus(['S1'], 'POST', '/records', { record: rec('perm-1') }, 201);
    await expectStatus(['A', 'D1', 'C1', 'M', 'D1:issuer'], 'POST', '/records', { record: rec('perm-2') }, 403);
  });
  it('test / demo / check modes: logged-in designer or admin only', async () => {
    for (const mode of ['test', 'demo', 'check']) {
      await expectStatus(['D1', 'D2', 'M', 'A'], 'POST', '/records', { record: rec(`m-${mode}`, { mode }) }, 201, mode);
      await expectStatus(['S1', 'S2', 'C1', 'C2', 'D1:counselor', 'D1:issuer'], 'POST', '/records', { record: rec(`m2-${mode}`, { mode }) }, 403, mode);
      await expectStatus(['anon'], 'POST', '/records', { record: rec(`m3-${mode}`, { mode }) }, 401, mode);
    }
  });
  it('no 8888 / 9999 anywhere in the server permission model', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    for (const f of readdirSync('server', { recursive: true }).filter((x) => String(x).endsWith('.js'))) expect(readFileSync(`server/${f}`, 'utf8'), f).not.toMatch(/\b(8888|9999)\b/);
  });
  it('/my/results no longer exists', async () => {
    await expectStatus(['A', 'D1', 'C1', 'M'], 'GET', '/my/results', undefined, 404);
  });
});
