// G: loginId sweep (tests only). After every kind of action, the login id may exist ONLY in `users.loginId`, in /me for its owner and in the admin's /users list.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { SETTINGS, rec } from './helpers.js';

let w;
const IDS = ['designer.one', 'designer.two', 'counselor.one', 'counselor.two', 'multi.role', 'subject.one', 'subject.two', 'subject.three', 'root.admin'];
beforeAll(async () => {
  w = await buildWorld();
  // every audited / stored kind of action
  await w.S1.c.post('/records', { record: rec('sweep-1') });
  const v = await w.D1.c.post('/settings/versions', { document: SETTINGS(10), note: 'sweep' }); await w.D1.c.post(`/settings/versions/${v.body.version}/activate`);
  const url = `/subjects/${w.S1.code}/notes`;
  await w.C1.c.post(url, { entryType: 'note', text: '메모' });
  await w.C1.c.post(url, { entryType: 'exclusion', recordId: 'sweep-1', reason: '사유' });
  await w.C2.c.post(url, { entryType: 'exclusion_revoked', recordId: 'sweep-1', reason: '다시' });
  await w.anon.c.post('/auth/login', { loginId: 'typed.by.attacker', password: 'nope-nope-1' });
  await w.C1.c.get(`/subjects/${w.S1.code}/records`); await w.C1.c.get(`/subjects/${w.S1.code}/settings`);
}, 60000);
afterAll(async () => { await w?.s.close(); });

const tables = () => w.s.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);

describe('login id sweep', () => {
  it('no table except users holds a login id (records, audit log, notes, settings, sessions, invites, links ...)', () => {
    const names = tables().filter((n) => n !== 'users');
    expect(names).toEqual(expect.arrayContaining(['records', 'audit_log', 'counselor_notes', 'settings_versions']));
    for (const name of names) {
      const dump = JSON.stringify(w.s.db.prepare(`SELECT * FROM "${name}"`).all());
      for (const id of [...IDS, 'typed.by.attacker']) expect(dump, `${name} / ${id}`).not.toContain(id);
    }
  });
  it('audit entries carry codes only', () => {
    const rows = w.s.db.prepare('SELECT actor, action, target FROM audit_log').all();
    expect(rows.length).toBeGreaterThan(5);
    for (const r of rows) for (const part of [r.actor, r.action, r.target]) for (const id of [...IDS, 'typed.by.attacker']) expect(String(part ?? '')).not.toContain(id);
  });
  it('every research-facing response (records, raw records, notes, settings, my records, report inputs) is free of login ids, for every role', async () => {
    const calls = [
      [w.C1, `/subjects/${w.S1.code}/records`], [w.C1, `/subjects/${w.S1.code}/raw-records`], [w.C1, `/subjects/${w.S1.code}/notes`], [w.C1, `/subjects/${w.S1.code}/settings`], [w.C1, '/subjects'],
      [w.D1, `/subjects/${w.S1.code}/records`], [w.D1, `/subjects/${w.S1.code}/raw-records`], [w.D1, `/subjects/${w.S1.code}/notes`], [w.D1, `/subjects/${w.S1.code}/settings`], [w.D1, '/subjects'], [w.D1, '/settings/versions'], [w.D1, `/subjects/${w.S1.code}/counselors`],
      [w.A, `/subjects/${w.S1.code}/records`], [w.A, '/settings/system/versions'], [w.M, '/subjects'],
      [w.S1, '/my/records'], [w.S1, '/my/settings'], [w.S1, '/settings/resolved'],
    ];
    for (const [actor, url] of calls) {
      const r = await actor.c.get(url);
      const text = JSON.stringify(r.body);
      for (const id of IDS) expect(text, `${actor.name} ${url} ${id}`).not.toContain(id);
      expect(text, url).not.toMatch(/"loginId"/);
    }
  });
  it('only the owner (/me) and the admin account list show a login id', async () => {
    expect((await w.S1.c.get('/me')).body.loginId).toBe('subject.one');
    expect(JSON.stringify((await w.C1.c.get('/me')).body)).not.toContain('subject.one');
    expect((await w.A.c.get('/users')).status).toBe(200);
    for (const [who, url] of [[w.D1, '/users'], [w.C1, '/users'], [w.S1, '/users']]) expect((await who.c.get(url)).status, `${who.name} ${url}`).toBeGreaterThanOrEqual(403);
  });
});
