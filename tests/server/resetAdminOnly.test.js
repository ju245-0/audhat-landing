// Roles plan step 3 (server side): only the admin issues reset / activation codes; a reset code lives 24 h, an activation code 7 days; using it ends every session.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INVITE_MS, RESET_MS } from '../../server/services.js';
import { PW } from './helpers.js';
import { buildWorld } from './world.js';

let w;
beforeAll(async () => { w = await buildWorld(); }, 60000);
afterAll(async () => { await w?.s.close(); });
const NEW_PW = 'brand-new-pass-9';

describe('who may issue a code', () => {
  it('experts: only the admin (an expert cannot reset an expert, nor through the client / caregiver routes)', async () => {
    for (const url of [`/users/${w.C1.code}/reset-code`, `/clients/${w.C1.code}/reset-code`, `/caregivers/${w.C1.code}/reset-code`]) {
      for (const who of ['D1', 'D2', 'M', 'C1', 'C2', 'S1', 'S2']) expect((await w[who].c.post(url)).status, `${who} ${url}`).toBe(403);
      for (const m of ['issuer', 'designer', 'counselor']) expect((await w.D1.c.call('POST', url, {}, { headers: { 'x-audhat-mode': m } })).status, `D1:${m} ${url}`).toBe(403);
      expect((await w.anon.c.post(url)).status).toBe(401);
    }
    expect((await w.A.c.post(`/users/${w.C1.code}/reset-code`)).status).toBe(200);
  });
  it('a client: the admin, and ONLY the owning expert in issuer mode; every other mode and expert is refused', async () => {
    const url = `/clients/${w.S1.code}/reset-code`;
    const asIssuer = (who) => w[who].c.call('POST', url, {}, { headers: { 'x-audhat-mode': 'issuer' } });
    for (const who of ['D2', 'M', 'C1', 'C2']) expect((await asIssuer(who)).status, who).toBe(403);
    for (const who of ['D1', 'M', 'C1', 'S1', 'S2']) for (const m of ['designer', 'counselor']) if (who !== 'S1' && who !== 'S2') expect((await w[who].c.call('POST', url, {}, { headers: { 'x-audhat-mode': m } })).status, `${who}:${m}`).toBe(403);
    for (const who of ['S1', 'S2']) expect((await w[who].c.post(url)).status, who).toBe(403);
    expect((await w.anon.c.post(url)).status).toBe(401);
    expect((await asIssuer('D1')).status).toBe(200);
    expect((await w.A.c.post(url)).status).toBe(200);
  });
  it('an admin account cannot be reset through the API (only the server command)', async () => {
    expect((await w.A.c.post(`/users/${w.A.code}/reset-code`)).status).toBe(403);
  });
});

describe('lifetimes and use', () => {
  it('a reset code is valid for 24 hours, an activation code for 7 days', async () => {
    const reset = await w.A.c.post(`/users/${w.S2.code}/reset-code`);
    expect(reset.body.purpose).toBe('reset');
    expect(Date.parse(reset.body.expiresAt) - w.s.clock.t).toBe(RESET_MS);
    const fresh = await w.D1.c.call('POST', '/clients', {}, { headers: { 'x-audhat-mode': 'issuer' } });
    expect(Date.parse(fresh.body.client.expiresAt) - w.s.clock.t).toBe(INVITE_MS);
    expect(Date.parse(fresh.body.caregiver.expiresAt) - w.s.clock.t).toBe(INVITE_MS);
    expect(RESET_MS).toBe(24 * 3600 * 1000); expect(INVITE_MS).toBe(7 * 24 * 3600 * 1000);
  });
  it('a reset code stops working after 24 hours; a newer code replaces the older one', async () => {
    const a = await w.A.c.post(`/users/${w.S2.code}/reset-code`);
    w.s.advance(RESET_MS + 1000);
    await w.A.c.post('/auth/login', { loginId: 'root.admin', password: PW }); // the admin session itself is only 12 h long
    expect((await w.anon.c.post('/auth/reset', { code: a.body.resetCode, password: NEW_PW })).status).toBe(400);
    const b = await w.A.c.post(`/users/${w.S2.code}/reset-code`);
    const c = await w.A.c.post(`/users/${w.S2.code}/reset-code`);
    expect((await w.anon.c.post('/auth/reset', { code: b.body.resetCode, password: NEW_PW })).status).toBe(400); // superseded
    expect((await w.anon.c.post('/auth/reset', { code: c.body.resetCode, password: NEW_PW })).status).toBe(200);
    expect((await w.anon.c.post('/auth/reset', { code: c.body.resetCode, password: NEW_PW })).status).toBe(400); // one use only
  });
  it('using the code ends every session and the new password works (the old one does not)', async () => {
    const before = await w.s.client('10.5.5.1').post('/auth/login', { loginId: 'subject.two', password: NEW_PW });
    expect(before.status).toBe(200); // the previous test already set NEW_PW
    const c = (await w.A.c.post(`/users/${w.S2.code}/reset-code`)).body.resetCode;
    const live = w.s.client('10.5.5.2'); await live.post('/auth/login', { loginId: 'subject.two', password: NEW_PW });
    expect((await live.get('/my/records')).status).toBe(200);
    expect((await w.anon.c.post('/auth/reset', { code: c, password: PW })).status).toBe(200);
    expect((await live.get('/my/records')).status).toBe(401);
    expect((await w.s.client('10.5.5.3').post('/auth/login', { loginId: 'subject.two', password: NEW_PW })).status).toBe(401);
    expect((await w.s.client('10.5.5.4').post('/auth/login', { loginId: 'subject.two', password: PW })).status).toBe(200);
  });
});
