// Storage boundary rule (CLAUDE.md): ALL code that touches IndexedDB (or any storage / network API) lives under src/storage/.
// Activities, screens and scoring never use those APIs and only import the storage index, never a backend file.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const norm = (p) => p.replace(/\\/g, '/');

// ---- what each area may use ------------------------------------------------------------------------------
const IDB_API = /\b(indexedDB|IDBFactory|IDBDatabase|IDBKeyRange|IDBObjectStore|IDBTransaction|IDBRequest|IDBIndex|IDBCursor|openDatabase)\b/;
const OTHER_STORAGE_OR_NETWORK = /\b(localStorage|sessionStorage|XMLHttpRequest|WebSocket|sendBeacon|EventSource|BroadcastChannel)\b|\bfetch\s*\(|\bcaches\s*\.|navigator\s*\.\s*storage/;

// Only these files in src/storage/ may talk to IndexedDB itself.
const IDB_FILES = ['src/storage/indexedDbStorage.js', 'src/storage/migrations.js', 'src/storage/designerStore.js']; // designerStore.js: the designer settings database (step 10)
// B1: the ONE file that talks to the server (fetch), and the ONE file that keeps the small upload-queue list in localStorage.
const NETWORK_FILE = 'src/storage/serverApi.js';
const LOCAL_KV_FILE = 'src/storage/uploadQueue.js';
const withoutAllowed = (file, code) => (file === NETWORK_FILE ? code.replace(/\bfetch\s*\(/g, '') : (file === LOCAL_KV_FILE ? code.replace(/\blocalStorage\b/g, '') : code));
// Only this file may ask the browser for persistent storage.
const NAVIGATOR_STORAGE_FILES = ['src/storage/indexedDbStorage.js'];

/** Code without comment lines (// ..., /* ..., * ...), so explanations may mention the forbidden names. */
const codeOf = (text) => text.split('\n').filter((line) => {
  const t = line.trim();
  return !(t.startsWith('//') || t.startsWith('/*') || t.startsWith('*'));
}).join('\n');

/** Returns a list of problems for one source file. */
export function findViolations(path, text) {
  const file = norm(path);
  const code = codeOf(text);
  const problems = [];
  const inStorage = file.startsWith('src/storage/');
  if (IDB_API.test(code) && !IDB_FILES.includes(file)) problems.push('uses an IndexedDB API outside the IndexedDB files');
  if (OTHER_STORAGE_OR_NETWORK.test(withoutAllowed(file, code))) {
    const onlyNavigatorStorage = /navigator\s*\.\s*storage/.test(code) && !/\b(localStorage|sessionStorage|XMLHttpRequest|WebSocket|sendBeacon|EventSource|BroadcastChannel)\b|\bfetch\s*\(|\bcaches\s*\./.test(code);
    if (!(onlyNavigatorStorage && NAVIGATOR_STORAGE_FILES.includes(file))) problems.push('uses a storage or network API that nobody may use (localStorage, fetch, WebSocket, ...)');
  }
  if (!inStorage) {
    // Code outside src/storage/ may import the storage only through its index.
    const specs = [...text.matchAll(/^\s*(?:import|export)\b[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    for (const spec of specs) {
      if (/(^|\/)storage\//.test(spec) && !/(^|\/)storage\/index\.js$/.test(spec)) problems.push(`imports "${spec}" (use storage/index.js)`);
    }
  }
  return problems;
}

describe('storage boundary', () => {
  const sourceFiles = walk('src').filter((f) => /\.(js|html)$/.test(f));

  it('there is something to check (src has files, and src/storage has the IndexedDB files)', () => {
    expect(sourceFiles.length).toBeGreaterThan(20);
    for (const f of IDB_FILES) expect(sourceFiles.map(norm)).toContain(f);
  });

  it('no file in src/ breaks the boundary', () => {
    const bad = sourceFiles.flatMap((f) => findViolations(f, readFileSync(f, 'utf-8')).map((p) => `${norm(f)}: ${p}`));
    expect(bad).toEqual([]);
  });

  it('files OUTSIDE src/storage/ never mention indexedDB, localStorage, sessionStorage, fetch, XMLHttpRequest or WebSocket (comments excepted)', () => {
    const forbidden = /\b(indexedDB|localStorage|sessionStorage|XMLHttpRequest|WebSocket)\b|\bfetch\s*\(/;
    for (const file of sourceFiles.filter((f) => !norm(f).startsWith('src/storage/'))) {
      expect(codeOf(readFileSync(file, 'utf-8')), file).not.toMatch(forbidden);
    }
  });

  it('inside src/storage/, only the IndexedDB files use IndexedDB, and nothing uses localStorage or the network', () => {
    for (const file of sourceFiles.filter((f) => norm(f).startsWith('src/storage/'))) {
      const code = codeOf(readFileSync(file, 'utf-8'));
      if (!IDB_FILES.includes(norm(file))) expect(code, file).not.toMatch(IDB_API);
      expect(withoutAllowed(norm(file), code), file).not.toMatch(/\b(localStorage|sessionStorage|XMLHttpRequest|WebSocket|sendBeacon)\b|\bfetch\s*\(/);
    }
  });

  it('the word "fetch" (the one way to read same-origin audio files) appears only in src/audio/loader.js (same-origin audio) and src/storage/serverApi.js (the server), outside comments', () => {
    const users = sourceFiles.filter((f) => /\bfetch\b/.test(codeOf(readFileSync(f, 'utf-8')))).map(norm);
    expect(users).toEqual(['src/audio/loader.js', 'src/storage/serverApi.js']);
  });

  it('the audio loader uses no other storage or network API, and builds only relative same-origin urls', () => {
    const code = codeOf(readFileSync('src/audio/loader.js', 'utf-8'));
    expect(code).not.toMatch(/\b(indexedDB|localStorage|sessionStorage|XMLHttpRequest|WebSocket|sendBeacon|EventSource|BroadcastChannel)\b|\bcaches\s*\./);
    expect(code).not.toMatch(/https?:\/\//);
    for (const file of sourceFiles.filter((f) => norm(f).startsWith('src/audio/'))) {
      expect(readFileSync(file, 'utf-8'), file).not.toMatch(/from\s+['"][^'"]*storage[^'"]*['"]/); // audio never touches records
    }
  });

  it('scoring_v3, core and activities import storage nowhere except through storage/index.js (scoring_v3 imports it not at all)', () => {
    for (const file of sourceFiles.filter((f) => norm(f).startsWith('src/scoring_v3/'))) {
      expect(readFileSync(file, 'utf-8'), file).not.toMatch(/from\s+['"][^'"]*storage[^'"]*['"]/);
    }
  });

  describe('the checker itself catches violations (synthetic examples)', () => {
    it('flags IndexedDB, localStorage, fetch, and a direct import of a backend file in app code', () => {
      expect(findViolations('src/activities/x.js', "const db = indexedDB.open('x');")).not.toEqual([]);
      expect(findViolations('src/screens/y.js', 'const k = IDBKeyRange.only(1);')).not.toEqual([]);
      expect(findViolations('src/screens/y.js', "localStorage.setItem('a', 'b');")).not.toEqual([]);
      expect(findViolations('src/screens/y.js', "await fetch('/api');")).not.toEqual([]);
      expect(findViolations('src/screens/y.js', 'new WebSocket(url)')).not.toEqual([]);
      expect(findViolations('src/screens/y.js', "import { createIndexedDbStorage } from '../storage/indexedDbStorage.js';")).not.toEqual([]);
      expect(findViolations('src/screens/y.js', "import { createMemoryStorage } from '../storage/memoryStorage.js';")).not.toEqual([]);
    });

    it('flags localStorage or fetch even inside src/storage/, and IndexedDB in a storage file that is not an IndexedDB file', () => {
      expect(findViolations('src/storage/indexedDbStorage.js', "localStorage.getItem('a')")).not.toEqual([]);
      expect(findViolations('src/storage/browserFiles.js', "await fetch('/x')")).not.toEqual([]);
      expect(findViolations('src/storage/exportImport.js', 'indexedDB.open("x")')).not.toEqual([]);
    });

    it('allows the real things: IndexedDB in the IndexedDB files, the storage index import, navigator.storage in one file, and comments', () => {
      expect(findViolations('src/storage/indexedDbStorage.js', "const r = factory.open('x'); const k = IDBKeyRange.only(1);")).toEqual([]);
      expect(findViolations('src/storage/indexedDbStorage.js', 'await navigator.storage.persist();')).toEqual([]);
      expect(findViolations('src/storage/migrations.js', 'db.createObjectStore("records"); // an IDBObjectStore')).toEqual([]);
      expect(findViolations('src/screens/y.js', "import { createStorage } from '../storage/index.js';")).toEqual([]);
      expect(findViolations('src/screens/y.js', "// we never call fetch( or indexedDB here\n/* localStorage is not used */\nconst a = 1;")).toEqual([]);
      expect(findViolations('src/screens/y.js', 'await navigator.storage.persist();')).not.toEqual([]); // not allowed outside indexedDbStorage.js
    });
  });
});
