// B2b server side: save vs activate, version author, link list / unlink, exclusion entries shared between counselors, designer / admin read-only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { SETTINGS, rec } from './helpers.js';

let w;
beforeAll(async () => {
  w = await buildWorld();
  for (const i of [1, 2]) await w.S1.c.post('/records', { record: rec(`x-${i}`) });
}, 60000);
afterAll(async () => { await w?.s.close(); });
const audit = () => w.s.db.prepare('SELECT actor, action, target FROM audit_log ORDER BY id').all();
const activeOf = async (c, base = '/settings/versions') => (await c.get(base)).body.versions.find((v) => v.active)?.version ?? null;

describe('settings: save never activates', () => {
  it('creating versions leaves the active pointer where it was; activation is a separate call', async () => {
    const v1 = await w.D1.c.post('/settings/versions', { document: SETTINGS(10), note: 'one' });
    expect(v1.status).toBe(201);
    expect(await activeOf(w.D1.c)).toBeNull(); // saved, not active
    expect((await w.D1.c.post(`/settings/versions/${v1.body.version}/activate`)).status).toBe(200);
    expect(await activeOf(w.D1.c)).toBe(1);
    const v2 = await w.D1.c.post('/settings/versions', { document: SETTINGS(20), note: 'two' });
    expect(v2.body.version).toBe(2);
    expect(await activeOf(w.D1.c)).toBe(1); // still 1
    const list = (await w.D1.c.get('/settings/versions')).body.versions;
    expect(list.map((v) => [v.version, v.active, v.authorCode])).toEqual([[1, true, w.D1.code], [2, false, w.D1.code]]);
    expect(audit().filter((a) => a.action === 'settings.activate')).toEqual([{ actor: w.D1.code, action: 'settings.activate', target: `${w.D1.code}#1` }]);
  });
  it('a designer activates only their own versions; admin only SYSTEM; nobody else', async () => {
    expect((await w.D2.c.post('/settings/versions/2/activate')).status).toBe(404); // D2 has no version 2 of their own
    expect((await w.C1.c.post('/settings/versions/1/activate')).status).toBe(403);
    expect((await w.S1.c.post('/settings/versions/1/activate')).status).toBe(403);
    expect((await w.A.c.post('/settings/versions/1/activate')).status).toBe(403); // admin has no designer settings of their own
    expect((await w.D1.c.post('/settings/system/versions/1/activate')).status).toBe(403);
    const s1 = await w.A.c.post('/settings/system/versions', { document: SETTINGS(5), note: 'sys' });
    expect(s1.status).toBe(201);
    expect(await activeOf(w.A.c, '/settings/system/versions')).toBeNull();
    expect((await w.A.c.post('/settings/system/versions/1/activate')).status).toBe(200);
    expect((await w.A.c.get('/settings/system/versions')).body.versions[0].authorCode).toBe('A-0001');
  });
  it('already collected records keep the version they were uploaded under', async () => {
    const before = (await w.C1.c.get(`/subjects/${w.S1.code}/settings`)).body;
    expect(before.used.map((u) => u.records).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    await w.D1.c.post('/settings/versions/2/activate');
    const after = (await w.C1.c.get(`/subjects/${w.S1.code}/settings`)).body;
    expect(after.active.version).toBe(2);
    expect(after.used).toEqual(before.used);
  });
  it('no loginId in version lists', async () => {
    const text = JSON.stringify([(await w.D1.c.get('/settings/versions')).body, (await w.A.c.get('/settings/system/versions')).body]);
    for (const id of ['designer.one', 'root.admin']) expect(text).not.toContain(id);
  });
});

describe('counselor links', () => {
  it('only the admin reads the link list (the owning designer no longer manages links); nobody else', async () => {
    for (const who of ['A']) { const r = await w[who].c.get(`/subjects/${w.S1.code}/counselors`); expect(r.status, who).toBe(200); expect(r.body.linked.map((l) => l.counselorCode)).toEqual([w.D1.code, w.C1.code]); } // the issuing expert (D1) is linked automatically, C1 by the admin
    for (const who of ['D1', 'D2', 'C1', 'C2', 'S1', 'anon']) expect([401, 403], who).toContain((await w[who].c.get(`/subjects/${w.S1.code}/counselors`)).status);
  });
  it('unlinking keeps the history and the counselor\'s entries, is audited, and relinking works', async () => {
    expect((await w.A.c.post(`/subjects/${w.S1.code}/counselors`, { counselorCode: w.C2.code })).status).toBe(201);
    await w.C2.c.post(`/subjects/${w.S1.code}/notes`, { text: 'from C2' });
    const notesBefore = w.s.db.prepare('SELECT COUNT(*) AS n FROM counselor_notes').get().n;
    expect((await w.A.c.del(`/subjects/${w.S1.code}/counselors`, { counselorCode: w.C2.code })).status).toBe(200);
    const r = (await w.A.c.get(`/subjects/${w.S1.code}/counselors`)).body;
    expect(r.linked.map((l) => l.counselorCode)).toEqual([w.D1.code, w.C1.code]);
    expect(r.former).toHaveLength(1); expect(r.former[0].unlinkedAt).toBeTruthy();
    expect(w.s.db.prepare('SELECT COUNT(*) AS n FROM counselor_notes').get().n).toBe(notesBefore);
    expect((await w.C2.c.get(`/subjects/${w.S1.code}/raw-records`)).status).toBe(403); // access ended at once
    expect(audit().filter((a) => a.action === 'link.remove').at(-1)).toEqual({ actor: w.A.code, action: 'link.remove', target: `${w.C2.code}>${w.S1.code}` });
    expect((await w.D1.c.del(`/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code })).status).toBe(403); // not even the owning designer
    expect((await w.D2.c.del(`/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code })).status).toBe(403);
    expect((await w.A.c.post(`/subjects/${w.S1.code}/counselors`, { counselorCode: w.C2.code })).status).toBe(201);
  });
});

