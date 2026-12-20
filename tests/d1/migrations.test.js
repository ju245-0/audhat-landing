// @vitest-environment node
// The D1 schema file is generated from server/db.js and creates exactly the same database as the Node server does.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { buildInitSql, MIGRATION_FILE, splitStatements } from '../../tools/d1/buildMigrations.js';
import { openDb } from '../../server/db.js';
import { makeD1 } from './d1.js';

const shape = (db) => db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'schema_migrations' ORDER BY type, name").all()
  .map((r) => `${r.type} ${r.name} ${(r.sql ?? '').replace(/\s+/g, ' ').replace(/IF NOT EXISTS /gi, '').trim()}`);

describe('D1 migration file', () => {
  it('is up to date with server/db.js (run `npm run d1:migrations` after changing the schema)', () => {
    expect(readFileSync(MIGRATION_FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(buildInitSql());
  });
  it('splits into whole statements (triggers keep their BEGIN ... END)', () => {
    const parts = splitStatements(buildInitSql());
    expect(parts.length).toBeGreaterThan(20);
    for (const p of parts) expect(/^(CREATE|INSERT)\b/i.test(p)).toBe(true);
    expect(parts.filter((p) => /^CREATE TRIGGER/i.test(p)).every((p) => /\bBEGIN\b[\s\S]*\bEND;$/.test(p))).toBe(true);
  });
  it('makes the same tables, indexes and triggers as openDb() (node:sqlite) does', () => {
    const fromFile = new DatabaseSync(':memory:');
    for (const st of splitStatements(readFileSync(MIGRATION_FILE, 'utf8'))) fromFile.exec(st);
    expect(shape(fromFile)).toEqual(shape(openDb(':memory:')));
  });
  const live = [];
  afterAll(async () => { for (const l of live) await l.close(); });
  it('applies from the first statement to the last on a local D1 and enforces the same rules (append-only triggers, unique account code)', async () => {
    const d = await makeD1(); live.push(d);
    const names = (await d.adapter.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name")).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['users', 'user_roles', 'records', 'counselor_notes', 'audit_log', 'settings_versions', 'subject_plans', 'consultations', 'client_caregivers']));
    await d.adapter.run("INSERT INTO audit_log(actor, action, at) VALUES ('x', 'a', 't')");
    await expect(d.adapter.run("UPDATE audit_log SET actor = 'y'")).rejects.toThrow(/immutable/);
    await expect(d.adapter.run('DELETE FROM audit_log')).rejects.toThrow(/immutable/);
    await d.adapter.run("INSERT INTO users(code, status, createdAt) VALUES ('E-0001', 'invited', 't')");
    await expect(d.adapter.run("UPDATE users SET code = 'E-0009'")).rejects.toThrow(/never change/);
    await expect(d.adapter.run('DELETE FROM users')).rejects.toThrow(/never deleted/);
  }, 90000);
});
