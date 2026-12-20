// Roles plan step 4: the audit log records WHICH role the actor acted as (chosen by the server), the column is added without touching old rows,
// and a two-role account gets the role that actually gave it access.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, openDb } from '../../server/db.js';
import { buildWorld } from './world.js';
import { PW, SETTINGS, makeServer } from './helpers.js';

const rows = (w, where = '1=1', ...p) => w.s.db.prepare(`SELECT actor, action, target, role FROM audit_log WHERE ${where} ORDER BY id`).all(...p);
const last = (w, action) => rows(w, 'action = ?', action).at(-1);

describe('audit_log.role on a database made before the column existed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audhat-auditrole-'));
  const path = join(dir, 'old.sqlite');
  afterAll(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  let oldRows;

  it('the old shape has no role column; opening it adds the column once, keeps every row (role NULL) and the append-only triggers', async () => {
    const s = makeServer({ dbPath: path });
    const admin = await s.admin('old.admin');
    await admin.post('/experts', {});
    await s.close(); s.db.close();
    // make the file look like the version before this change: audit_log without `role`, and the migration not yet recorded
    const raw = new DatabaseSync(path);
    oldRows = raw.prepare('SELECT id, actor, action, target, at FROM audit_log ORDER BY id').all();
    raw.exec('DROP TABLE audit_log');
    raw.exec(`CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, at TEXT NOT NULL);
      CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log rows are immutable'); END;
      CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log rows are immutable'); END;`);
    const ins = raw.prepare('INSERT INTO audit_log(id, actor, action, target, at) VALUES (?,?,?,?,?)');
    for (const r of oldRows) ins.run(r.id, r.actor, r.action, r.target, r.at);
    raw.prepare("DELETE FROM schema_migrations WHERE id = '2026-12-audit-log-role'").run();
    expect(raw.prepare('PRAGMA table_info(audit_log)').all().map((c) => c.name)).not.toContain('role');
    raw.close();
    expect(oldRows.length).toBeGreaterThan(2);

    const db = openDb(path);
    expect(db.prepare('PRAGMA table_info(audit_log)').all().map((c) => c.name)).toContain('role');
    expect(db.prepare('SELECT id, actor, action, target, at, role FROM audit_log ORDER BY id').all()).toEqual(oldRows.map((r) => ({ ...r, role: null })));
    expect(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE id = '2026-12-audit-log-role'").get().n).toBe(1);
    expect(() => db.prepare("UPDATE audit_log SET role = 'admin'").run()).toThrow(/immutable/);
    expect(() => db.prepare('DELETE FROM audit_log').run()).toThrow(/immutable/);
    db.close();
    const again = openDb(path); // a second open changes nothing
    expect(again.prepare('SELECT id FROM schema_migrations').all().map((m) => m.id)).toEqual(expect.arrayContaining(MIGRATIONS.map((m) => m.id)));
    again.close();
  }, 60000);

  it('new entries on that database carry a role while old ones stay NULL', async () => {
    const s = makeServer({ dbPath: path });
    const admin = s.client('10.0.0.5');
    expect((await admin.post('/auth/login', { loginId: 'old.admin', password: PW })).status).toBe(200);
    expect((await admin.post('/experts', {})).status).toBe(201);
    const all = s.db.prepare('SELECT id, action, role FROM audit_log ORDER BY id').all();
    expect(all.filter((r) => r.id <= oldRows.at(-1).id).every((r) => r.role === null)).toBe(true);
    expect(all.at(-1)).toMatchObject({ action: 'account.create', role: 'admin' });
    await s.close();
  });
});

