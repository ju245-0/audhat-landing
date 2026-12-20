// @vitest-environment node
// What happens when D1 refuses (free-plan limits, outage): the Worker answers with our own JSON and a plain Korean message, never SQL, table names or a stack.
import { describe, expect, it, vi } from 'vitest';
import { createWorkerApp } from '../../worker/app.js';

const failing = (message) => ({ kind: 'd1', one: async () => { throw new Error(message); }, all: async () => { throw new Error(message); }, run: async () => { throw new Error(message); }, batch: async () => { throw new Error(message); }, tx: async () => { throw new Error('no'); } });
const post = (app, path, body) => app.fetch(new Request(`http://t${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-audhat-csrf': '1' }, body: JSON.stringify(body) }));

describe('when the database refuses', () => {
  it.each([
    'D1_ERROR: Exceeded rows written limit for the day: SELECT secret FROM users',
    'D1_ERROR: Network connection lost',
    'D1_ERROR: D1 DB is overloaded. Requests queued for too long.',
  ])('login -> 500 with the generic message and nothing internal: %s', async (message) => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = createWorkerApp({ db: failing(message), env: { NODE_ENV: 'test', AUDHAT_TOKEN_PEPPER: 'x'.repeat(40) } });
    const res = await post(app, '/auth/login', { loginId: 'kid.one', password: 'correct-horse-1' });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: 'server_error', message: '서버에서 문제가 생겼어요' });
    expect(text).not.toMatch(/D1|SELECT|users|limit/i);
    expect(res.headers.get('content-security-policy')).toBeTruthy(); // error answers carry the security headers too
    err.mockRestore();
  });
  it('/healthz says 503 (not a stack) when the database cannot be read', async () => {
    const app = createWorkerApp({ db: failing('D1_ERROR: x'), env: { NODE_ENV: 'test', AUDHAT_TOKEN_PEPPER: 'x'.repeat(40) } });
    const res = await app.fetch(new Request('http://t/healthz'));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });
});
