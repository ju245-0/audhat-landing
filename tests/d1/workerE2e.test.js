// @vitest-environment node
// The REAL built Worker (dist-worker/index.js, bundled by vite) running in workerd (Miniflare) with a local D1, static assets and the nodejs_compat flag:
// login, accounts, idempotent record upload, reading scores as a counselor, security headers on API and static answers.
import { mkdtempSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServices } from '../../server/services.js';
import { createWebCrypto } from '../../worker/webCrypto.js';
import { Miniflare } from 'miniflare';
import { makeD1 } from './d1.js';
import { workerFirstPatterns } from '../../tools/d1/buildStatic.js';
import { rec } from '../server/helpers.js';

const PEPPER = 'e2e-pepper-e2e-pepper-e2e-pepper-0123456789';
const PW = 'correct-horse-1';
let d; let mf; let assetsDir;
beforeAll(async () => {
  await build({ configFile: 'vite.worker.config.js', logLevel: 'silent' });
  const dir = mkdtempSync(join(tmpdir(), 'audhat-assets-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>AUDHAT test</title>');
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
  copyFileSync('public/_headers', join(dir, '_headers')); // what `npm run build` copies into dist
  assetsDir = dir;
  d = await makeD1({ scriptPath: 'dist-worker/index.js', compatibilityFlags: ['nodejs_compat'], compatibilityDate: '2025-05-01', bindings: { AUDHAT_TOKEN_PEPPER: PEPPER, NODE_ENV: 'production' }, assets: { directory: dir, binding: 'ASSETS', routerConfig: { has_user_worker: true, static_routing: { user_worker: workerFirstPatterns() } }, assetConfig: { not_found_handling: 'single-page-application' } } });
  mf = d.mf;
  // the first admin comes from a command (as on the Node server); the same pepper and password format as the Worker
  await createServices({ db: d.adapter, crypto: createWebCrypto(PEPPER) }).createAdmin({ loginId: 'root.admin', password: PW });
}, 180000);
afterAll(async () => { await d?.close(); });

const client = () => {
  let cookie = null; let mode = null;
  const call = async (method, path, payload, headers = {}) => {
    const res = await mf.dispatchFetch(`https://audhat.test${path}`, { method, headers: { 'x-audhat-csrf': '1', ...(payload !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie: `audhat_sid=${cookie}` } : {}), ...(mode ? { 'x-audhat-mode': mode } : {}), ...headers }, body: payload !== undefined ? JSON.stringify(payload) : undefined });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) { const m = /^audhat_sid=([^;]*)/.exec(c); if (m) cookie = m[1] || null; }
    const text = await res.text();
    let body = text; try { body = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, body, headers: res.headers, set };
  };
  return { call, as(m) { mode = m; return this; }, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b ?? {}) };
};

