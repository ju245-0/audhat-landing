// The one place that decides which storage backend is used. The rest of the app calls createStorage() and only knows the interface.
//
//   createStorage()                      browser -> IndexedDB, anything else (tests, Node) -> in-memory
//   createStorage({ backend: 'memory' })
//   createStorage({ backend: 'indexeddb', dbName, ... })   other options go to createIndexedDbStorage
//
// [ASSUMPTION] "in the browser" means a global `window` exists. In a browser the default is IndexedDB even when IndexedDB turns out
// to be unavailable: the first call then fails with StorageUnavailableError. It never falls back to memory silently, because that would
// lose the records without telling anyone.
import { createIndexedDbStorage } from './indexedDbStorage.js';
import { createMemoryStorage } from './memoryStorage.js';

export const BACKENDS = Object.freeze(['indexeddb', 'memory']);

export function defaultBackend(env = globalThis) {
  return typeof env.window !== 'undefined' ? 'indexeddb' : 'memory';
}

export function createStorage({ backend, ...options } = {}) {
  const chosen = backend ?? defaultBackend();
  if (chosen === 'indexeddb') return createIndexedDbStorage(options);
  if (chosen === 'memory') return createMemoryStorage();
  throw new TypeError(`unknown storage backend "${chosen}" (use ${BACKENDS.join(' or ')})`);
}
