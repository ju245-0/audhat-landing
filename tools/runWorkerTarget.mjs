// Runs the server tests against the Cloudflare Workers app (Hono) instead of Fastify: AUDHAT_TEST_TARGET=worker (works the same on Windows and elsewhere).
import { spawnSync } from 'node:child_process';
const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const r = spawnSync(cmd, ['vitest', 'run', 'tests/server'], { stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, AUDHAT_TEST_TARGET: 'worker' } });
process.exit(r.status ?? 1);
