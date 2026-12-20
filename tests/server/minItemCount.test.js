// report.minItemCount is an ADDITIVE settings field: old documents (no field) are stored/read unchanged, new documents carry it, bad values are refused.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWorld } from './world.js';
import { SETTINGS } from './helpers.js';

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });

describe('minItemCount on the server', () => {
  it('an old document (without the field) is stored and read back exactly as saved; no migration is needed', async () => {
    const old = SETTINGS(10);
    expect(old.report?.minItemCount).toBeUndefined();
    const r = await w.D1.c.post('/settings/versions', { document: old, note: 'old shape' });
    expect(r.status).toBe(201);
    const back = await w.D1.c.get(`/settings/versions/${r.body.version}`);
    expect(back.body.document.report?.minItemCount).toBeUndefined(); // nothing was added to the stored version
    expect(back.body.document.activityScoreWeights).toEqual(old.activityScoreWeights);
  });
  it('a new document with minItemCount is accepted and read back; invalid values are refused with a message', async () => {
    const ok = await w.D1.c.post('/settings/versions', { document: { ...SETTINGS(10), report: { minItemCount: 12 } }, note: 'new' });
    expect(ok.status).toBe(201);
    expect((await w.D1.c.get(`/settings/versions/${ok.body.version}`)).body.document.report.minItemCount).toBe(12);
    for (const bad of [0, 201, 2.5, '10']) {
      const r = await w.D1.c.post('/settings/versions', { document: { ...SETTINGS(10), report: { minItemCount: bad } }, note: 'bad' });
      expect([400, 422]).toContain(r.status);
    }
  });
});
