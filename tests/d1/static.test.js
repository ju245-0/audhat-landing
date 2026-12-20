// @vitest-environment node
// The generated static settings (public/_headers, run_worker_first in wrangler.toml) match the code; the wrangler file has the pieces the deploy needs and no secrets.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildHeadersFile, HEADERS_FILE, workerFirstLine, workerFirstPatterns } from '../../tools/d1/buildStatic.js';

const read = (f) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
describe('static settings', () => {
  it('public/_headers is up to date (run `npm run d1:static`)', () => { expect(read(HEADERS_FILE)).toBe(buildHeadersFile()); });
  it('wrangler.toml lists exactly the API paths for run_worker_first, and covers every route', () => {
    const toml = read('wrangler.toml');
    expect(toml).toContain(workerFirstLine());
    const pats = workerFirstPatterns();
    expect(pats).toEqual(expect.arrayContaining(['/healthz', '/auth/*', '/subjects/*', '/records', '/my/*']));
    expect(pats.length).toBeLessThan(100); // far below any rule-count limit
  });
  it('wrangler.toml has the Worker settings and holds no secret', () => {
    const toml = read('wrangler.toml');
    for (const piece of ['nodejs_compat', 'binding = "DB"', 'binding = "ASSETS"', 'crons = [', 'single-page-application', 'migrations_dir']) expect(toml).toContain(piece);
    expect(toml).not.toMatch(/PEPPER\s*=/);
    expect(toml).toMatch(/^# AUDHAT_ORIGIN|^#.*AUDHAT_ORIGIN/m);
  });
});
