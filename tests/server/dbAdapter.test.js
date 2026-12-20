// The async database adapter (node:sqlite implementation) and the services on top of it: the guarantees the D1 port must keep.
// These tests are written against the adapter contract (server/dbAdapter.js), so the same file can be pointed at the D1 adapter later (tests/d1/).
import { describe, expect, it } from 'vitest';
import { createNodeAdapter } from '../../server/dbAdapter.js';
import { openDb } from '../../server/db.js';
import { makeServer, rec, PW } from './helpers.js';

const fresh = () => { const raw = openDb(':memory:'); return { raw, db: createNodeAdapter(raw) }; };

describe('node:sqlite adapter contract', () => {
  it('one / all / run return rows, rows and { changes, lastInsertRowid }', async () => {
    const { db } = fresh();
    const r = await db.run("INSERT INTO code_counters(prefix, n) VALUES ('Z', 3)");
    expect(r.changes).toBe(1);
    expect(await db.one("SELECT n FROM code_counters WHERE prefix = 'Z'")).toEqual({ n: 3 });
    expect(await db.one("SELECT n FROM code_counters WHERE prefix = 'nope'")).toBeNull();
    expect((await db.all('SELECT prefix FROM code_counters')).map((x) => x.prefix)).toEqual(['Z']);
  });
  it('batch is all-or-nothing: a failing statement rolls the earlier ones back', async () => {
    const { db } = fresh();
    await db.run("INSERT INTO audit_log(actor, action, at) VALUES ('x', 'first', 't')");
    const before = (await db.one('SELECT COUNT(*) AS n FROM audit_log')).n;
    await expect(db.batch([
      { sql: "INSERT INTO audit_log(actor, action, at) VALUES ('x', 'second', 't')" },
      { sql: "UPDATE audit_log SET actor = 'hack' WHERE id = 1" }, // the append-only trigger aborts this one
    ])).rejects.toThrow(/immutable/);
    expect((await db.one('SELECT COUNT(*) AS n FROM audit_log')).n).toBe(before);
  });
  it('batch returns the rows of SELECT / RETURNING statements and changes() works across the statements of one batch', async () => {
    const { db } = fresh();
    const out = await db.batch([
      { sql: "INSERT INTO code_counters(prefix, n) VALUES (?, 1) ON CONFLICT(prefix) DO UPDATE SET n = n + 1 RETURNING n", params: ['Q'] },
      { sql: "INSERT INTO audit_log(actor, action, at) SELECT 'a', 'wrote', 't' WHERE changes() > 0" },
      { sql: 'SELECT COUNT(*) AS n FROM audit_log' },
    ]);
    expect(out[0].rows).toEqual([{ n: 1 }]);
    expect(out[1].changes).toBe(1);
    expect(out[2].rows).toEqual([{ n: 1 }]);
  });
  it('tx serializes concurrent transactions and rolls back on error', async () => {
    const { db } = fresh();
    await db.run("INSERT INTO code_counters(prefix, n) VALUES ('T', 0)");
    const bump = () => db.tx(async () => { const { n } = await db.one("SELECT n FROM code_counters WHERE prefix = 'T'"); await Promise.resolve(); await db.run("UPDATE code_counters SET n = ? WHERE prefix = 'T'", n + 1); });
    await Promise.all(Array.from({ length: 20 }, bump));
    expect((await db.one("SELECT n FROM code_counters WHERE prefix = 'T'")).n).toBe(20); // no lost update
    await expect(db.tx(async () => { await db.run("UPDATE code_counters SET n = 999 WHERE prefix = 'T'"); throw new Error('boom'); })).rejects.toThrow('boom');
    expect((await db.one("SELECT n FROM code_counters WHERE prefix = 'T'")).n).toBe(20);
  });
  it('a read outside a running transaction waits for it (it never sees or joins the half-finished work)', async () => {
    const { db } = fresh();
    await db.run("INSERT INTO code_counters(prefix, n) VALUES ('W', 1)");
    let release; const gate = new Promise((r) => { release = r; });
    const writer = db.tx(async () => { await db.run("UPDATE code_counters SET n = 2 WHERE prefix = 'W'"); await gate; throw new Error('abort'); });
    const reader = db.one("SELECT n FROM code_counters WHERE prefix = 'W'");
    release();
    await expect(writer).rejects.toThrow('abort');
    expect((await reader).n).toBe(1); // the rolled-back value, never 2
  });
});

describe('services on the adapter: duplicate and concurrent requests', () => {
  async function world() {
    const s = makeServer();
    const admin = await s.admin();
    const designer = await s.account(admin, ['designer', 'counselor', 'issuer'], 'dsn.one');
    const client = await s.account(admin, [], 'kid.one', { subject: true, ownerDesignerCode: designer.code });
    return { s, admin, designer, client };
  }
  it('the same record uploaded twice at once stores one row (one 201, one 200), a different body under the same id is a 409', async () => {
    const { s, client } = await world();
    const body = { record: rec('R-dup') };
    const [a, b] = await Promise.all([client.c.post('/records', body), client.c.post('/records', body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const again = await client.c.post('/records', body);
    expect(again.status).toBe(200);
    const other = await client.c.post('/records', { record: rec('R-dup', { recordedAt: '2026-12-04T00:00:00.000Z' }) });
    expect(other.status).toBe(409);
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM records WHERE clientRecordId = ?').get('R-dup').n).toBe(1);
  });
  it('twenty simultaneous uploads of twenty different records all store, and a settings version number is never used twice', async () => {
    const { s, client, designer } = await world();
    const uploads = await Promise.all(Array.from({ length: 20 }, (_, i) => client.c.post('/records', { record: rec(`R-${i}`) })));
    expect(uploads.every((r) => r.status === 201)).toBe(true);
    const doc = { schemaVersion: 1, settingsVersion: 0, savedAt: null, note: '', activityScoreWeights: {}, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: {}, tagThresholds: {} };
    const made = await Promise.all(Array.from({ length: 6 }, () => designer.c.as('designer').post('/settings/versions', { document: doc })));
    expect(made.map((r) => r.status)).toEqual([201, 201, 201, 201, 201, 201]);
    expect(new Set(made.map((r) => r.body.version)).size).toBe(6);
  });
  it('two counselors excluding the same record at once: exactly one succeeds, the other gets 409; the log has one exclusion', async () => {
    const { s, admin, designer, client } = await world();
    const c2 = await s.account(admin, ['counselor'], 'cns.two');
    await admin.post('/links/counselor-subject', { counselorCode: c2.code, subjectCode: client.code });
    await client.c.post('/records', { record: rec('R-ex') });
    designer.c.as('counselor'); c2.c.as('counselor');
    const note = { entryType: 'exclusion', recordId: 'R-ex', reason: 'test' };
    const [x, y] = await Promise.all([designer.c.post(`/subjects/${client.code}/notes`, note), c2.c.post(`/subjects/${client.code}/notes`, note)]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    expect(s.db.prepare("SELECT COUNT(*) AS n FROM counselor_notes WHERE entryType = 'exclusion'").get().n).toBe(1);
    void PW;
  });
  it('two activations with the same activation code at once: one account is made, the other is refused', async () => {
    const { s, admin } = await world();
    const made = await admin.post('/experts', {});
    const body = (loginId) => ({ code: made.body.activationCode, loginId, password: PW });
    const [x, y] = await Promise.all([s.client().post('/auth/activate', body('twin.one')), s.client().post('/auth/activate', body('twin.two'))]);
    expect([x.status, y.status].sort()).toEqual([200, 400]);
  });
});
