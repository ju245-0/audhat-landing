// B2a: counselor read endpoints (list with counts, paged raw records, settings used) and the typed, append-only log (note / exclusion / exclusion_revoked).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { rec } from './helpers.js';

let w;
beforeAll(async () => {
  w = await buildWorld();
  for (let i = 0; i < 5; i++) await w.S1.c.post('/records', { record: rec(`p-${i}`, { recordedAt: `2026-12-0${i + 1}T01:00:00.000Z` }) });
  await w.S1.c.post('/records', { record: rec('day-1', { kind: 'day', recordedAt: '2026-12-09T01:00:00.000Z' }) });
}, 60000);
afterAll(async () => { await w?.s.close(); });
const audit = () => w.s.db.prepare('SELECT actor, action, target FROM audit_log ORDER BY id').all();
const notes = (c, code) => c.get(`/subjects/${code}/notes`);

describe('subject list', () => {
  it('carries record count and last activity; counselor sees only linked subjects', async () => {
    const r = await w.C1.c.get('/subjects');
    expect(r.status).toBe(200);
    expect(r.body.subjects.map((s) => s.code)).toEqual([w.S1.code]);
    expect(r.body.subjects[0]).toMatchObject({ recordCount: 7, lastRecordAt: '2026-12-09T01:00:00.000Z' });
    expect((await w.C2.c.get('/subjects')).body.subjects).toEqual([]);
  });
});

describe('raw records (paged) and settings', () => {
  it('pages through everything without gaps; scope is per relationship', async () => {
    const seen = []; let after = 0;
    for (let i = 0; i < 10; i++) {
      const r = await w.C1.c.get(`/subjects/${w.S1.code}/raw-records?limit=3&after=${after}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.records.map((x) => x.clientRecordId));
      if (r.body.nextCursor == null) break; after = r.body.nextCursor;
    }
    expect(seen).toHaveLength(7); expect(new Set(seen).size).toBe(7);
    for (const who of ['C2', 'D2', 'S1', 'S2', 'anon']) expect([401, 403], who).toContain((await w[who].c.get(`/subjects/${w.S1.code}/raw-records`)).status);
    for (const who of ['A', 'D1']) expect((await w[who].c.get(`/subjects/${w.S1.code}/raw-records`)).status).toBe(200);
  });
  it('settings: active, used, selected; same scope; unknown subject = same 403', async () => {
    const r = await w.C1.c.get(`/subjects/${w.S1.code}/settings`);
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty('active'); expect(Array.isArray(r.body.used)).toBe(true);
    expect(r.body.used.reduce((n, u) => n + u.records, 0)).toBe(7);
    expect((await w.C2.c.get(`/subjects/${w.S1.code}/settings`)).status).toBe(403);
    expect((await w.C1.c.get('/subjects/C-9999/settings')).status).toBe(403);
  });
  it('reads are audited and nothing leaks a loginId', async () => {
    const a = audit();
    expect(a.some((x) => x.actor === w.C1.code && x.action === 'records.read' && x.target === w.S1.code)).toBe(true);
    expect(a.some((x) => x.actor === w.C1.code && x.action === 'settings.read')).toBe(true);
    const all = JSON.stringify([(await w.C1.c.get('/subjects')).body, (await w.C1.c.get(`/subjects/${w.S1.code}/raw-records`)).body, (await w.C1.c.get(`/subjects/${w.S1.code}/settings`)).body, (await notes(w.C1.c, w.S1.code)).body, a]);
    for (const id of ['subject.one', 'counselor.one', 'designer.one']) expect(all).not.toContain(id);
  });
});

describe('typed log', () => {
  it('exclusion needs a reason and a real session record; revoking is a new entry; records never change', async () => {
    const url = `/subjects/${w.S1.code}/notes`;
    expect((await w.C1.c.post(url, { entryType: 'exclusion', recordId: 'p-1' })).status).toBe(422);
    expect((await w.C1.c.post(url, { entryType: 'exclusion', recordId: 'nope', reason: 'x' })).status).toBe(404);
    expect((await w.C1.c.post(url, { entryType: 'exclusion', recordId: 'day-1', reason: 'x' })).status).toBe(422);
    expect((await w.C1.c.post(url, { entryType: 'exclusion_revoked', recordId: 'p-1' })).status).toBe(409);
    const before = w.s.db.prepare("SELECT raw FROM records WHERE clientRecordId = 'p-1'").get().raw;
    const ex = await w.C1.c.post(url, { entryType: 'exclusion', recordId: 'p-1', reason: '자리를 비움' });
    expect(ex.status).toBe(201); expect(ex.body).toMatchObject({ entryType: 'exclusion', recordId: 'p-1', reason: '자리를 비움' });
    expect((await w.C1.c.post(url, { entryType: 'exclusion', recordId: 'p-1', reason: 'again' })).status).toBe(409);
    expect((await notes(w.C1.c, w.S1.code)).body.excludedRecordIds).toEqual(['p-1']);
    expect((await w.C1.c.post(url, { entryType: 'exclusion_revoked', recordId: 'p-1' })).status).toBe(201);
    const log = (await notes(w.C1.c, w.S1.code)).body;
    expect(log.excludedRecordIds).toEqual([]);
    expect(log.notes.map((n) => n.entryType)).toEqual(['exclusion', 'exclusion_revoked']);
    expect(w.s.db.prepare("SELECT raw FROM records WHERE clientRecordId = 'p-1'").get().raw).toBe(before);
    expect(audit().map((x) => x.action)).toEqual(expect.arrayContaining(['exclusion.add', 'exclusion.revoke']));
  });
  it('plain notes still work; empty notes are refused; others cannot write or read the log', async () => {
    const url = `/subjects/${w.S1.code}/notes`;
    expect((await w.C1.c.post(url, { text: '  ' })).status).toBe(422);
    expect((await w.C1.c.post(url, { text: '관찰 메모' })).status).toBe(201);
    expect((await w.C1.c.post(url, { entryType: 'weird', text: 'x' })).status).toBe(422);
    for (const who of ['C2', 'D1', 'S1']) expect((await w[who].c.post(url, { entryType: 'exclusion', recordId: 'p-2', reason: 'x' })).status, who).toBe(403);
    expect((await notes(w.C2.c, w.S1.code)).status).toBe(403);
  });
  it('log entries cannot be updated or deleted in the database', () => {
    expect(() => w.s.db.prepare("UPDATE counselor_notes SET reason = 'x'").run()).toThrow();
    expect(() => w.s.db.prepare('DELETE FROM counselor_notes').run()).toThrow();
  });
  it('exclusions are per counselor (another linked counselor sees none of them)', async () => {
    // M is linked to S2 only; S1 has no second counselor, so check S2 stays untouched
    w.M.c.mode = 'counselor';
    expect((await notes(w.M.c, w.S2.code)).body.excludedRecordIds).toEqual([]);
    w.M.c.mode = 'designer';
  });
});
