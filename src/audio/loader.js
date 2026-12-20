// Audio loader: reads an activity's manifest and fetches + decodes its clips. Loading ONLY: when and how a clip is played
// (timing) belongs to the activities (step 5).
//
//   const loader = createAudioLoader();                  // browser defaults
//   const manifest = await loader.loadManifest('cheonggi_baekgi');
//   const { buffer, entry } = await loader.loadClip('cheonggi_baekgi', 'cb_F1_F1');   // buffer = decoded AudioBuffer
//
// Rules
//   - Same-origin only: files come from "<audioRoot>/<activity>/manifest.web.json" and "<audioRoot>/<entry.path>".
//     The root and every path are checked so a manifest can never point to another site. This is the ONLY network use.
//   - Manifests and clips are cached (one request per clip; concurrent callers share it; a failure is not cached).
//   - A clip's bytes are checked against the manifest (size and sha256) BEFORE decoding. [ASSUMPTION] when crypto.subtle is
//     missing (an insecure page) the sha256 check is skipped and only the size is checked.
//   - loadManifest() result carries `stimulusSetVersion` (required) and `provisional` (boolean).
//   - Nothing here looks at `entry.source` ("data" | "demo_content"): it is for traceability only.
import {
  AudioClipCorruptError, AudioClipMissingError, AudioManifestError, AudioUnavailableError,
} from './errors.js';

export const MANIFEST_FILE = 'manifest.web.json';
export const SUPPORTED_MANIFEST_VERSION = 1;
// [ASSUMPTION] relative to the page, matching vite.config.js (base: './'); the app serves public/audio/ at "audio/".
export const DEFAULT_AUDIO_ROOT = './audio/';
const ACTIVITY_ID = /^[a-z][a-z0-9_]*$/;

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** sha256 of an ArrayBuffer as lower-case hex, or null when the browser has no crypto.subtle. */
export async function sha256Hex(buffer, cryptoObject = globalThis.crypto) {
  if (!cryptoObject?.subtle?.digest) return null;
  return hex(await cryptoObject.subtle.digest('SHA-256', buffer));
}

/** Throws unless `root` stays on this site (no scheme, no "//host"). */
function checkRoot(root) {
  if (typeof root !== 'string' || root === '' || /^[a-z][a-z0-9+.-]*:/i.test(root) || root.startsWith('//')) {
    throw new TypeError(`audioRoot must be a same-origin path, got ${JSON.stringify(root)}`);
  }
  return root.endsWith('/') ? root : `${root}/`;
}

/** Throws unless `path` is a plain relative path without "..", ":" or backslashes. */
function checkRelativePath(path, ErrorClass, what) {
  const bad = typeof path !== 'string' || path === '' || path.startsWith('/') || path.includes('\\') || path.includes(':')
    || path.split('/').some((part) => part === '' || part === '.' || part === '..');
  if (bad) throw new ErrorClass(`${what} has an unsafe path: ${JSON.stringify(path)}`);
  return path;
}

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/'); // Korean / space file names

function validateManifest(doc, activityId) {
  const fail = (message) => { throw new AudioManifestError(`Manifest of "${activityId}": ${message}`); };
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) fail('not an object');
  if (doc.manifestVersion !== SUPPORTED_MANIFEST_VERSION) fail(`unsupported manifestVersion ${JSON.stringify(doc.manifestVersion)}`);
  if (typeof doc.stimulusSetVersion !== 'string' || doc.stimulusSetVersion.trim() === '') fail('stimulusSetVersion is missing (a manifest without a stimulus set version is invalid)');
  if (doc.provisional !== undefined && typeof doc.provisional !== 'boolean') fail('provisional must be true or false');
  doc.provisional = doc.provisional === true; // [ASSUMPTION] a manifest without "provisional" counts as not provisional
  if (doc.activityId !== activityId) fail(`activityId is ${JSON.stringify(doc.activityId)}`);
  if (!Array.isArray(doc.clips)) fail('clips is not a list');
  const seen = new Set();
  doc.clips.forEach((clip, i) => {
    if (clip === null || typeof clip !== 'object') fail(`clips[${i}] is not an object`);
    if (typeof clip.id !== 'string' || clip.id === '') fail(`clips[${i}] has no id`);
    if (seen.has(clip.id)) fail(`duplicate clip id "${clip.id}"`);
    seen.add(clip.id);
    checkRelativePath(clip.path, AudioManifestError, `clip "${clip.id}"`);
    if (clip.sha256 != null && !/^[0-9a-f]{64}$/.test(clip.sha256)) fail(`clip "${clip.id}" has a bad sha256`);
  });
  return doc;
}

