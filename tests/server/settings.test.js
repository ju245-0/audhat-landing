// Settings versions, activation pointer, immutability, resolution order, and the settingsVersion read parameter.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { SETTINGS } from './helpers.js';
import { resolveSettings } from '../../src/designer/resolveSettings.js';

describe('resolveSettings (pure)', () => {
  const doc = (n) => ({ n });
  it('designer active -> SYSTEM active -> config; a requested version wins', () => {
    expect(resolveSettings({ designerActive: { ownerId: 4, version: 2, document: doc(1) }, systemActive: { version: 1, document: doc(2) } }))
      .toEqual({ document: doc(1), settingsUsed: { ownerType: 'DESIGNER', ownerId: 4, version: 2, isActive: true } });
    expect(resolveSettings({ designerActive: null, systemActive: { version: 3, document: doc(2) } }))
      .toEqual({ document: doc(2), settingsUsed: { ownerType: 'SYSTEM', ownerId: null, version: 3, isActive: true } });
    expect(resolveSettings({})).toEqual({ document: null, settingsUsed: { ownerType: 'CONFIG', ownerId: null, version: null, isActive: true } });
    expect(resolveSettings({ designerActive: { ownerId: 4, version: 2, document: doc(1) }, requested: { ownerType: 'SYSTEM', ownerId: null, version: 1, document: doc(9), isActive: false } }).settingsUsed)
      .toEqual({ ownerType: 'SYSTEM', ownerId: null, version: 1, isActive: false });
  });
});

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });
const score = async (actor, subject, q = '') => { const r = await actor.c.get(`/subjects/${subject.code}/records${q}`); return { status: r.status, used: r.body?.settingsUsed, value: r.body?.records?.[0]?.results?.activityScore?.value }; };

