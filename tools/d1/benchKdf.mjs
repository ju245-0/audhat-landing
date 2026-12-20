// Local CPU-time measurement of password hashing options (node:crypto on THIS computer). Cloudflare's CPU limit does not apply here and its CPUs differ:
// treat the numbers as ratios between options, not as a promise. Real numbers: deploy, then read "CPU Time" in the Workers dashboard / `wrangler tail`.
// Usage: node tools/d1/benchKdf.mjs      (no secrets used; random test password)
import { scryptSync, pbkdf2Sync, randomBytes, createHmac } from 'node:crypto';

const pw = randomBytes(12).toString('base64'); const salt = randomBytes(16);
// The synchronous hash blocks one thread, so wall time over many repetitions is a good CPU estimate (process.cpuUsage is too coarse on Windows). Median of 9 runs of `batch` calls.
const cpuMs = (fn, batch = 1) => { fn(); const xs = []; for (let i = 0; i < 9; i += 1) { const a = process.hrtime.bigint(); for (let k = 0; k < batch; k += 1) fn(); xs.push(Number(process.hrtime.bigint() - a) / 1e6 / batch); } xs.sort((x, y) => x - y); return xs[4]; };
const rows = [];
for (const [N, r, p] of [[16384, 8, 1], [8192, 8, 1], [4096, 8, 1], [2048, 8, 1], [1024, 8, 1]]) {
  rows.push({ label: `scrypt N=${N} r=${r} p=${p}${N === 16384 ? ' (current)' : ''}`, ms: cpuMs(() => scryptSync(pw, salt, 32, { N, r, p }), N >= 8192 ? 2 : 10) });
}
for (const it of [1000, 10000, 20000, 100000, 210000, 600000]) rows.push({ label: `PBKDF2-SHA256 ${it} iterations`, ms: cpuMs(() => pbkdf2Sync(pw, salt, it, 32, 'sha256'), it >= 100000 ? 3 : 20) });
rows.push({ label: 'HMAC-SHA256 (one session-token hash)', ms: cpuMs(() => createHmac('sha256', 'k'.repeat(40)).update(pw).digest('hex'), 20000) });
console.log('median CPU ms per hash, this computer, Node', process.version);
for (const r of rows) console.log(`${r.ms.toFixed(3).padStart(9)} ms  ${r.label}`);
