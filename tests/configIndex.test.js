// Every file in src/config is listed in src/config/configIndex.js and every listed file exists; every listed reader exists and (except for the
// documented unread files) really mentions the config file.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { CONFIG_INDEX } from '../src/config/configIndex.js';

const files = readdirSync('src/config').sort();

describe('config index', () => {
  it('lists every file of src/config, once, and nothing else', () => {
    const listed = CONFIG_INDEX.map((e) => e.file);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(files);
  });
  it('every entry has a purpose, readers that exist, and a boolean provisional flag', () => {
    for (const e of CONFIG_INDEX) {
      expect(e.purpose.length, e.file).toBeGreaterThan(10);
      expect(typeof e.provisional, e.file).toBe('boolean');
      expect(Array.isArray(e.assumptions), e.file).toBe(true);
      for (const r of e.readBy) expect(existsSync(r), `${e.file} read by ${r}`).toBe(true);
    }
  });
  it('a listed reader really mentions its config file; a file nothing reads is flagged here (elementNames.json and the two retired entry files)', () => {
    const unread = [];
    for (const e of CONFIG_INDEX) {
      if (e.readBy.length === 0) { unread.push(e.file); continue; }
      const base = e.file.replace(/\.(json|js)$/, '');
      expect(e.readBy.some((r) => readFileSync(r, 'utf-8').includes(base)), e.file).toBe(true);
    }
    expect(unread).toEqual(['counselorEntry.json', 'designerEntry.json', 'elementNames.json']);
  });
  it('an override names a file that exists in the index (or a legacy settings file)', () => {
    for (const e of CONFIG_INDEX.filter((x) => x.overrideOf)) {
      if (e.overrideOf.includes('/')) continue;
      expect(files, e.file).toContain(e.overrideOf);
    }
  });
});
