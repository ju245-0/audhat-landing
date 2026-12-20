// @vitest-environment node
// How many D1 rows one request reads and writes (the free plan allows 5,000,000 reads and 100,000 writes a day). Counted from the `meta` D1 returns for every statement,
// in the local emulator (same SQLite engine). To be compared with the real dashboard after deploy ("배포 후 대조 필요"). Writes include index entries, as D1 bills them.
import { afterAll, describe, expect, it } from 'vitest';
import { createD1Adapter } from '../../worker/d1Adapter.js';
import { createWorkerApp } from '../../worker/app.js';
import { rec, SETTINGS } from '../server/helpers.js';
import { buildAdminSql } from '../../tools/d1/adminSql.js';
import { splitStatements } from '../../tools/d1/buildMigrations.js';
import { makeD1 } from './d1.js';

const PW = 'correct-horse-1';
const live = [];
afterAll(async () => { for (const l of live) await l.close(); });
export const TABLE = [];

describe('D1 rows per request', () => {
  it('counts the main screens and keeps them under agreed ceilings', async () => {
    const d = await makeD1(); live.push(d);
    let acc = { rowsRead: 0, rowsWritten: 0, statements: 0 };
    const adapter = createD1Adapter(d.d1, { onMeta: (m) => { acc.rowsRead += m.rowsRead; acc.rowsWritten += m.rowsWritten; acc.statements += 1; } });
    for (const s of splitStatements(await buildAdminSql({ loginId: 'root.admin', password: PW }))) await d.d1.prepare(s).run();
    const app = createWorkerApp({ db: adapter, env: { NODE_ENV: 'test', AUDHAT_TOKEN_PEPPER: 'x'.repeat(40) } });
    const jar = () => { let cookie = null; let mode = null; return { async call(method, path, body, headers = {}) {
      acc = { rowsRead: 0, rowsWritten: 0, statements: 0 };
      const res = await app.fetch(new Request(`http://t${path}`, { method, headers: { 'x-audhat-csrf': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie: `audhat_sid=${cookie}` } : {}), ...(mode ? { 'x-audhat-mode': mode } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined }));
      for (const c of res.headers.getSetCookie()) { const m = /^audhat_sid=([^;]*)/.exec(c); if (m) cookie = m[1] || null; }
      const text = await res.text(); const used = { ...acc };
      return { status: res.status, body: text ? JSON.parse(text) : null, used };
    }, as(m) { mode = m; return this; } }; };
    const note = (label, r) => { TABLE.push({ label, status: r.status, reads: r.used.rowsRead, writes: r.used.rowsWritten, statements: r.used.statements }); return r; };

    const admin = jar();
    expect(note('login (success, admin)', await admin.call('POST', '/auth/login', { loginId: 'root.admin', password: PW })).status).toBe(200);
    expect(note('login (wrong password)', await jar().call('POST', '/auth/login', { loginId: 'root.admin', password: 'wrong-wrong-1' })).status).toBe(401);
    expect(note('login (unknown id)', await jar().call('POST', '/auth/login', { loginId: 'nobody.here', password: 'wrong-wrong-1' })).status).toBe(401);
    note('GET /me (every screen start)', await admin.call('GET', '/me'));
    const made = (await admin.call('POST', '/experts', {})); note('admin: create expert', made);
    const expert = jar();
    note('activate (expert)', await expert.call('POST', '/auth/activate', { code: made.body.activationCode, loginId: 'expert.one', password: PW }));
    await expert.call('POST', '/auth/login', { loginId: 'expert.one', password: PW });
    const issued = note('issue client (+ caregiver code)', await expert.as('issuer').call('POST', '/clients', {}));
    const kid = jar();
    note('activate (client, with name)', await kid.call('POST', '/auth/activate', { code: issued.body.client.activationCode, loginId: 'kid.one', password: PW, name: '가상', birthDate: '2000-01-01' }));
    await kid.call('POST', '/auth/login', { loginId: 'kid.one', password: PW });
    note('upload record (new)', await kid.call('POST', '/records', { record: rec('R-1') }));
    note('upload record (same one again)', await kid.call('POST', '/records', { record: rec('R-1') }));
    let big = rec('R-big'); big = { ...big, data: { units: Array.from({ length: 120 }, (_, i) => ({ id: `u${i}`, tags: ['HIT'], measures: { rt_ms: 400 + i }, attrs: {} })) } };
    note('upload record (120 trials)', await kid.call('POST', '/records', { record: big }));
    note('my records (1 day, 3 records)', await kid.call('GET', '/my/records'));
    note('my settings', await kid.call('GET', '/my/settings'));
    note('my plan', await kid.call('GET', '/my/plan'));
    const designer = expert.as('designer');
    note('save settings version (designer)', await designer.call('POST', '/settings/versions', { document: SETTINGS(10) }));
    note('save settings version (2nd)', await designer.call('POST', '/settings/versions', { document: SETTINGS(11) }));
    note('use settings version 2', await designer.call('POST', '/settings/versions/2/activate'));
    note('logout', await kid.call('POST', '/auth/logout', {}));

    const by = Object.fromEntries(TABLE.map((t) => [t.label, t]));
    console.log(`\nD1 rows per request (local emulator)\n${'request'.padEnd(40)}reads  writes  statements\n${TABLE.map((t) => `${t.label.padEnd(40)}${String(t.reads).padStart(5)}  ${String(t.writes).padStart(6)}  ${String(t.statements).padStart(10)}`).join('\n')}`);
    // ceilings = measured value + room; a code change that makes a screen much more expensive fails here
    expect(by['upload record (new)'].writes).toBeLessThan(25);
    expect(by['upload record (same one again)'].writes).toBe(0);
    expect(by['login (success, admin)'].writes).toBeLessThan(25);
    expect(by['GET /me (every screen start)'].writes).toBe(0);
    expect(by['save settings version (designer)'].writes).toBeLessThan(25);
  }, 180000);
});
