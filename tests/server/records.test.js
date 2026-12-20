// Uploads (idempotency, conflict, validation), disclosure, notes (append-only), audit, and "no loginId / no secrets" in what leaves the server.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { rec } from './helpers.js';

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });
const audit = () => w.s.db.prepare('SELECT actor, action, target FROM audit_log ORDER BY id').all();

describe('upload', () => {
  it('first upload stores (201); same id + same content returns the stored record (200); same id + other content is 409', async () => {
    const first = await w.S1.c.post('/records', { record: rec('dup-1') });
    expect(first.status).toBe(201); expect(first.body.stored).toBe(true);
    const again = await w.S1.c.post('/records', { record: rec('dup-1') });
    expect(again.status).toBe(200); expect(again.body).toMatchObject({ stored: false, contentHash: first.body.contentHash, uploadedAt: first.body.uploadedAt });
    const changed = rec('dup-1'); changed.data.units[0].tags = ['LAT'];
    expect((await w.S1.c.post('/records', { record: changed })).status).toBe(409);
    expect(w.s.db.prepare("SELECT COUNT(*) AS n FROM records WHERE clientRecordId = 'dup-1'").get().n).toBe(1);
  });
  it('key order does not matter for the content hash; the same id under another subject is a separate record', async () => {
    const a = rec('key-order'); const b = { ...rec('key-order') }; b.data = { units: b.data.units }; const reordered = Object.fromEntries(Object.entries(b).reverse());
    expect((await w.S2.c.post('/records', { record: a })).status).toBe(201);
    expect((await w.S2.c.post('/records', { record: reordered })).status).toBe(200);
    expect((await w.S3.c.post('/records', { record: a })).status).toBe(201);
  });
  it('invalid records are 422 and nothing is stored', async () => {
    const before = w.s.db.prepare('SELECT COUNT(*) AS n FROM records').get().n;
    const bads = [rec('bad-1', { activityId: '' }), rec('bad-2', { recordedAt: 'yesterday' }), rec('bad-3', { data: { score: 90, units: [] } }), rec('bad-4', { mode: 'weird' }), { ...rec('bad-5'), id: undefined }, rec('bad-6', { completedTrials: -1 })];
    for (const r of bads) expect((await w.S1.c.post('/records', { record: JSON.parse(JSON.stringify(r)) })).status, JSON.stringify(r).slice(0, 60)).toBe(422);
    expect((await w.S1.c.post('/records', { record: 'text' })).status).toBe(422);
    expect(w.s.db.prepare('SELECT COUNT(*) AS n FROM records').get().n).toBe(before);
  });
  it('the stored userId is the account code (a client-supplied id is ignored); uploadedUnderSettings is informational', async () => {
    await w.S1.c.post('/records', { record: rec('who-1', { userId: 'someone-else' }) });
    const r = (await w.A.c.get(`/subjects/${w.S1.code}/records`)).body.records.find((x) => x.clientRecordId === 'who-1');
    expect(r.record.userId).toBe(w.S1.code);
    expect(r.uploadedUnderSettings).toMatchObject({ ownerType: 'CONFIG' });
  });
  it('a request body over the size limit is refused', async () => {
    const big = rec('big-1'); big.data.blob = 'x'.repeat(2.5 * 1024 * 1024);
    expect((await w.S1.c.post('/records', { record: big })).status).toBe(413);
  });
});

describe('result disclosure', () => {
  it('hidden by default; the owner designer or admin turns it on and off (audited); others cannot', async () => {
    expect((await w.D2.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: true })).status).toBe(403);
    expect((await w.S1.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: true })).status).toBe(403);
    expect((await w.C1.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: true })).status).toBe(403);
    expect((await w.D1.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: true })).status).toBe(200);
    expect((await w.S1.c.get('/my/results')).status).toBe(404); // the legacy endpoint is gone
    expect((await w.A.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: false })).status).toBe(200);
    const a = audit().filter((x) => x.action.startsWith('disclosure'));
    expect(a).toEqual([{ actor: w.D1.code, action: 'disclosure.on', target: w.S1.code }, { actor: w.A.c ? 'A-0001' : '', action: 'disclosure.off', target: w.S1.code }]);
  });
});