describe('built Worker in workerd + local D1', () => {
  it('serves /healthz, the SPA and static files, all with the security headers; a POST to a non-API path is refused', async () => {
    const c = client();
    expect((await c.get('/healthz')).body).toEqual({ ok: true });
    const home = await c.get('/');
    expect(home.status).toBe(200);
    expect(String(home.body)).toContain('AUDHAT test');
    expect(home.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(home.headers.get('cache-control')).toBe('no-store');
    expect(home.headers.get('x-frame-options')).toBe('DENY');
    const asset = await c.get('/assets/app.js');
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect((await c.get('/some/spa/route')).status).toBe(200);
    expect((await c.post('/nope', {})).status).toBe(405); // not an API path: Cloudflare's static service answers (the Node server says 404); nothing is stored either way
  }, 60000);

  it('login sets the session cookie (HttpOnly, SameSite=Strict, Secure, 12 h); a wrong password and a missing CSRF header are refused', async () => {
    const c = client();
    const bad = await c.post('/auth/login', { loginId: 'root.admin', password: 'wrong-wrong-1' });
    expect(bad.status).toBe(401);
    const noCsrf = await c.call('POST', '/auth/login', { loginId: 'root.admin', password: PW }, { 'x-audhat-csrf': '0' });
    expect(noCsrf.status).toBe(403);
    const ok = await c.post('/auth/login', { loginId: 'root.admin', password: PW });
    expect(ok.status).toBe(200);
    const cookie = ok.set.find((x) => x.startsWith('audhat_sid='));
    expect(cookie).toMatch(/HttpOnly/); expect(cookie).toMatch(/SameSite=Strict/); expect(cookie).toMatch(/Secure/); expect(cookie).toMatch(/Max-Age=43200/);
    expect((await c.get('/me')).status).toBe(200);
    expect((await client().get('/me')).status).toBe(401);
  }, 60000);

  it('accounts, idempotent upload and reading the score data as a linked counselor', async () => {
    const admin = client(); await admin.post('/auth/login', { loginId: 'root.admin', password: PW });
    const made = await admin.post('/experts', {});
    expect(made.status).toBe(201);
    const expert = client();
    expect((await expert.post('/auth/activate', { code: made.body.activationCode, loginId: 'expert.one', password: PW })).status).toBe(200);
    expect((await expert.post('/auth/login', { loginId: 'expert.one', password: PW })).status).toBe(200);
    expert.as('issuer');
    const issued = await expert.post('/clients', {});
    expect(issued.status).toBe(201);
    const kid = client();
    expect((await kid.post('/auth/activate', { code: issued.body.client.activationCode, loginId: 'kid.one', password: PW, name: '가상내담자', birthDate: '2000-01-01' })).status).toBe(200);
    expect((await kid.post('/auth/login', { loginId: 'kid.one', password: PW })).status).toBe(200);
    const body = { record: rec('R-e2e') };
    const [a, b] = await Promise.all([kid.call('POST', '/records', body), kid.call('POST', '/records', body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect((await kid.call('POST', '/records', { record: rec('R-e2e', { recordedAt: '2026-12-09T00:00:00.000Z' }) })).status).toBe(409);
    expect((await kid.get('/my/records')).body.records?.length ?? (await kid.get('/my/records')).body.length).toBe(1);
    expect((await admin.post('/links/counselor-subject', { counselorCode: made.body.code, subjectCode: issued.body.client.code })).status).toBe(201);
    expert.as('counselor');
    const read = await expert.get(`/subjects/${issued.body.client.code}/records`);
    expect(read.status).toBe(200);
    expect(JSON.stringify(read.body)).toContain('R-e2e');
    expect(JSON.stringify(read.body)).not.toContain('kid.one'); // never a login id
    expert.as('designer');
    expect((await expert.get(`/subjects/${issued.body.client.code}/profile`)).status).toBe(403); // designers cannot read names
  }, 120000);

  it('the per-IP limit is a D1 counter: the 31st login try from one address in a window is 429, another address is not', async () => {
    const c = client();
    const tryLogin = (ip) => c.call('POST', '/auth/login', { loginId: 'no.such.user', password: 'wrong-wrong-1' }, { 'cf-connecting-ip': ip });
    const seen = [];
    for (let i = 0; i < 31; i += 1) seen.push((await tryLogin('203.0.113.9')).status);
    expect(seen.at(-1)).toBe(429);
    expect(seen.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect((await tryLogin('203.0.113.10')).status).toBe(401);
  }, 180000);

  it('static files get the security headers from public/_headers (/assets/ may be cached), and the Worker is NOT started for them; only API paths reach it', async () => {
    const probe = new Miniflare({ modules: true, script: 'export default { fetch() { return new Response("WORKER"); } }', compatibilityDate: '2025-05-01', assets: { directory: assetsDir, binding: 'ASSETS', routerConfig: { has_user_worker: true, static_routing: { user_worker: workerFirstPatterns() } }, assetConfig: { not_found_handling: 'single-page-application', has_user_worker: true } } });
    try {
      const get = async (p) => { const r = await probe.dispatchFetch(`https://audhat.test${p}`); return { status: r.status, text: await r.text(), h: r.headers }; };
      for (const p of ['/', '/index.html', '/some/spa/route', '/assets/app.js']) {
        const r = await get(p);
        expect(r.text, p).not.toBe('WORKER');
        expect(r.status, p).toBe(200);
        expect(r.h.get('content-security-policy'), p).toContain("default-src 'self'");
        expect(r.h.get('x-content-type-options'), p).toBe('nosniff');
        expect(r.h.get('x-frame-options'), p).toBe('DENY');
        expect(r.h.get('referrer-policy'), p).toBe('no-referrer');
      }
      expect((await get('/')).h.get('cache-control')).toBe('no-store');
      expect((await get('/assets/app.js')).h.get('cache-control') ?? '').not.toContain('no-store');
      for (const p of ['/healthz', '/me', '/auth/login', '/subjects/C-0001/records', '/my/records', '/settings/versions']) expect((await get(p)).text, p).toBe('WORKER');
    } finally { await probe.dispose(); }
  }, 60000);

  it('the scheduled() entry (Cron Trigger) removes ended sessions and old codes', async () => {
    await d.adapter.run("INSERT INTO users(code, status, createdAt) VALUES ('E-9999', 'active', 't')");
    const { id } = await d.adapter.one("SELECT id FROM users WHERE code = 'E-9999'");
    await d.adapter.run("INSERT INTO sessions(userId, tokenHash, createdAt, expiresAt) VALUES (?, 'old-one', '2020-01-01T00:00:00.000Z', '2020-01-02T00:00:00.000Z')", id);
    const worker = await mf.getWorker();
    const r = await worker.scheduled({ cron: '17 3 * * *' });
    expect(r.outcome).toBe('ok');
    expect(await d.adapter.one("SELECT 1 AS x FROM sessions WHERE tokenHash = 'old-one'")).toBeNull();
    expect((await d.adapter.one('SELECT COUNT(*) AS n FROM sessions')).n).toBeGreaterThan(0); // the live logins stay
  }, 60000);
});
