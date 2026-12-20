// @vitest-environment node
// Housekeeping: ended sessions and old codes are removed, current ones stay; runs on node:sqlite and on D1; the scheduled() entry of the built Worker calls it.
import { afterAll, describe, expect, it } from 'vitest';
import { openDb } from '../../server/db.js';
import { createNodeAdapter } from '../../server/dbAdapter.js';
import { createServices } from '../../server/services.js';
import { createWorkerApp } from '../../worker/app.js';
import { makeD1 } from './d1.js';

const live = [];
afterAll(async () => { for (const l of live) await l.close(); });
const NOW = new Date('2026-12-20T00:00:00.000Z');
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString();
const H = 3600 * 1000; const D = 24 * H;

async function seed(a) {
  await a.run("INSERT INTO users(code, status, createdAt) VALUES ('E-0001', 'active', 't')");
  const ins = (h, created, expires, revoked) => a.run('INSERT INTO sessions(userId, tokenHash, createdAt, expiresAt, revokedAt) VALUES (1, ?, ?, ?, ?)', h, created, expires, revoked);
  await ins('live', ago(H), new Date(NOW.getTime() + 11 * H).toISOString(), null); // running
  await ins('expired-long', ago(3 * D), ago(2 * D), null); // ended 2 days ago
  await ins('expired-recent', ago(13 * H), ago(H), null); // ended 1 hour ago: kept one more day
  await ins('revoked-long', ago(3 * D), new Date(NOW.getTime() + H).toISOString(), ago(2 * D));
  const inv = (h, expires, used) => a.run("INSERT INTO invites(userId, tokenHash, purpose, createdAt, expiresAt, usedAt) VALUES (1, ?, 'activation', 't', ?, ?)", h, expires, used);
  await inv('open', new Date(NOW.getTime() + D).toISOString(), null);
  await inv('old-expired', ago(40 * D), null);
  await inv('old-used', new Date(NOW.getTime() + D).toISOString(), ago(35 * D));
  await inv('recent-used', new Date(NOW.getTime() + D).toISOString(), ago(D));
}
const left = async (a, t) => (await a.all(`SELECT tokenHash FROM ${t} ORDER BY id`)).map((r) => r.tokenHash);

describe('purgeExpired', () => {
  it('on node:sqlite', async () => {
    const a = createNodeAdapter(openDb(':memory:')); await seed(a);
    const r = await createServices({ db: a, now: () => NOW }).purgeExpired();
    expect(r).toEqual({ sessions: 2, invites: 2 });
    expect(await left(a, 'sessions')).toEqual(['live', 'expired-recent']);
    expect(await left(a, 'invites')).toEqual(['open', 'recent-used']);
    expect(await createServices({ db: a, now: () => NOW }).purgeExpired()).toEqual({ sessions: 0, invites: 0 }); // twice is harmless
  });
  it('on D1, together with old rate-limit windows (worker app purge())', async () => {
    const d = await makeD1(); live.push(d); await seed(d.adapter);
    const w = Math.floor(NOW.getTime() / 600000);
    await d.adapter.run('INSERT INTO rate_limits(key, windowStart, n) VALUES (?, ?, 5), (?, ?, 5), (?, ?, 5)', 'a', w, 'b', w - 1, 'c', w - 2);
    const app = createWorkerApp({ db: d.adapter, now: () => NOW, env: { NODE_ENV: 'test', AUDHAT_TOKEN_PEPPER: 'x'.repeat(40) } });
    expect(await app.purge()).toEqual({ sessions: 2, invites: 2, rateLimits: 1 });
    expect(await left(d.adapter, 'sessions')).toEqual(['live', 'expired-recent']);
    expect((await d.adapter.all('SELECT key FROM rate_limits ORDER BY key')).map((r) => r.key)).toEqual(['a', 'b']);
  }, 60000);
});