describe('notes are append-only', () => {
  it('a correction adds a row and never overwrites; only the author corrects; unlinking blocks', async () => {
    const n1 = await w.C1.c.post(`/subjects/${w.S1.code}/notes`, { text: 'original note' });
    expect(n1.status).toBe(201);
    const fix = await w.C1.c.post(`/notes/${n1.body.id}/correct`, { text: 'corrected note' });
    expect(fix.status).toBe(201); expect(fix.body.correctionOf).toBe(n1.body.id);
    const rows = w.s.db.prepare('SELECT id, text, correctionOf FROM counselor_notes WHERE id IN (?, ?) ORDER BY id').all(n1.body.id, fix.body.id);
    expect(rows).toEqual([{ id: n1.body.id, text: 'original note', correctionOf: null }, { id: fix.body.id, text: 'corrected note', correctionOf: n1.body.id }]);
    expect((await w.C2.c.post(`/notes/${n1.body.id}/correct`, { text: 'hijack' })).status).toBe(403);
    expect((await w.M.c.post(`/notes/${n1.body.id}/correct`, { text: 'hijack' })).status).toBe(403);
    expect((await w.C1.c.post('/notes/999999/correct', { text: 'x' })).status).toBe(403);
    const list = (await w.C1.c.get(`/subjects/${w.S1.code}/notes`)).body.notes;
    expect(list.map((n) => n.text)).toContain('original note'); expect(list.map((n) => n.text)).toContain('corrected note');
    await w.A.c.del(`/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code });
    expect((await w.C1.c.post(`/notes/${n1.body.id}/correct`, { text: 'after unlink' })).status).toBe(403);
    expect((await w.C1.c.get(`/subjects/${w.S1.code}/notes`)).status).toBe(403);
    await w.A.c.post(`/subjects/${w.S1.code}/counselors`, { counselorCode: w.C1.code });
  });
});

describe('audit and leaks', () => {
  it('record reads by counselors and designers are audited with codes; logins and account changes too', async () => {
    await w.C1.c.get(`/subjects/${w.S1.code}/records`); await w.D1.c.get(`/subjects/${w.S1.code}/records`);
    await w.D2.c.get(`/subjects/${w.S1.code}/records`); // refused: not audited as a read
    const rows = audit();
    expect(rows).toContainEqual({ actor: w.C1.code, action: 'records.read', target: w.S1.code });
    expect(rows).toContainEqual({ actor: w.D1.code, action: 'records.read', target: w.S1.code });
    expect(rows.filter((r) => r.actor === w.D2.code && r.action === 'records.read' && r.target === w.S1.code)).toEqual([]);
    for (const a of ['login.success', 'account.create', 'account.activate', 'link.add']) expect(rows.some((r) => r.action === a), a).toBe(true);
  });
  it('failed logins never write the typed loginId anywhere', async () => {
    await w.anon.c.post('/auth/login', { loginId: 'typed.by.attacker', password: 'whatever-1' });
    await w.anon.c.post('/auth/login', { loginId: 'designer.one', password: 'wrong-pass-x1' });
    expect(JSON.stringify(audit())).not.toContain('typed.by.attacker');
  });
  it('the loginId is in no record, no audit row and no research response; only /me and admin /users show it', async () => {
    const ids = ['designer.one', 'designer.two', 'counselor.one', 'counselor.two', 'multi.role', 'subject.one', 'subject.two', 'subject.three', 'root.admin'];
    const research = JSON.stringify([w.s.db.prepare('SELECT * FROM records').all(), w.s.db.prepare('SELECT * FROM audit_log').all(), w.s.db.prepare('SELECT * FROM counselor_notes').all(), w.s.db.prepare('SELECT * FROM settings_versions').all()]);
    for (const id of ids) expect(research, id).not.toContain(id);
    const responses = [];
    for (const [actor, url] of [[w.A, `/subjects/${w.S1.code}/records`], [w.D1, '/subjects'], [w.C1, `/subjects/${w.S1.code}/records`], [w.M, '/subjects'], [w.D1, `/subjects/${w.S1.code}/records`], [w.C1, `/subjects/${w.S1.code}/notes`]]) responses.push(JSON.stringify((await actor.c.get(url)).body));
    for (const id of ids) for (const r of responses) expect(r, id).not.toContain(id);
    expect((await w.S1.c.get('/me')).body.loginId).toBe('subject.one'); // the owner sees own id
    expect(JSON.stringify((await w.D1.c.get('/me')).body)).not.toContain('subject.one');
  });
  it('responses never carry hashes or secrets', async () => {
    const bodies = [];
    for (const [actor, url] of [[w.A, '/users'], [w.A, '/me'], [w.D1, '/settings/versions'], [w.S1, '/me'], [w.D1, '/settings/resolved']]) bodies.push(JSON.stringify((await actor.c.get(url)).body));
    for (const b of bodies) { expect(b).not.toMatch(/passwordHash|tokenHash|scrypt\$|failedAttempts|lockedUntil/); }
    const err = await w.S1.c.get('/subjects'); expect(JSON.stringify(err.body)).not.toMatch(/server[\\/]|node_modules|\.js:/);
  });
  it('no audio and no derived scores are stored with records', () => {
    const raws = w.s.db.prepare('SELECT raw FROM records').all().map((r) => r.raw).join('\n');
    expect(raws).not.toMatch(/"(audio|activityScore|elementScore)"/);
  });
});

describe('B1 additions: /my/records, /my/settings', () => {
  it('a subject reads own raw records regardless of disclosure; never another subject\'s; staff cannot use it', async () => {
    const mine = await w.S1.c.get('/my/records');
    expect(mine.status).toBe(200);
    expect(mine.body.records.length).toBeGreaterThan(0);
    expect(mine.body.records.every((r) => r.record.userId === w.S1.code)).toBe(true);
    expect(JSON.stringify(mine.body)).not.toMatch(/"results"|activityScore|elements/); // raw only, no scores
    await w.A.c.put(`/subjects/${w.S1.code}/disclosure`, { resultDisclosure: false });
    expect((await w.S1.c.get('/my/records')).status).toBe(200);
    const other = (await w.S2.c.get('/my/records')).body.records.map((r) => r.clientRecordId);
    expect(mine.body.records.map((r) => r.clientRecordId).filter((id) => other.includes(id) && id === 'u2')).toEqual([]);
    for (const a of [w.A, w.D1, w.C1, w.M, w.anon]) expect((await a.c.get('/my/records')).status).toBe(a === w.anon ? 401 : 403);
  });
  it('/my/settings returns the resolved document and settingsUsed (no internal ids); staff are refused', async () => {
    const r = await w.S1.c.get('/my/settings');
    expect(r.status).toBe(200);
    expect(r.body.settingsUsed).toMatchObject({ ownerType: expect.stringMatching(/DESIGNER|SYSTEM|CONFIG/) });
    if (r.body.settingsUsed.ownerType === 'DESIGNER') expect(r.body.settingsUsed.ownerId).toBe(w.D1.code);
    expect((await w.D1.c.get('/my/settings')).status).toBe(403);
    expect((await w.anon.c.get('/my/settings')).status).toBe(401);
  });
  it('GET /subjects tells designers and admins which settings each subject uses', async () => {
    const list = (await w.D1.c.get('/subjects')).body.subjects;
    expect(list.find((x) => x.code === w.S1.code).settingsSource).toHaveProperty('ownerType');
  });
});

describe('B1: enable', () => {
  it('admin re-enables a disabled account (sessions stay revoked, audited); others cannot; enabled accounts give 409', async () => {
    const spare = await w.s.account(w.A.c, ['counselor'], 'enable.me');
    await w.A.c.post(`/users/${spare.code}/disable`, {});
    expect((await spare.c.get('/me')).status).toBe(401);
    for (const a of [w.D1, w.C1, w.S1, w.M]) expect((await a.c.post(`/users/${spare.code}/enable`, {})).status).toBe(403);
    const on = await w.A.c.post(`/users/${spare.code}/enable`, {});
    expect(on.status).toBe(200); expect(on.body.status).toBe('active');
    expect((await spare.c.get('/me')).status).toBe(401); // the old session is still revoked
    expect((await w.s.client().post('/auth/login', { loginId: 'enable.me', password: 'correct-horse-1' })).status).toBe(200);
    expect((await w.A.c.post(`/users/${spare.code}/enable`, {})).status).toBe(409);
    expect(w.s.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'account.enable' AND target = ?").get(spare.code).n).toBe(1);
  });
});
