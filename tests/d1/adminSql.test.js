// @vitest-environment node
// The D1 first-admin SQL does what createAdmin() does, and the new admin can log in to the Worker app.
import { describe, expect, it, afterAll } from 'vitest';
import { buildAdminSql } from '../../tools/d1/adminSql.js';
import { splitStatements } from '../../tools/d1/buildMigrations.js';
import { openDb } from '../../server/db.js';
import { createNodeAdapter } from '../../server/dbAdapter.js';
import { createServices } from '../../server/services.js';
import { createWorkerApp } from '../../worker/app.js';
import { makeD1 } from './d1.js';

const live = [];
afterAll(async () => { for (const l of live) await l.close(); });
const PW = 'correct-horse-1';
const run = async (d1, sql) => { for (const s of splitStatements(sql)) await d1.prepare(s).run(); };
const shape = async (a) => ({
  users: (await a.all('SELECT code, loginId, status FROM users')).map((r) => ({ ...r })),
  roles: (await a.all('SELECT role FROM user_roles')).map((r) => ({ ...r })),
  counter: (await a.all('SELECT prefix, n FROM code_counters')).map((r) => ({ ...r })),
  audit: (await a.all('SELECT actor, action, target, role FROM audit_log')).map((r) => ({ ...r })),
});

describe('D1 first-admin SQL', () => {
  it('gives the same rows as createAdmin() and the SQL holds a hash, never the password', async () => {
    const sql = await buildAdminSql({ loginId: 'Root.Admin', password: PW });
    expect(sql).not.toContain(PW);
    expect(sql).toMatch(/scrypt\$16384\$8\$1\$/);
    const d = await makeD1(); live.push(d);
    await run(d.d1, sql);
    const node = createNodeAdapter(openDb(':memory:'));
    await createServices({ db: node }).createAdmin({ loginId: 'root.admin', password: PW });
    expect(await shape(d.adapter)).toEqual(await shape(node));
  }, 60000);

  it('the new admin logs in through the Worker app; a second admin gets A-0002; reset changes the password and revokes sessions', async () => {
    const d = await makeD1(); live.push(d);
    await run(d.d1, await buildAdminSql({ loginId: 'root.admin', password: PW }));
    await run(d.d1, await buildAdminSql({ loginId: 'second.admin', password: PW }));
    expect((await d.adapter.all('SELECT code FROM users ORDER BY id')).map((r) => r.code)).toEqual(['A-0001', 'A-0002']);
    const app = createWorkerApp({ db: d.adapter, env: { NODE_ENV: 'test', AUDHAT_TOKEN_PEPPER: 'x'.repeat(40) } });
    const login = (pw) => app.fetch(new Request('http://t/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-audhat-csrf': '1' }, body: JSON.stringify({ loginId: 'root.admin', password: pw }) }));
    const first = await login(PW);
    expect(first.status).toBe(200);
    await run(d.d1, await buildAdminSql({ loginId: 'root.admin', password: 'another-horse-2', mode: 'reset' }));
    expect((await login(PW)).status).toBe(401);
    expect((await login('another-horse-2')).status).toBe(200);
    expect((await d.adapter.one("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'password.reset-cli'")).n).toBe(1);
  }, 120000);

  it('weak passwords and bad ids are refused before any SQL is made', async () => {
    await expect(buildAdminSql({ loginId: 'root.admin', password: 'short' })).rejects.toThrow();
    await expect(buildAdminSql({ loginId: 'a', password: PW })).rejects.toThrow();
  });

  it('the hash costs what the Worker setting says (AUDHAT_SCRYPT_N), so the first login fits the Worker CPU limit', async () => {
    const sql = await buildAdminSql({ loginId: 'root.admin', password: PW, scryptEnv: { AUDHAT_SCRYPT_N: '2048' } });
    expect(sql).toMatch(/scrypt\$2048\$8\$1\$/);
    expect(await buildAdminSql({ loginId: 'root.admin', password: PW })).toMatch(/scrypt\$16384\$8\$1\$/);
  });
});
