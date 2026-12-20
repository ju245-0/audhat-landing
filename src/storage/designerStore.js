// Storage of the designer settings (설계자 모드): an APPEND-ONLY history of versions plus a pointer to the ACTIVE one.
// Only this folder talks to IndexedDB. Kept apart from the records database on purpose: its own database "audhat-designer" (version 1), so the
// records schema and its migrations are untouched.
//
//   saveDesignerSettings(doc, {activate=true})  validates, assigns settingsVersion = latest + 1 and savedAt, stores it, makes it ACTIVE unless activate is false; returns the stored copy
//   listDesignerSettings()             [{ settingsVersion, savedAt, note, active }] oldest first
//   getDesignerSettings(version)       the document or null
//   getActiveDesignerSettings()        the active document or null (nothing saved yet)
//   activateDesignerSettings(version)  makes an older (or any) version active; nothing is deleted
// A version is never changed or deleted. Documents are plain JSON; a malformed document is a TypeError (same style as saveRecord).
import { validateSettings } from '../designer/model.js';
import { assertJsonSafe } from './interface.js';
import { StorageUnavailableError, mapError } from './errors.js';

export const DESIGNER_DB_NAME = 'audhat-designer';
export const DESIGNER_DB_VERSION = 1;
const VERSIONS = 'versions';
const META = 'meta';
const clone = (v) => JSON.parse(JSON.stringify(v));

/** The checks every backend applies before storing. Returns the document to store (a copy, without settingsVersion / savedAt decided yet). */
export function normalizeDesignerDocument(doc, { now = () => new Date() } = {}) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) throw new TypeError('designer settings must be an object');
  assertJsonSafe(doc, 'designerSettings');
  const { errors } = validateSettings(doc);
  if (errors.length) throw new TypeError(`designer settings are not valid:\n- ${errors.join('\n- ')}`);
  if (doc.note !== undefined && typeof doc.note !== 'string') throw new TypeError('note must be text');
  const out = clone(doc);
  out.note = out.note ?? '';
  out.savedAt = now().toISOString();
  return out;
}

const summary = (doc, active) => ({ settingsVersion: doc.settingsVersion, savedAt: doc.savedAt, note: doc.note ?? '', active: doc.settingsVersion === active });

function assertVersion(v) { if (!Number.isInteger(v) || v < 1) throw new TypeError('settingsVersion must be an integer >= 1'); }

export function createMemoryDesignerStore({ now } = {}) {
  const versions = new Map();
  let active = null;
  return {
    async saveDesignerSettings(doc, { activate = true } = {}) {
      const stored = normalizeDesignerDocument(doc, { now });
      stored.settingsVersion = Math.max(0, ...versions.keys()) + 1;
      versions.set(stored.settingsVersion, stored);
      if (activate) active = stored.settingsVersion;
      return clone(stored);
    },
    async listDesignerSettings() { return [...versions.values()].sort((a, b) => a.settingsVersion - b.settingsVersion).map((d) => summary(d, active)); },
    async getDesignerSettings(version) { assertVersion(version); return versions.has(version) ? clone(versions.get(version)) : null; },
    async getActiveDesignerSettings() { return active === null ? null : clone(versions.get(active)); },
    async activateDesignerSettings(version) {
      assertVersion(version);
      if (!versions.has(version)) throw new RangeError(`version ${version} does not exist`);
      active = version;
      return clone(versions.get(version));
    },
  };
}

export function createIndexedDbDesignerStore({ dbName = DESIGNER_DB_NAME, indexedDB: factory = globalThis.indexedDB, now } = {}) {
  let dbPromise = null;
  const open = () => {
    if (!factory) return Promise.reject(new StorageUnavailableError('IndexedDB is not available in this browser, or it is turned off.'));
    return new Promise((resolve, reject) => {
      const request = factory.open(dbName, DESIGNER_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore(VERSIONS, { keyPath: 'settingsVersion' });
        db.createObjectStore(META, { keyPath: 'key' });
      };
      request.onerror = () => reject(mapError(request.error, 'open the designer database'));
      request.onsuccess = () => { const db = request.result; db.onversionchange = () => { db.close(); dbPromise = null; }; resolve(db); };
    });
  };
  const db = () => { dbPromise ??= open().catch((e) => { dbPromise = null; throw e; }); return dbPromise; };
  const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(mapError(r.error, 'use the designer database')); });
  const finished = (t) => new Promise((resolve, reject) => { t.oncomplete = () => resolve(); t.onerror = () => reject(mapError(t.error, 'save')); t.onabort = () => reject(mapError(t.error, 'save')); });
  const activeOf = async (t) => (await req(t.objectStore(META).get('active')))?.version ?? null;

  return {
    async saveDesignerSettings(doc, { activate = true } = {}) {
      const stored = normalizeDesignerDocument(doc, { now });
      const d = await db();
      const t = d.transaction([VERSIONS, META], 'readwrite');
      const done = finished(t);
      const keys = await req(t.objectStore(VERSIONS).getAllKeys());
      stored.settingsVersion = Math.max(0, ...keys) + 1;
      t.objectStore(VERSIONS).add(stored);
      if (activate) t.objectStore(META).put({ key: 'active', version: stored.settingsVersion });
      await done;
      return clone(stored);
    },
    async listDesignerSettings() {
      const t = (await db()).transaction([VERSIONS, META]);
      const [all, active] = await Promise.all([req(t.objectStore(VERSIONS).getAll()), activeOf(t)]);
      return all.sort((a, b) => a.settingsVersion - b.settingsVersion).map((x) => summary(x, active));
    },
    async getDesignerSettings(version) {
      assertVersion(version);
      return (await req((await db()).transaction(VERSIONS).objectStore(VERSIONS).get(version))) ?? null;
    },
    async getActiveDesignerSettings() {
      const t = (await db()).transaction([VERSIONS, META]);
      const active = await activeOf(t);
      return active === null ? null : ((await req(t.objectStore(VERSIONS).get(active))) ?? null);
    },
    async activateDesignerSettings(version) {
      assertVersion(version);
      const t = (await db()).transaction([VERSIONS, META], 'readwrite');
      const done = finished(t);
      const doc = await req(t.objectStore(VERSIONS).get(version));
      if (!doc) { t.abort(); await done.catch(() => {}); throw new RangeError(`version ${version} does not exist`); }
      t.objectStore(META).put({ key: 'active', version });
      await done;
      return doc;
    },
  };
}

/** A browser with IndexedDB -> IndexedDB, anything else (tests, Node) -> memory. */
export function createDesignerStorage({ backend, ...options } = {}) {
  const chosen = backend ?? (typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB ? 'indexeddb' : 'memory'); // (no IndexedDB, for example in tests: memory)
  if (chosen === 'indexeddb') return createIndexedDbDesignerStore(options);
  if (chosen === 'memory') return createMemoryDesignerStore(options);
  throw new TypeError(`unknown designer storage backend "${chosen}"`);
}
