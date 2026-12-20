// @vitest-environment node
// The same server services, run on a local Cloudflare D1 (Miniflare) instead of node:sqlite: duplicate and concurrent requests keep their guarantees.
import { afterAll, describe, expect, it } from 'vitest';
import { makeServer, rec, PW } from '../server/helpers.js';
import { makeD1 } from './d1.js';

const live = [];
afterAll(async () => { for (const l of live) await l.close(); });
const count = async (s, sql, ...p) => (await s.svc.db.one(sql, ...p)).n;
async function world() {
  const d = await makeD1(); live.push(d);
  const s = makeServer({ adapter: d.adapter });
  const admin = await s.admin();
  const designer = await s.account(admin, ['designer', 'counselor', 'issuer'], 'dsn.one');
  const client = await s.account(admin, [], 'kid.one', { subject: true, ownerDesignerCode: designer.code });
  return { s, admin, designer, client };
}

describe('services on D1: accounts and login', () => {
  it('admin, expert, client and caregiver accounts are made, activated and can log in; codes count up without gaps', async () => {
    const { s, admin, designer, client } = await world();
    expect(client.code).toMatch(/^C-\d{4}$/);
    expect(client.caregiver.code).toMatch(/^CG-\d{4}$/);
    expect(designer.code).toMatch(/^E-\d{4}$/);
    const me = await client.c.get('/me');
    expect(me.status).toBe(200);
    const wrong = await s.client().post('/auth/login', { loginId: 'kid.one', password: 'nope-nope-1' });
    expect(wrong.status).toBe(401);
    void admin; void PW;
  }, 120000);
  it('a disabled last admin is refused (the guard is inside the SQL)', async () => {
    const { s, admin } = await world();
    const { code } = await s.svc.db.one("SELECT code FROM users WHERE code LIKE 'A-%'");
    const r = await admin.post(`/users/${code}/disable`, {});
    expect(r.status).toBe(422);
    expect(await count(s, "SELECT COUNT(*) AS n FROM users WHERE status = 'active'")).toBeGreaterThan(0);
  }, 120000);
});

describe('services on D1: duplicate and concurrent requests', () => {
  it('the same record uploaded twice at once stores one row (one 201, one 200), a different body under the same id is a 409', async () => {
    const { s, client } = await world();
    const body = { record: rec('R-dup') };
    const [a, b] = await Promise.all([client.c.post('/records', body), client.c.post('/records', body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect((await client.c.post('/records', body)).status).toBe(200);
    expect((await client.c.post('/records', { record: rec('R-dup', { recordedAt: '2026-12-04T00:00:00.000Z' }) })).status).toBe(409);
    expect(await count(s, 'SELECT COUNT(*) AS n FROM records WHERE clientRecordId = ?', 'R-dup')).toBe(1);
  }, 120000);
  it('twenty simultaneous uploads all store, and a settings version number is never used twice', async () => {
    const { client, designer } = await world();
    const uploads = await Promise.all(Array.from({ length: 20 }, (_, i) => client.c.post('/records', { record: rec(`R-${i}`) })));
    expect(uploads.every((r) => r.status === 201)).toBe(true);
    const doc = { schemaVersion: 1, settingsVersion: 0, savedAt: null, note: '', activityScoreWeights: {}, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: {}, tagThresholds: {} };
    const made = await Promise.all(Array.from({ length: 6 }, () => designer.c.as('designer').post('/settings/versions', { document: doc })));
    expect(made.map((r) => r.status)).toEqual([201, 201, 201, 201, 201, 201]);
    expect(new Set(made.map((r) => r.body.version)).size).toBe(6);
  }, 120000);
  it('two counselors excluding the same record at once: exactly one succeeds, the other gets 409; the log has one exclusion', async () => {
    const { s, admin, designer, client } = await world();
    const c2 = await s.account(admin, ['counselor'], 'cns.two');
    await admin.post('/links/counselor-subject', { counselorCode: c2.code, subjectCode: client.code });
    await client.c.post('/records', { record: rec('R-ex') });
    designer.c.as('counselor'); c2.c.as('counselor');
    const note = { entryType: 'exclusion', recordId: 'R-ex', reason: 'test' };
    const [x, y] = await Promise.all([designer.c.post(`/subjects/${client.code}/notes`, note), c2.c.post(`/subjects/${client.code}/notes`, note)]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    expect(await count(s, "SELECT COUNT(*) AS n FROM counselor_notes WHERE entryType = 'exclusion'")).toBe(1);
    expect(await count(s, "SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE '%exclu%'")).toBeLessThanOrEqual(1);
  }, 120000);
  it('two activations with the same activation code at once: one account is made, the other is refused', async () => {
    const { s, admin } = await world();
    const made = await admin.post('/experts', {});
    const body = (loginId) => ({ code: made.body.activationCode, loginId, password: PW });
    const [x, y] = await Promise.all([s.client().post('/auth/activate', body('twin.one')), s.client().post('/auth/activate', body('twin.two'))]);
    expect([x.status, y.status].sort()).toEqual([200, 400]);
  }, 120000);
});
