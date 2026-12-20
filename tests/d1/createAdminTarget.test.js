// @vitest-environment node
// createAdmin.mjs picks the D1 database from --config, and refuses the production one without --allow-production.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolveTarget } from '../../tools/d1/target.js';

const files = { 'wrangler.toml': readFileSync('wrangler.toml', 'utf8'), 'wrangler.demo.toml': readFileSync('wrangler.demo.toml', 'utf8') };
const readFile = (f) => files[f] ?? null;

describe('d1:create-admin target', () => {
  it('--config wrangler.demo.toml uses audhat-demo, the demo scrypt N and passes -c to wrangler', () => {
    const t = resolveTarget({ argv: ['--config', 'wrangler.demo.toml'], env: {}, readFile });
    expect(t).toMatchObject({ dbName: 'audhat-demo', configArgs: ['-c', 'wrangler.demo.toml'], production: false });
    expect(t.scryptEnv.AUDHAT_SCRYPT_N).toBe('2048');
    expect(resolveTarget({ argv: ['--config=wrangler.demo.toml'], env: {}, readFile }).dbName).toBe('audhat-demo');
  });
  it('production is refused unless --allow-production is given', () => {
    expect(() => resolveTarget({ argv: [], env: {}, readFile })).toThrow(/운영/);
    expect(() => resolveTarget({ argv: ['--config', 'wrangler.toml'], env: {}, readFile })).toThrow(/운영/);
    expect(() => resolveTarget({ argv: ['--run'], env: { AUDHAT_D1_NAME: 'audhat' }, readFile })).toThrow(/운영/);
    expect(resolveTarget({ argv: ['--allow-production'], env: {}, readFile })).toMatchObject({ dbName: 'audhat', production: true });
  });
  it('a missing file or a missing --config value is an error, and --config ignores AUDHAT_D1_NAME', () => {
    expect(() => resolveTarget({ argv: ['--config'], env: {}, readFile })).toThrow();
    expect(() => resolveTarget({ argv: ['--config', 'nope.toml'], env: {}, readFile })).toThrow(/찾을 수 없/);
    expect(resolveTarget({ argv: ['--config', 'wrangler.demo.toml'], env: { AUDHAT_D1_NAME: 'audhat' }, readFile }).dbName).toBe('audhat-demo');
  });
});
