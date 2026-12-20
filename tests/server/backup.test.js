// server:backup — a consistent copy while the database is open, timestamped, never overwriting.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backupDatabase, freshBackupPath } from '../../server/backup.js';
import { openDb } from '../../server/db.js';

let dir; let db; let dbPath;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'audhat-backup-'));
  dbPath = join(dir, 'live.sqlite');
  db = openDb(dbPath); // the "running server": WAL mode, connection stays open
  db.prepare("INSERT INTO users(code, status, createdAt) VALUES ('A-0001','active','2026-12-01T00:00:00.000Z')").run();
});
afterEach(() => { try { db.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); });

const codes = (file) => { const c = new DatabaseSync(file, { readOnly: true }); try { return c.prepare('SELECT code FROM users ORDER BY code').all().map((r) => r.code); } finally { c.close(); } };

describe('backupDatabase', () => {
  for (const useApi of [true, false]) {
    it(`copies a consistent snapshot while the database is open (${useApi ? 'backup API' : 'VACUUM INTO'})`, async () => {
      if (useApi && typeof (await import('node:sqlite')).backup !== 'function') return; // this Node has no backup(): the VACUUM INTO case covers it
      const target = join(dir, 'backups');
      const r = await backupDatabase({ dbPath, dir: target, now: new Date('2026-12-08T09:30:15.123Z'), useApi });
      expect(r.method).toBe(useApi ? 'backup-api' : 'vacuum-into');
      expect(r.path).toBe(join(target, 'audhat-20261208-093015-123Z.sqlite'));
      expect(codes(r.path)).toEqual(['A-0001']);
      db.prepare("INSERT INTO users(code, status, createdAt) VALUES ('A-0002','active','2026-12-01T00:00:00.000Z')").run(); // the live database keeps working
      expect(codes(r.path)).toEqual(['A-0001']); // the copy is a snapshot
      expect(readdirSync(target)).toEqual(['audhat-20261208-093015-123Z.sqlite']); // no leftover temp file
    });
  }
  it('never overwrites an existing backup: the same instant gets a new name', async () => {
    const target = join(dir, 'b'); const now = new Date('2026-12-08T09:30:15.123Z');
    const one = await backupDatabase({ dbPath, dir: target, now });
    writeFileSync(one.path, 'ORIGINAL'); // would be lost if overwritten
    const two = await backupDatabase({ dbPath, dir: target, now });
    expect(two.path).not.toBe(one.path);
    expect(two.path).toMatch(/-1\.sqlite$/);
    expect(codes(two.path)).toEqual(['A-0001']);
    expect(existsSync(one.path)).toBe(true);
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(one.path, 'utf-8')).toBe('ORIGINAL');
  });
  it('freshBackupPath skips names that exist (also a leftover .partial)', () => {
    const now = new Date('2026-12-08T09:30:15.123Z');
    const first = freshBackupPath(dir, now); writeFileSync(`${first}.partial`, 'x');
    expect(freshBackupPath(dir, now)).toMatch(/-1\.sqlite$/);
  });
  it('creates the target folder, and reports a missing database or folder argument without creating anything', async () => {
    await expect(backupDatabase({ dbPath: join(dir, 'nope.sqlite'), dir: join(dir, 'x') })).rejects.toThrow(/not found/);
    expect(existsSync(join(dir, 'nope.sqlite'))).toBe(false); // a missing database is not created by accident
    await expect(backupDatabase({ dbPath, dir: '' })).rejects.toThrow(/AUDHAT_BACKUP_DIR/);
    const r = await backupDatabase({ dbPath, dir: join(dir, 'deep', 'er') });
    expect(existsSync(r.path)).toBe(true);
  });
  it('does not change the live database (no migration, no schema run)', async () => {
    const before = db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n;
    await backupDatabase({ dbPath, dir: join(dir, 'b2') });
    expect(db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n).toBe(before);
  });
  it('a restored copy opens with openDb and keeps its data (restore = copy the file back while the server is stopped)', async () => {
    const r = await backupDatabase({ dbPath, dir: join(dir, 'b3') });
    const restored = openDb(r.path);
    expect(restored.prepare('SELECT code FROM users').all().map((x) => x.code)).toEqual(['A-0001']);
    restored.close();
  });
});