describe('exclusion entries are shared', () => {
  const url = () => `/subjects/${w.S1.code}/notes`;
  it('two linked counselors see the same exclusions; the second can revoke; the latest entry decides', async () => {
    expect((await w.C1.c.post(url(), { entryType: 'exclusion', recordId: 'x-1', reason: '첫 번째 사유' })).status).toBe(201);
    const c2 = (await w.C2.c.get(url())).body;
    expect(c2.excludedRecordIds).toEqual(['x-1']);
    expect(c2.notes.find((n) => n.entryType === 'exclusion')).toMatchObject({ counselorCode: w.C1.code, reason: '첫 번째 사유', recordId: 'x-1' });
    expect((await w.C2.c.post(url(), { entryType: 'exclusion', recordId: 'x-1', reason: 'dup' })).status).toBe(409);
    expect((await w.C2.c.post(url(), { entryType: 'exclusion_revoked', recordId: 'x-1', reason: '다시 포함' })).status).toBe(201);
    for (const who of ['C1', 'C2', 'A', 'D1']) expect((await w[who].c.get(url())).body.excludedRecordIds, who).toEqual([]);
    expect((await w.C1.c.post(url(), { entryType: 'exclusion', recordId: 'x-1', reason: '또 제외' })).status).toBe(201);
    for (const who of ['C1', 'C2', 'A', 'D1']) expect((await w[who].c.get(url())).body.excludedRecordIds, who).toEqual(['x-1']);
    expect(w.s.db.prepare("SELECT COUNT(*) AS n FROM counselor_notes WHERE entryType != 'note'").get().n).toBe(3); // nothing edited or deleted
  });
  it('ordinary notes are NOT shared: each counselor sees their own, the designer none, admin all', async () => {
    await w.C1.c.post(url(), { text: 'C1 private' });
    const texts = (who) => w[who].c.get(url()).then((r) => r.body.notes.filter((n) => n.entryType === 'note').map((n) => n.text));
    expect(await texts('C1')).toEqual(['C1 private']);
    expect(await texts('C2')).toEqual(['from C2']);
    expect(await texts('D1')).toEqual([]);
    expect((await texts('A')).sort()).toEqual(['C1 private', 'from C2']);
  });
  it('designer and admin are read-only; unlinked counselor, other designer, participant are denied', async () => {
    for (const who of ['D1', 'A']) expect((await w[who].c.post(url(), { entryType: 'exclusion_revoked', recordId: 'x-1', reason: 'x' })).status, who).toBe(403);
    for (const who of ['C3', 'D2', 'S1', 'S2']) { const c = w[who]; if (c) expect((await c.c.get(url())).status, who).toBe(403); }
    await w.A.c.del(`/subjects/${w.S1.code}/counselors`, { counselorCode: w.C2.code });
    expect((await w.C2.c.get(url())).status).toBe(403);
    expect((await w.C2.c.post(url(), { entryType: 'exclusion_revoked', recordId: 'x-1', reason: 'x' })).status).toBe(403);
  });
  it('the participant\'s own results do not use exclusions, and no loginId is in any response', async () => {
    const mine = JSON.stringify((await w.S1.c.get('/my/records')).body);
    expect(mine).not.toContain('exclusion');
    const text = JSON.stringify([(await w.C1.c.get(url())).body, (await w.D1.c.get(url())).body, (await w.A.c.get(url())).body, (await w.A.c.get(`/subjects/${w.S1.code}/counselors`)).body]);
    for (const id of ['counselor.one', 'counselor.two', 'designer.one']) expect(text).not.toContain(id);
  });
});
