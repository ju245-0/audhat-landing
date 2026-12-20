// Counselor redesign, stage 2: append-only consultation records (consult date + three memo fields). The clock of the test server is 2026-12-03 18:00 KST.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });
const url = (code = w.S1.code) => `/subjects/${code}/consultations`;
const memo = (over = {}) => ({ consultDate: '2026-12-01', story: '이야기', opinion: '소견', prescription: '처방', ...over });
const audit = () => JSON.stringify(w.s.db.prepare('SELECT actor, action, target, role FROM audit_log ORDER BY id').all());

describe('access (default deny)', () => {
  it('a linked counselor writes and reads; the admin only reads; everyone else is refused', async () => {
    expect((await w.C1.c.post(url(), memo())).status).toBe(201);
    expect((await w.C1.c.get(url())).status).toBe(200);
    expect((await w.A.c.get(url())).status).toBe(200);
    expect((await w.A.c.post(url(), memo())).status).toBe(403); // the admin reads, never writes
    for (const who of ['C2', 'D1', 'D2', 'S1', 'S2']) { expect((await w[who].c.get(url())).status, `get ${who}`).toBe(403); expect((await w[who].c.post(url(), memo({ story: 'x' }))).status, `post ${who}`).toBe(403); }
    expect((await w.anon.c.get(url())).status).toBe(401); expect((await w.anon.c.post(url(), memo())).status).toBe(401);
    expect((await w.C1.c.get(url(w.S2.code))).status).toBe(403); // a counselor linked to somebody else's participant
    expect((await w.C1.c.post(url(w.S2.code), memo())).status).toBe(403);
  });
});

describe('append-only versions', () => {
  it('every changed save is a NEW version; the latest version of a date is the current content; identical content stores nothing; nothing is deleted', async () => {
    const before = (await w.C1.c.get(url())).body.versions.length;
    const a = await w.C1.c.post(url(), memo({ consultDate: '2026-11-20', story: 'v1' }));
    const b = await w.C1.c.post(url(), memo({ consultDate: '2026-11-20', story: 'v2' }));
    const same = await w.C1.c.post(url(), memo({ consultDate: '2026-11-20', story: 'v2' }));
    expect([a.body.version, b.body.version]).toEqual([1, 2]); expect(a.body.id).not.toBe(b.body.id);
    expect(same.body.saved).toBe(false); expect(same.body.id).toBe(b.body.id);
    const r = (await w.C1.c.get(url())).body;
    expect(r.versions.length).toBe(before + 2);
    expect(r.current.find((x) => x.consultDate === '2026-11-20').memo.story).toBe('v2');
    expect(r.versions.filter((x) => x.consultDate === '2026-11-20').map((x) => x.memo.story)).toEqual(['v1', 'v2']);
    expect(b.body.authorCode).toBe(w.C1.code); expect(b.body.savedAt).toBeTruthy();
  });
  it('the database refuses UPDATE and DELETE of a saved version', () => {
    expect(() => w.s.db.prepare("UPDATE consultations SET story = 'x'").run()).toThrow(/immutable/);
    expect(() => w.s.db.prepare('DELETE FROM consultations').run()).toThrow(/immutable/);
  });
});

describe('limits and validation', () => {
  it('each memo field takes 5000 characters, not 5001; the date must be a real YYYY-MM-DD date', async () => {
    expect((await w.C1.c.post(url(), memo({ consultDate: '2026-10-01', story: 'ㄱ'.repeat(5000) }))).status).toBe(201);
    expect((await w.C1.c.post(url(), memo({ consultDate: '2026-10-02', opinion: 'ㄱ'.repeat(5001) }))).status).toBe(422);
    for (const consultDate of ['2026-13-01', '2026-02-30', '12/01/2026', '']) expect((await w.C1.c.post(url(), memo({ consultDate }))).status, consultDate).toBe(422);
  });
});

describe('the last consultation date in the list, and the audit log', () => {
  it('= the latest consult date on or before today (a future date does not count); only people who may read it get it', async () => {
    await w.C1.c.post(url(), memo({ consultDate: '2026-12-03' })); // today (KST)
    await w.C1.c.post(url(), memo({ consultDate: '2026-12-20', story: 'future' })); // later
    const row = (await w.C1.c.get('/subjects')).body.subjects.find((s) => s.code === w.S1.code);
    expect(row.lastConsultDate).toBe('2026-12-03');
    const forD1 = (await w.D1.c.get('/subjects')).body.subjects.find((s) => s.code === w.S1.code);
    expect('lastConsultDate' in forD1).toBe(false);
  });
  it('is audited by account code only: no memo text and no date text', async () => {
    const text = audit();
    expect(text).toContain('consult.save'); expect(text).toContain('consult.read');
    expect(text).not.toContain('이야기'); expect(text).not.toContain('2026-11-20');
  });
});
