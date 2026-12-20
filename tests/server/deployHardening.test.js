// Deployment hardening: Secure cookie by default, startup guard for the pepper, /healthz, optional HSTS.
import { afterEach, describe, expect, it } from 'vitest';
import { isDevMode, startupProblem, hstsEnabled, MIN_PEPPER_LENGTH } from '../../server/config.js';
import { makeServer, PW } from './helpers.js';

let s;
afterEach(async () => { if (s) await s.close(); s = null; });

async function loginCookieHeader(env) {
  s = makeServer({ env });
  const admin = await s.admin('cookie.admin');
  void admin;
  const res = await s.client().call('POST', '/auth/login', { loginId: 'cookie.admin', password: PW }, { raw: true });
  return String(res.headers['set-cookie']);
}

describe('dev mode is explicit', () => {
  it('only AUDHAT_DEV=1 (or true) turns it on, never a missing NODE_ENV; production wins', () => {
    expect(isDevMode({})).toBe(false);
    expect(isDevMode({ NODE_ENV: 'development' })).toBe(false);
    expect(isDevMode({ AUDHAT_DEV: '1' })).toBe(true);
    expect(isDevMode({ AUDHAT_DEV: 'true' })).toBe(true);
    expect(isDevMode({ AUDHAT_DEV: '0' })).toBe(false);
    expect(isDevMode({ AUDHAT_DEV: '1', NODE_ENV: 'production' })).toBe(false);
  });
});

describe('session cookie Secure flag', () => {
  it('is ON when NODE_ENV is missing, "test" or "production"', async () => {
    for (const env of [{ NODE_ENV: undefined }, { NODE_ENV: 'test' }, { NODE_ENV: 'production' }]) {
      const set = await loginCookieHeader(env);
      expect(set).toMatch(/; Secure/i); expect(set).toMatch(/HttpOnly/i); expect(set).toMatch(/SameSite=Strict/i);
      await s.close(); s = null;
    }
  });
  it('is OFF only when AUDHAT_DEV=1 (plain http://localhost keeps working)', async () => {
    const set = await loginCookieHeader({ AUDHAT_DEV: '1' });
    expect(set).not.toMatch(/; Secure/i); expect(set).toMatch(/HttpOnly/i);
  });
  it('AUDHAT_DEV is ignored when NODE_ENV=production', async () => {
    expect(await loginCookieHeader({ AUDHAT_DEV: '1', NODE_ENV: 'production' })).toMatch(/; Secure/i);
  });
});

describe('startup guard', () => {
  it('refuses an empty or short pepper (Korean and English message), accepts 32+ characters', () => {
    for (const env of [{}, { AUDHAT_TOKEN_PEPPER: '' }, { AUDHAT_TOKEN_PEPPER: 'x'.repeat(MIN_PEPPER_LENGTH - 1) }, { NODE_ENV: 'production', AUDHAT_TOKEN_PEPPER: 'short' }]) {
      const msg = startupProblem(env);
      expect(msg).toMatch(/AUDHAT_TOKEN_PEPPER/); expect(msg).toMatch(/서버를 시작하지 않아요/); expect(msg).toMatch(/Refusing to start/);
    }
    expect(startupProblem({ AUDHAT_TOKEN_PEPPER: 'x'.repeat(MIN_PEPPER_LENGTH) })).toBeNull();
    expect(startupProblem({ NODE_ENV: 'production', AUDHAT_TOKEN_PEPPER: 'y'.repeat(64) })).toBeNull();
  });
  it('dev mode keeps the old behavior (no pepper needed)', () => {
    expect(startupProblem({ AUDHAT_DEV: '1' })).toBeNull();
    expect(startupProblem({ AUDHAT_DEV: '1', AUDHAT_TOKEN_PEPPER: '' })).toBeNull();
  });
  it('the message never contains the pepper value', () => {
    expect(startupProblem({ AUDHAT_TOKEN_PEPPER: 'secret-short' })).not.toContain('secret-short');
  });
});

describe('GET /healthz', () => {
  it('is 200 {ok:true} without login or CSRF header, and writes nothing', async () => {
    s = makeServer();
    const before = JSON.stringify(['users', 'sessions', 'audit_log', 'records'].map((t) => s.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n));
    const res = await s.client().get('/healthz');
    expect(res.status).toBe(200); expect(res.body).toEqual({ ok: true });
    const after = JSON.stringify(['users', 'sessions', 'audit_log', 'records'].map((t) => s.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n));
    expect(after).toBe(before);
  });
  it('shows nothing sensitive and no cookie is set', async () => {
    s = makeServer();
    const res = await s.client().call('GET', '/healthz', undefined, { raw: true });
    expect(Object.keys(JSON.parse(res.body))).toEqual(['ok']);
    expect(res.headers['set-cookie']).toBeUndefined();
  });
  it('is not shadowed by the SPA fallback when a static folder is served', async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const { buildApp } = await import('../../server/app.js'); const { openDb } = await import('../../server/db.js');
    const dir = mkdtempSync(join(tmpdir(), 'audhat-static-')); writeFileSync(join(dir, 'index.html'), '<html>spa</html>');
    const { app } = buildApp({ db: openDb(':memory:'), staticDir: dir, env: {} });
    try {
      const health = await app.inject({ method: 'GET', url: '/healthz' });
      expect(health.statusCode).toBe(200); expect(JSON.parse(health.body)).toEqual({ ok: true });
      expect((await app.inject({ method: 'GET', url: '/some/page' })).body).toContain('spa'); // the fallback still works for other pages
    } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
  });
  it('reports 503 {ok:false} when the database cannot be read', async () => {
    s = makeServer(); s.db.close();
    const res = await s.client().get('/healthz');
    expect(res.status).toBe(503); expect(res.body).toEqual({ ok: false });
    s.db = { close() {} }; // already closed
  });
});

describe('HSTS (AUDHAT_HSTS)', () => {
  it('is off by default and on only when enabled', async () => {
    expect(hstsEnabled({})).toBe(false); expect(hstsEnabled({ AUDHAT_HSTS: '0' })).toBe(false);
    expect(hstsEnabled({ AUDHAT_HSTS: '1' })).toBe(true); expect(hstsEnabled({ AUDHAT_HSTS: 'true' })).toBe(true);
    s = makeServer();
    expect((await s.client().call('GET', '/healthz', undefined, { raw: true })).headers['strict-transport-security']).toBeUndefined();
    await s.close();
    s = makeServer({ env: { AUDHAT_HSTS: '1' } });
    expect((await s.client().call('GET', '/healthz', undefined, { raw: true })).headers['strict-transport-security']).toBe('max-age=31536000');
    expect((await s.client().call('GET', '/me', undefined, { raw: true })).headers['strict-transport-security']).toBe('max-age=31536000'); // also on error responses
  });
});
