// Production safety: a production build must not contain the developer entry (tree-shaken, not just hidden).
// The build runs in a child process with NODE_ENV=production (inside vitest NODE_ENV is "test", where import.meta.env.DEV would still be true).
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FORBIDDEN, scanDirs, scanText } from '../../tools/checkNoDevEntry.mjs';

describe('production bundle', () => {
  it('has no developer-entry code, code-number marker, launcher / banner text or CSS', () => {
    const out = mkdtempSync(join(tmpdir(), 'audhat-prod-'));
    try {
      const r = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'tests/dev/vite.noPublic.config.js', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'],
        { env: { ...process.env, NODE_ENV: 'production' }, encoding: 'utf8', timeout: 120000 });
      expect(r.status, r.stderr || r.stdout).toBe(0);
      expect(scanDirs([out])).toEqual([]);
    } finally { rmSync(out, { recursive: true, force: true }); }
  }, 150000);
  it('the scan really detects the developer entry (the source file contains every marker)', () => {
    const src = readFileSync('src/dev/devEntry.js', 'utf8');
    const hit = new Set(scanText('src/dev/devEntry.js', src).map((x) => x.found));
    expect([...hit].sort()).toEqual([...FORBIDDEN].sort());
  });
});
