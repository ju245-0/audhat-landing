// The accounts restructure migration: old roles / codes (A- D- C- S-) become admin / expert / client with the codes A- E- C-, in the planned order.
// An old database whose rows already hold old codes in places that can never be changed is REFUSED with a clear message (the dev database is rebuilt with the seed).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { OLD_CODES_MESSAGE, openDb } from '../../server/db.js';

const dir = mkdtempSync(join(tmpdir(), 'audhat-accounts-'));
afterAll(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
let n = 0;

/** A database as it was BEFORE the restructure: the old role table and old codes. `people` = [code, [roles], createdAt]. */
function oldDb(people, { auditMentions = false, records = false } = {}) {
  n += 1; const path = join(dir, `old-${n}.sqlite`);
  openDb(path).close();
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA foreign_keys = OFF; DROP TABLE user_roles; CREATE TABLE user_roles (userId INTEGER NOT NULL REFERENCES users(id), role TEXT NOT NULL CHECK (role IN ('admin','designer','counselor','subject')), PRIMARY KEY (userId, role));");
  raw.exec("DROP TRIGGER IF EXISTS users_code_immutable; DROP TRIGGER IF EXISTS user_roles_no_update; DELETE FROM schema_migrations WHERE id = '2026-12-accounts-restructure';");
  const insU = raw.prepare("INSERT INTO users(code, loginId, status, createdAt) VALUES (?,?,'active',?)"); const insR = raw.prepare('INSERT INTO user_roles(userId, role) VALUES (?,?)');
  const counters = {};
  for (const [code, roles, createdAt] of people) {
    const id = Number(insU.run(code, `login.${code.toLowerCase()}`, createdAt).lastInsertRowid);
    for (const r of roles) insR.run(id, r);
    const [prefix, num] = code.split('-'); counters[prefix] = Math.max(counters[prefix] ?? 0, Number(num));
  }
  raw.exec('DELETE FROM code_counters');
  for (const [prefix, v] of Object.entries(counters)) raw.prepare('INSERT INTO code_counters(prefix, n) VALUES (?, ?)').run(prefix, v);
  if (auditMentions) raw.prepare("INSERT INTO audit_log(actor, action, target, at) VALUES ('A-0001', 'account.create', 'S-0001', 'x')").run();
  if (records) { const sid = raw.prepare("SELECT id FROM users WHERE code = 'S-0001'").get().id; raw.prepare("INSERT INTO records(subjectId, clientRecordId, contentHash, mode, raw, uploadedAt) VALUES (?, 'r1', 'h', 'regular', '{}', 'x')").run(sid); }
  raw.close();
  return path;
}
const rows = (db) => db.prepare('SELECT u.code, u.loginId, r.role FROM users u JOIN user_roles r ON r.userId = u.id ORDER BY u.id').all();

describe('code migration order (staff D- / C- first, then S- -> C-)', () => {
  it('staff D- and the OLD staff C- become E- (numbered in creation order, through a temporary prefix); S- become the new C- with their numbers; roles and counters follow', () => {
    const path = oldDb([
      ['A-0001', ['admin'], '2026-01-01'], ['C-0001', ['counselor'], '2026-01-02'], ['D-0001', ['designer'], '2026-01-03'], ['D-0002', ['designer', 'counselor'], '2026-01-04'],
      ['S-0001', ['subject'], '2026-01-05'], ['S-0002', ['subject'], '2026-01-06'], ['S-0007', ['subject'], '2026-01-07'],
    ]);
    const db = openDb(path);
    expect(rows(db)).toEqual([
      { code: 'A-0001', loginId: 'login.a-0001', role: 'admin' },
      { code: 'E-0001', loginId: 'login.c-0001', role: 'expert' }, // the old staff C-0001 is now an expert, NOT a client
      { code: 'E-0002', loginId: 'login.d-0001', role: 'expert' },
      { code: 'E-0003', loginId: 'login.d-0002', role: 'expert' }, // designer + counselor = ONE expert account
      { code: 'C-0001', loginId: 'login.s-0001', role: 'client' }, // the old S-0001 took the code C-0001 after the old staff C-0001 had left it
      { code: 'C-0002', loginId: 'login.s-0002', role: 'client' },
      { code: 'C-0007', loginId: 'login.s-0007', role: 'client' },
    ]);
    expect(db.prepare('SELECT prefix, n FROM code_counters ORDER BY prefix').all()).toEqual([{ prefix: 'A', n: 1 }, { prefix: 'C', n: 7 }, { prefix: 'E', n: 3 }]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM users WHERE code LIKE 'X-%' OR code LIKE 'S-%' OR code LIKE 'D-%'").get().n).toBe(0);
    // from now on: one type per account, codes and types cannot change, and new codes continue the counters
    expect(() => db.prepare("UPDATE users SET code = 'E-0099' WHERE code = 'E-0001'").run()).toThrow(/never change/);
    expect(() => db.prepare("UPDATE user_roles SET role = 'admin' WHERE userId = 2").run()).toThrow(/never changes/);
    expect(() => db.prepare("INSERT INTO user_roles(userId, role) VALUES (2, 'client')").run()).toThrow();
    expect(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'user_roles'").get().sql).toMatch(/'expert'/);
    db.close();
    openDb(path).close(); // opening again changes nothing
  });
  it('a database with only the admin (the production database) opens unchanged', () => {
    const path = oldDb([['A-0001', ['admin'], '2026-01-01']]);
    const db = openDb(path);
    expect(rows(db)).toEqual([{ code: 'A-0001', loginId: 'login.a-0001', role: 'admin' }]);
    expect(db.prepare('SELECT prefix, n FROM code_counters').all()).toEqual([{ prefix: 'A', n: 1 }]);
    db.close();
  });
  it('a fresh database already has the new shape and the migration only records itself', () => {
    const db = openDb(':memory:');
    expect(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE id = '2026-12-accounts-restructure'").get().n).toBe(1);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name IN ('users_code_immutable', 'user_roles_no_update')").all()).toHaveLength(2);
    db.close();
  });
});

describe('a database that still holds old-format codes it cannot convert is refused, with a clear Korean message and nothing changed', () => {
  it('old codes already copied into the audit log', () => {
    const path = oldDb([['A-0001', ['admin'], '2026-01-01'], ['D-0001', ['designer'], '2026-01-02'], ['S-0001', ['subject'], '2026-01-03']], { auditMentions: true });
    expect(() => openDb(path)).toThrow(/예전 형식의 계정 코드/);
    expect(() => openDb(path)).toThrow(OLD_CODES_MESSAGE);
    const raw = new DatabaseSync(path);
    expect(raw.prepare('SELECT code FROM users ORDER BY id').all().map((r) => r.code)).toEqual(['A-0001', 'D-0001', 'S-0001']); // not a code was touched
    expect(raw.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE id = '2026-12-accounts-restructure'").get().n).toBe(0);
    raw.close();
  });
  it('old codes inside stored records', () => {
    const path = oldDb([['A-0001', ['admin'], '2026-01-01'], ['S-0001', ['subject'], '2026-01-02']], { records: true });
    expect(() => openDb(path)).toThrow(/dev|개발용|seed-dev/);
  });
  it('an impossible role mix (for example admin + designer) is refused too', () => {
    const path = oldDb([['A-0001', ['admin', 'designer'], '2026-01-01'], ['S-0001', ['subject'], '2026-01-02']]);
    expect(() => openDb(path)).toThrow(/역할 조합/);
  });
});
