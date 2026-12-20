// B2b: additive schema migrations are safe on a database made BEFORE B2a (old counselor_notes, existing rows, append-only triggers).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, openDb } from '../../server/db.js';
import { PW, makeServer, rec } from './helpers.js';

const dir = mkdtempSync(join(tmpdir(), 'audhat-mig-'));
const path = join(dir, 'old.sqlite');
let ids;
afterAll(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });

/** Make `path` look like a pre-B2a database: the old counselor_notes table (no entryType / recordRef / reason), its triggers, no migration table. */
function downgrade() {
  const raw = new DatabaseSync(path);
  const rows = raw.prepare('SELECT id, subjectId, counselorId, text, createdAt, correctionOf FROM counselor_notes ORDER BY id').all();
  raw.exec('DROP TABLE counselor_notes; DROP TABLE schema_migrations;');
  raw.exec(`CREATE TABLE counselor_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, subjectId INTEGER NOT NULL REFERENCES users(id), counselorId INTEGER NOT NULL REFERENCES users(id),
    text TEXT NOT NULL, createdAt TEXT NOT NULL, correctionOf INTEGER REFERENCES counselor_notes(id));
    CREATE TRIGGER counselor_notes_no_update BEFORE UPDATE ON counselor_notes BEGIN SELECT RAISE(ABORT, 'counselor_notes rows are immutable'); END;
    CREATE TRIGGER counselor_notes_no_delete BEFORE DELETE ON counselor_notes BEGIN SELECT RAISE(ABORT, 'counselor_notes rows are immutable'); END;`);
  const ins = raw.prepare('INSERT INTO counselor_notes(id, subjectId, counselorId, text, createdAt, correctionOf) VALUES (?,?,?,?,?,?)');
  for (const r of rows) ins.run(r.id, r.subjectId, r.counselorId, r.text, r.createdAt, r.correctionOf);
  raw.close();
  return rows;
}

describe('opening a pre-B2a database', () => {
  let before;
  beforeAll(async () => {
    const s = makeServer({ dbPath: path });
    const admin = await s.admin('mig.admin');
    const counselor = await s.account(admin, ['counselor'], 'mig.counselor');
    const subject = await s.account(admin, null, 'mig.subject', { subject: true });
    await admin.post('/links/counselor-subject', { counselorCode: counselor.code, subjectCode: subject.code });
    await subject.c.post('/records', { record: rec('old-rec') });
    await counselor.c.post(`/subjects/${subject.code}/notes`, { text: '옛 메모 1' });
    await counselor.c.post(`/subjects/${subject.code}/notes`, { text: '옛 메모 2' });
    ids = { counselor: counselor.code, subject: subject.code };
    await s.close(); s.db.close();
    before = downgrade();
  }, 60000);

  it('the fixture really is the old shape', () => {
    const raw = new DatabaseSync(path);
    expect(raw.prepare('PRAGMA table_info(counselor_notes)').all().map((c) => c.name)).toEqual(['id', 'subjectId', 'counselorId', 'text', 'createdAt', 'correctionOf']);
    expect(raw.prepare("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'").all()).toEqual([]);
    raw.close();
    expect(before).toHaveLength(2);
  });

  it('migrates once: columns added, recorded, a second open does nothing, no data lost', () => {
    const a = openDb(path);
    const cols = a.prepare('PRAGMA table_info(counselor_notes)').all().map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['entryType', 'recordRef', 'reason']));
    const applied = a.prepare('SELECT id, appliedAt FROM schema_migrations').all();
    expect(applied.map((m) => m.id)).toEqual(MIGRATIONS.map((m) => m.id));
    const rows = a.prepare('SELECT * FROM counselor_notes ORDER BY id').all();
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => [r.id, r.text, r.createdAt, r.entryType, r.recordRef, r.reason])).toEqual(before.map((r) => [r.id, r.text, r.createdAt, 'note', null, null]));
    expect(a.prepare('SELECT COUNT(*) AS n FROM records').get().n).toBe(1);
    a.close();
    const b = openDb(path);
    expect(b.prepare('SELECT id, appliedAt FROM schema_migrations').all()).toEqual(applied); // not run again
    expect(b.prepare('PRAGMA table_info(counselor_notes)').all()).toHaveLength(9);
    b.close();
  });

  it('the append-only triggers still block update and delete', () => {
    const db = openDb(path);
    expect(() => db.prepare("UPDATE counselor_notes SET text = 'x'").run()).toThrow(/immutable/);
    expect(() => db.prepare('DELETE FROM counselor_notes').run()).toThrow(/immutable/);
    expect(() => db.prepare("UPDATE counselor_notes SET reason = 'x'").run()).toThrow(/immutable/);
    db.close();
  });

  it('the server code works on it: old notes read as entryType note, new entries can be added', async () => {
    const s = makeServer({ dbPath: path });
    // the accounts came from the old database: log in again through the real endpoints
    const admin = s.client('10.0.0.8');
    expect((await admin.post('/auth/login', { loginId: 'mig.admin', password: PW })).status).toBe(200);
    const issued = await admin.post(`/users/${ids.counselor}/reset-code`);
    const c = s.client('10.0.0.7'); c.mode = 'counselor';
    expect((await c.post('/auth/reset', { code: issued.body.resetCode ?? issued.body.code, password: PW })).status).toBe(200);
    expect((await c.post('/auth/login', { loginId: 'mig.counselor', password: PW })).status).toBe(200);
    const log = (await c.get(`/subjects/${ids.subject}/notes`)).body;
    expect(log.notes.map((n) => [n.text, n.entryType, n.recordId, n.reason])).toEqual([['옛 메모 1', 'note', null, null], ['옛 메모 2', 'note', null, null]]);
    expect((await c.post(`/subjects/${ids.subject}/notes`, { entryType: 'exclusion', recordId: 'old-rec', reason: '이전 DB에서도 동작' })).status).toBe(201);
    expect((await c.get(`/subjects/${ids.subject}/notes`)).body.excludedRecordIds).toEqual(['old-rec']);
    await s.close();
  });
});