/**
 * @param {object} [options]
 * @param {Function} [options.fetch]            defaults to the browser fetch (tests pass a stub)
 * @param {object} [options.audioContext]       an AudioContext (or a stub with decodeAudioData)
 * @param {Function} [options.getAudioContext]  used when no audioContext is given; called at most once
 * @param {string} [options.audioRoot]          same-origin folder that holds the audio (default "./audio/")
 * @param {Function} [options.digest]           (ArrayBuffer) => Promise<hex|null>; default sha256Hex
 */
export function createAudioLoader({
  fetch: fetchFn = globalThis.fetch ? globalThis.fetch.bind(globalThis) : undefined,
  audioContext,
  getAudioContext,
  audioRoot = DEFAULT_AUDIO_ROOT,
  digest = sha256Hex,
} = {}) {
  const root = checkRoot(audioRoot);
  const manifests = new Map(); // activityId -> Promise<{doc, byId}>
  const clips = new Map(); // "activityId/clipId" -> Promise<{id, buffer, entry}>
  let context = audioContext;

  const contextOrThrow = () => {
    if (!context) {
      const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (getAudioContext) context = getAudioContext();
      else if (Ctor) context = new Ctor();
      else throw new AudioUnavailableError('This browser has no Web Audio API (AudioContext).');
    }
    return context;
  };

  async function get(url) {
    if (typeof fetchFn !== 'function') throw new AudioUnavailableError('This browser cannot fetch files.');
    try {
      return await fetchFn(url);
    } catch (error) {
      throw new AudioClipMissingError(`Could not read ${url}: ${error?.message ?? error}`, { cause: error });
    }
  }

  function loadManifestEntry(activityId) {
    if (typeof activityId !== 'string' || !ACTIVITY_ID.test(activityId)) throw new TypeError(`bad activity id ${JSON.stringify(activityId)}`);
    if (!manifests.has(activityId)) {
      const promise = (async () => {
        const url = `${root}${activityId}/${MANIFEST_FILE}`;
        let response;
        try {
          response = await get(url);
        } catch (error) {
          throw error instanceof AudioUnavailableError ? error : new AudioManifestError(`Could not read the manifest of "${activityId}": ${error.message}`, { cause: error });
        }
        if (!response.ok) throw new AudioManifestError(`Manifest of "${activityId}" not found (${url}, status ${response.status}).`);
        let doc;
        try {
          doc = await response.json();
        } catch (error) {
          throw new AudioManifestError(`Manifest of "${activityId}" is not valid JSON.`, { cause: error });
        }
        validateManifest(doc, activityId);
        return { doc, byId: new Map(doc.clips.map((clip) => [clip.id, clip])) };
      })();
      promise.catch(() => manifests.delete(activityId)); // do not cache a failure
      manifests.set(activityId, promise);
    }
    return manifests.get(activityId);
  }

  async function fetchAndDecode(activityId, entry) {
    const url = `${root}${encodePath(entry.path)}`;
    const response = await get(url);
    if (!response.ok) throw new AudioClipMissingError(`Clip "${entry.id}" of "${activityId}" not found (${url}, status ${response.status}).`);
    const bytes = await response.arrayBuffer();
    if (entry.bytes != null && bytes.byteLength !== entry.bytes) {
      throw new AudioClipCorruptError(`Clip "${entry.id}" has ${bytes.byteLength} bytes, the manifest says ${entry.bytes}.`);
    }
    if (entry.sha256) {
      const actual = await digest(bytes);
      if (actual !== null && actual !== entry.sha256) throw new AudioClipCorruptError(`Clip "${entry.id}" does not match its sha256 (the file is damaged or changed).`);
    }
    const ctx = contextOrThrow();
    try {
      return await ctx.decodeAudioData(bytes);
    } catch (error) {
      throw new AudioClipCorruptError(`Clip "${entry.id}" could not be decoded.`, { cause: error });
    }
  }

  return {
    /** The manifest document of an activity (cached). */
    async loadManifest(activityId) {
      return (await loadManifestEntry(activityId)).doc;
    },

    /** One decoded clip: { id, buffer, entry } (cached). */
    async loadClip(activityId, clipId) {
      const { byId } = await loadManifestEntry(activityId);
      const entry = byId.get(clipId);
      if (!entry) throw new AudioClipMissingError(`Clip "${clipId}" is not in the manifest of "${activityId}".`);
      const key = `${activityId}/${clipId}`;
      if (!clips.has(key)) {
        const promise = fetchAndDecode(activityId, entry).then((buffer) => ({ id: entry.id, buffer, entry }));
        promise.catch(() => clips.delete(key));
        clips.set(key, promise);
      }
      return clips.get(key);
    },

    /** Forget everything that was loaded (for example to free memory between activities). */
    clearCache() {
      manifests.clear();
      clips.clear();
    },
  };
}

let defaultLoader = null;
const shared = () => { defaultLoader ??= createAudioLoader(); return defaultLoader; };
export const loadManifest = (activityId) => shared().loadManifest(activityId);
export const loadClip = (activityId, clipId) => shared().loadClip(activityId, clipId);