describe('settings versions', () => {
  it('versions count per owner; concurrent creation never repeats or skips a number', async () => {
    const created = await Promise.all(Array.from({ length: 8 }, () => w.D1.c.post('/settings/versions', { document: SETTINGS(10), note: 'n' })));
    expect(created.map((r) => r.status)).toEqual(Array(8).fill(201));
    expect(created.map((r) => r.body.version).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const d2 = await w.D2.c.post('/settings/versions', { document: SETTINGS(10) });
    expect(d2.body.version).toBe(1); // D2 has its own counter
    const sys = await w.A.c.post('/settings/system/versions', { document: SETTINGS(20), note: 'sys' });
    expect(sys.body.version).toBe(1);
    const list = await w.D1.c.get('/settings/versions');
    expect(list.body.versions).toHaveLength(8); expect(list.body.versions.every((v) => v.active === false)).toBe(true);
    expect((await w.D1.c.get('/settings/versions/3')).body.document.settingsVersion).toBe(3);
    expect((await w.D2.c.get('/settings/versions/3')).status).toBe(404); // another designer's number does not exist for D2
  });
  it('rejects an invalid settings document (422) and stores nothing', async () => {
    const before = (await w.D1.c.get('/settings/versions')).body.versions.length;
    const bad = await w.D1.c.post('/settings/versions', { document: { schemaVersion: 99 } });
    expect(bad.status).toBe(422);
    expect((await w.D1.c.get('/settings/versions')).body.versions.length).toBe(before);
  });
  it('rows are immutable (triggers): no UPDATE, no DELETE; also notes, audit log and records', async () => {
    const { db } = w.s;
    expect((await w.C1.c.post(`/subjects/${w.S1.code}/notes`, { text: 'for the trigger test' })).status).toBe(201);
    expect(() => db.prepare('DELETE FROM counselor_notes').run()).toThrow(/immutable/);
    expect(() => db.prepare("UPDATE settings_versions SET note = 'x'").run()).toThrow(/immutable/);
    expect(() => db.prepare('DELETE FROM settings_versions').run()).toThrow(/immutable/);
    expect(() => db.prepare("UPDATE audit_log SET action = 'x'").run()).toThrow(/immutable/);
    expect(() => db.prepare('DELETE FROM audit_log').run()).toThrow(/immutable/);
    expect(() => db.prepare("UPDATE counselor_notes SET text = 'x'").run()).toThrow(/immutable/);
    expect(() => db.prepare("UPDATE records SET raw = '{}'").run()).toThrow(/immutable/);
    expect(() => db.prepare('DELETE FROM records').run()).toThrow(/immutable/);
  });
  it('one active pointer per owner; activation is transactional and unknown versions are 404', async () => {
    expect((await w.D1.c.post('/settings/versions/99/activate', {})).status).toBe(404);
    expect((await w.D1.c.post('/settings/versions/2/activate', {})).status).toBe(200);
    expect((await w.D1.c.post('/settings/versions/5/activate', {})).status).toBe(200);
    const active = (await w.D1.c.get('/settings/versions')).body.versions.filter((v) => v.active);
    expect(active.map((v) => v.version)).toEqual([5]);
    expect(w.s.db.prepare("SELECT COUNT(*) AS n FROM settings_active WHERE ownerKey LIKE 'DESIGNER:%'").get().n).toBe(1);
  });
});

describe('resolution on read + settingsVersion scope', () => {
  it('SYSTEM fallback for subjects whose designer has nothing active; config when nothing exists', async () => {
    // D2 created version 1 but did not activate it; SYSTEM v1 not active yet -> built-in config
    expect((await score(w.A, w.S2)).used).toEqual({ ownerType: 'CONFIG', ownerId: null, version: null, isActive: true });
    await w.A.c.post('/settings/system/versions/1/activate', {});
    const r = await score(w.A, w.S2);
    expect(r.used).toEqual({ ownerType: 'SYSTEM', ownerId: null, version: 1, isActive: true });
    expect(r.value).toBeCloseTo(55, 6); // correct 20, OMI 2 -> 100*(40-18)/40
  });
  it("activating a designer's version affects only that designer's subjects", async () => {
    await w.D1.c.post('/settings/versions', { document: SETTINGS(4) }); // version 9
    const before = await score(w.A, w.S2);
    expect((await w.D1.c.post('/settings/versions/9/activate', {})).status).toBe(200);
    const s1 = await score(w.A, w.S1);
    expect(s1.used).toEqual({ ownerType: 'DESIGNER', ownerId: w.D1.code, version: 9, isActive: true });
    expect(s1.value).toBeCloseTo(75, 6); // correct 4, OMI 2 -> 100*(8-2)/8
    expect(await score(w.A, w.S2)).toEqual(before); // D2's subject unchanged
    expect((await score(w.A, w.S3)).used.ownerType).toBe('SYSTEM'); // M has no active version
  });
  it('settingsVersion shows the same raw records under another version of the OWNER designer or SYSTEM only', async () => {
    const under3 = await score(w.D1, w.S1, '?settingsVersion=3');
    expect(under3.used).toEqual({ ownerType: 'DESIGNER', ownerId: w.D1.code, version: 3, isActive: false });
    expect(under3.value).toBeCloseTo(60, 6); // correct 10 -> 100*(20-8)/20
    const sys = await score(w.C1, w.S1, '?settingsVersion=1&settingsOwner=system');
    expect(sys.used).toEqual({ ownerType: 'SYSTEM', ownerId: null, version: 1, isActive: true });
    expect((await w.D1.c.get(`/subjects/${w.S1.code}/records?settingsVersion=99`)).status).toBe(404);
    // D2 has only version 1: S2's owner is D2, so a version number that exists only for D1 (e.g. 9) is not reachable through S2
    expect((await w.A.c.get(`/subjects/${w.S2.code}/records?settingsVersion=9`)).status).toBe(404);
    expect((await w.A.c.get(`/subjects/${w.S2.code}/records?settingsVersion=1`)).body.settingsUsed.ownerId).toBe(w.D2.code);
    expect((await w.D1.c.get(`/subjects/${w.S1.code}/records?settingsVersion=abc`)).status).toBe(422);
    // no stored scores: raw record unchanged, scores only in the response
    expect(JSON.stringify(w.s.db.prepare('SELECT raw FROM records').all())).not.toMatch(/activityScore/);
  });
  it('/settings/resolved returns the document that applies to the caller', async () => {
    const r = await w.D1.c.get('/settings/resolved');
    expect(r.body.settingsUsed.version).toBe(9); expect(r.body.document.activityScoreWeights.song_word.correct).toBe(4);
    const d = await w.D2.c.get('/settings/resolved');
    expect(d.body.settingsUsed.ownerType).toBe('SYSTEM');
    // a participant, a counselor and a guest never get the document through this route (participants use /my/settings)
    expect((await w.S1.c.get('/settings/resolved')).status).toBe(403);
    expect((await w.C1.c.get('/settings/resolved')).status).toBe(403);
    expect((await w.anon.c.get('/settings/resolved')).status).toBe(401);
  });
});
