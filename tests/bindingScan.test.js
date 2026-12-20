import { describe, expect, it } from 'vitest';
import { scanDirs, scanSource } from '../tools/checkBrowserBindings.mjs';

describe('static scan for unbound browser APIs (tools/checkBrowserBindings.mjs)', () => {
  it('src/ has no risky place', () => {
    expect(scanDirs(['src']).map((f) => `${f.file}:${f.line} ${f.text}`)).toEqual([]);
  });
  it('the scanner reports the patterns that cause "Illegal invocation"', () => {
    const bad = [
      'function w(ms, timers = { set: setTimeout, clear: clearTimeout }) {}',
      'const now = performance.now;',
      'const add = document.addEventListener;',
      'const f = globalThis.fetch;',
      'const resume = ctx.resume;',
      'const deps = { fetch: globalThis.fetch, now: performance.now };',
    ];
    for (const line of bad) expect(scanSource('x.js', line).length, line).toBeGreaterThan(0);
  });
  it('and leaves the safe forms alone', () => {
    const good = [
      'timers = { set: (...a) => setTimeout(...a) }',
      'const now = () => performance.now();',
      'const f = globalThis.fetch ? globalThis.fetch.bind(globalThis) : undefined;',
      'const t = performance.now.bind(performance);',
      'if (typeof globalThis.fetch !== "function") return;',
      'await ctx.resume();',
      'const s = ctx.getOutputTimestamp?.();',
      '// const x = setTimeout;',
    ];
    for (const line of good) expect(scanSource('x.js', line), line).toEqual([]);
  });
});