describe('which role is written', () => {
  let w;
  beforeAll(async () => { w = await buildWorld(); }, 60000);
  afterAll(async () => { await w?.s.close(); });

  it('account and link management, reset codes, SYSTEM settings = admin', async () => {
    await w.A.c.post('/experts', {});
    expect(last(w, 'account.create').role).toBe('admin');
    const spare = (await w.A.c.post('/experts', {})).body.code;
    await w.A.c.post(`/users/${spare}/reset-code`);
    expect(last(w, 'account.activation-code')).toMatchObject({ actor: w.A.code, role: 'admin' }); // never activated: an activation code
    await w.A.c.post(`/links/counselor-subject`, { counselorCode: w.C2.code, subjectCode: w.S1.code });
    expect(last(w, 'link.add').role).toBe('admin');
    const v = await w.A.c.post('/settings/system/versions', { document: SETTINGS(5), note: 'sys' });
    expect(last(w, 'settings.create').role).toBe('admin');
    await w.A.c.post(`/settings/system/versions/${v.body.version}/activate`);
    expect(last(w, 'settings.activate').role).toBe('admin');
    await w.A.c.post(`/users/${spare}/disable`);
    expect(last(w, 'account.disable').role).toBe('admin');
  });
  it('designer settings and disclosure = designer (admin disclosure = admin); counselor notes = counselor', async () => {
    const v = await w.D1.c.post('/settings/versions', { document: SETTINGS(6), note: 'mine' });
    expect(last(w, 'settings.create')).toMatchObject({ actor: w.D1.code, role: 'designer' });
    await w.D1.c.post(`/settings/versions/${v.body.version}/activate`);
    expect(last(w, 'settings.activate').role).toBe('designer');
    await w.D1.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: true });
    expect(last(w, 'disclosure.on')).toMatchObject({ actor: w.D1.code, role: 'designer' });
    await w.A.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: false });
    expect(last(w, 'disclosure.off')).toMatchObject({ actor: w.A.code, role: 'admin' });
    await w.C1.c.post(`/subjects/${w.S1.code}/notes`, { text: 'role check' });
    expect(last(w, 'note.add')).toMatchObject({ actor: w.C1.code, role: 'counselor' });
  });
  it('reads: the role that gave the access (admin, designer owner, linked counselor)', async () => {
    await w.A.c.get(`/subjects/${w.S1.code}/records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.A.code, role: 'admin' });
    await w.D1.c.get(`/subjects/${w.S1.code}/records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.D1.code, role: 'designer' });
    await w.C1.c.get(`/subjects/${w.S1.code}/raw-records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.C1.code, role: 'counselor' });
    await w.C1.c.get(`/subjects/${w.S1.code}/settings`); expect(last(w, 'settings.read')).toMatchObject({ role: 'counselor' });
    await w.D1.c.get(`/subjects/${w.S1.code}/notes`); expect(last(w, 'notes.read')).toMatchObject({ actor: w.D1.code, role: 'designer' });
  });
  it('an expert acts in ONE mode per request: the audit row names that mode (no fixed order between designer and counselor)', async () => {
    const as = (c, m, url) => c.call('GET', url, undefined, { headers: { 'x-audhat-mode': m } });
    await as(w.M.c, 'designer', `/subjects/${w.S3.code}/records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.M.code, target: w.S3.code, role: 'designer' });
    await as(w.M.c, 'counselor', `/subjects/${w.S2.code}/raw-records`); expect(last(w, 'records.read')).toMatchObject({ actor: w.M.code, target: w.S2.code, role: 'counselor' });
    // S3 is owned by M AND M is its counselor (auto-linked at issue): the mode of the request decides, nothing is merged
    await as(w.M.c, 'counselor', `/subjects/${w.S3.code}/records`); expect(last(w, 'records.read')).toMatchObject({ target: w.S3.code, role: 'counselor' });
    await as(w.M.c, 'designer', `/subjects/${w.S3.code}/records`); expect(last(w, 'records.read')).toMatchObject({ target: w.S3.code, role: 'designer' });
    // S2 is only linked: in designer mode it is NOT readable (no union with the counselor link)
    expect((await as(w.M.c, 'designer', `/subjects/${w.S2.code}/records`)).status).toBe(403);
    await w.M.c.call('POST', `/subjects/${w.S3.code}/notes`, { text: 'as counselor' }, { headers: { 'x-audhat-mode': 'counselor' } }); expect(last(w, 'note.add')).toMatchObject({ actor: w.M.code, role: 'counselor' });
  });
  it('a login has no chosen mode: admin / client record their only mode, an expert (three modes) records none; failures none', async () => {
    await w.s.client('10.9.9.1').post('/auth/login', { loginId: 'root.admin', password: PW });
    expect(last(w, 'login.success')).toMatchObject({ actor: w.A.code, role: 'admin' });
    await w.s.client('10.9.9.4').post('/auth/login', { loginId: 'subject.one', password: PW });
    expect(last(w, 'login.success')).toMatchObject({ actor: w.S1.code, role: 'client' });
    await w.s.client('10.9.9.2').post('/auth/login', { loginId: 'multi.role', password: PW });
    expect(last(w, 'login.success')).toMatchObject({ actor: w.M.code, role: null });
    await w.s.client('10.9.9.3').post('/auth/login', { loginId: 'designer.one', password: 'wrong-password-1' });
    expect(last(w, 'login.failure').role).toBeNull();
  });
  it('the X-Audhat-Mode header IS the input, and the server checks it on every request: a mode the account type does not hold, an unknown mode, or a mode the route does not allow = 403', async () => {
    const url = `/subjects/${w.S1.code}/records`;
    const send = (c, m) => c.call('GET', url, undefined, { headers: m === undefined ? {} : { 'x-audhat-mode': m } });
    expect((await send(w.D1.c, 'designer')).status).toBe(200); expect(last(w, 'records.read')).toMatchObject({ actor: w.D1.code, role: 'designer' });
    expect((await send(w.D1.c, 'counselor')).status).toBe(200); expect(last(w, 'records.read')).toMatchObject({ actor: w.D1.code, role: 'counselor' }); // D1 issued S1, so it is also linked
    expect((await send(w.D1.c, 'admin')).status).toBe(403); // an expert never holds admin
    expect((await send(w.D1.c, 'issuer')).status).toBe(403); // the route does not allow issuer mode
    expect((await send(w.D1.c, 'designerr')).status).toBe(403);
    expect((await send(w.A.c, 'counselor')).status).toBe(403); // an admin account does not hold expert modes
    const noHeader = w.s.client('10.9.9.7'); await noHeader.post('/auth/login', { loginId: 'designer.one', password: PW });
    const r = await noHeader.call('GET', url); expect(r.status).toBe(400); expect(r.body.error).toBe('mode_required'); // an expert must say which mode it works in
    expect((await noHeader.call('GET', '/me')).status).toBe(200); // /me and logout need no mode
  });
});
