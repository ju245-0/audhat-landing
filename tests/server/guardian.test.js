// A guardian (caregiver account) gets COMPUTED FINAL RESULTS of its one linked client through ONE read route and nothing else: no raw records, no settings, no tags, no weights, no write.
// The route and service are the ones the Cloudflare Worker serves too (server/routes.js + server/services.js).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { rec } from './helpers.js';
import { TAG_DICTIONARY, tagsOf } from '../../src/designer/dictionary.js';

let w;
beforeAll(async () => {
  w = await buildWorld();
  await w.S1.c.post('/records', { record: rec('g-1', { recordedAt: '2026-12-01T01:00:00.000Z' }) });
  await w.S1.c.post('/records', { record: rec('g-2', { recordedAt: '2026-12-02T01:00:00.000Z' }) });
  await w.C1.c.post(`/subjects/${w.S1.code}/notes`, { text: '상담가 비공개 메모', entryType: 'note' }, { headers: { 'x-audhat-mode': 'counselor' } });
  await w.C1.c.post(`/subjects/${w.S1.code}/notes`, { entryType: 'exclusion', recordId: 'g-2', reason: '제외 사유 비공개' }, { headers: { 'x-audhat-mode': 'counselor' } });
}, 60000);
afterAll(async () => { await w?.s.close(); });
const bad = (r) => expect([401, 403, 404]).toContain(r.status);
const TAG_CODES = [...new Set(Object.keys(TAG_DICTIONARY).flatMap(tagsOf))];

describe('the guardian results route', () => {
  it('200 for its own client; the payload has days, final scores and outcomes only', async () => {
    const r = await w.CG1.c.get('/guardian/results');
    expect(r.status).toBe(200); expect(r.body.subject).toEqual({ code: w.S1.code }); expect(Array.isArray(r.body.days)).toBe(true);
  });
  it('the JSON carries no tag code, no weight / link / settings / tag field, no counselor memo, exclusion mark or reason', async () => {
    const text = JSON.stringify((await w.CG1.c.get('/guardian/results')).body);
    expect(TAG_CODES.length).toBeGreaterThan(20);
    for (const code of TAG_CODES) expect(text, `tag code ${code}`).not.toContain(`"${code}"`);
    expect(text).not.toMatch(/"(tags|weights?|links?|settings|settingsUsed|schemaVersion|activityScoreWeights|activityElementLinks|calcValueMaps|indicatorMaps|elementMaps|tagThresholds|settingsVersion)"/);
    expect(text).not.toMatch(/비공개|제외|exclusion/);
  });
  it('records the counselor excluded are not in it (the other days stay)', async () => {
    const days = (await w.CG1.c.get('/guardian/results')).body.days.flatMap((d) => d.activities.map((a) => a.activityId + d.day));
    expect(JSON.stringify(days)).not.toContain('2026-12-02');
  });
  it('the route is read-only and for caregivers only: other modes 403, a guest 401', async () => {
    for (const c of [w.S1.c, w.D1.c, w.A.c, w.anon.c]) bad(await c.get('/guardian/results'));
    bad(await w.C1.c.call('GET', '/guardian/results', undefined, { headers: { 'x-audhat-mode': 'counselor' } }));
  });
});

describe('a guardian cannot read raw records or settings, another client, memo, exclusions, profile or consultations', () => {
  it('raw records, settings and the subject list are closed, for its own client and for others', async () => {
    for (const s of [w.S1, w.S2, w.S3]) { bad(await w.CG1.c.get(`/subjects/${s.code}/raw-records`)); bad(await w.CG1.c.get(`/subjects/${s.code}/settings`)); }
    bad(await w.CG1.c.get('/subjects'));
  });
  it('notes (memo + exclusions), consultations, profile, scored records, plans, /my/*: 403', async () => {
    for (const path of ['notes', 'consultations', 'profile', 'records', 'plan', 'plan/versions']) bad(await w.CG1.c.get(`/subjects/${w.S1.code}/${path}`));
    for (const path of ['/clients', '/users', '/my/records', '/my/settings', '/my/plan', '/settings/resolved']) bad(await w.CG1.c.get(path));
  });
  it('another client\'s guardian gets only ITS client (no way to name a client in the request)', async () => {
    const other = await w.S1.caregiver.c.get('/guardian/results'); expect(other.body.subject.code).toBe(w.S1.code);
    expect(JSON.stringify((await w.CG1.c.get('/guardian/results')).body)).not.toContain(w.S2.code);
  });
});

describe('a guardian cannot write anything', () => {
  it('every write route answers 401 / 403 and nothing changes', async () => {
    const count = () => w.s.db.prepare('SELECT (SELECT COUNT(*) FROM records) r, (SELECT COUNT(*) FROM counselor_notes) n, (SELECT COUNT(*) FROM consultations) c, (SELECT COUNT(*) FROM users) u').get();
    const before = count(); const c = w.CG1.c; const code = w.S1.code;
    for (const r of [
      await c.post('/records', { record: rec('evil') }), await c.post(`/subjects/${code}/notes`, { text: 'x' }), await c.post(`/subjects/${code}/notes`, { entryType: 'exclusion', recordId: 'g-1', reason: 'x' }),
      await c.post(`/subjects/${code}/consultations`, { consultDate: '2026-12-02', story: 'x' }), await c.put(`/subjects/${code}/disclosure`, { resultDisclosure: true }),
      await c.post(`/subjects/${code}/plan/versions`, { document: {} }), await c.post('/clients', {}), await c.post('/experts', {}), await c.post(`/clients/${code}/disable`, {}),
      await c.put(`/subjects/${code}/profile`, { name: 'x', birthDate: '2000-01-01' }), await c.post('/settings/versions', { document: {} }), await c.post('/links/counselor-subject', { counselorCode: w.C1.code, subjectCode: code }),
      await c.post('/guardian/results', {}), await c.put('/guardian/results', {}),
    ]) bad(r);
    expect(count()).toEqual(before);
  });
});
