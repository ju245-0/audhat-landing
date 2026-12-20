// Loader tests use stubs only: a fake fetch that serves bytes from memory and a fake AudioContext. No real decoding.
import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  AudioClipCorruptError, AudioClipMissingError, AudioError, AudioManifestError, AudioUnavailableError, createAudioLoader, sha256Hex,
} from '../../src/audio/index.js';

const bytesOf = (text) => new TextEncoder().encode(text).buffer;
const sha = (buffer) => createHash('sha256').update(Buffer.from(buffer)).digest('hex');

/** In-memory "server": url -> body (string = JSON text, ArrayBuffer = bytes). */
function fakeServer(files) {
  const calls = [];
  const fetchStub = vi.fn(async (url) => {
    calls.push(url);
    if (!(url in files)) return { ok: false, status: 404 };
    const body = files[url];
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(body),
      arrayBuffer: async () => (typeof body === 'string' ? bytesOf(body) : body.slice(0)),
    };
  });
  return { fetchStub, calls };
}

const clipBytes = bytesOf('pretend this is a wav file');
const manifestOf = (over = {}) => ({
  manifestVersion: 1,
  stimulusSetVersion: 'test-set',
  provisional: true,
  activityId: 'demo_act',
  clips: [
    { id: 'c1', path: 'demo_act/c1.wav', sha256: sha(clipBytes), bytes: clipBytes.byteLength, duration_ms: 100, source: 'data' },
    { id: 'c2', path: 'demo/demo_act/한글 소리.mp3', sha256: null, bytes: null, duration_ms: null, source: 'demo_content' },
  ],
  ...over,
});
const setup = ({ manifest = manifestOf(), extra = {}, decode } = {}) => {
  const files = {
    './audio/demo_act/manifest.web.json': JSON.stringify(manifest),
    './audio/demo_act/c1.wav': clipBytes,
    [`./audio/demo/demo_act/${encodeURIComponent('한글 소리.mp3')}`]: bytesOf('second clip'),
    ...extra,
  };
  const { fetchStub, calls } = fakeServer(files);
  const audioContext = { decodeAudioData: vi.fn(decode ?? (async (b) => ({ fake: 'AudioBuffer', length: b.byteLength }))) };
  return { loader: createAudioLoader({ fetch: fetchStub, audioContext }), fetchStub, calls, audioContext };
};

describe('loadManifest', () => {
  it('reads <audioRoot>/<activity>/manifest.web.json and returns the document', async () => {
    const { loader, calls } = setup();
    const doc = await loader.loadManifest('demo_act');
    expect(doc.clips.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(calls).toEqual(['./audio/demo_act/manifest.web.json']);
  });

  it('exposes stimulusSetVersion and provisional on the result (provisional defaults to false when absent)', async () => {
    const a = await setup().loader.loadManifest('demo_act');
    expect(a.stimulusSetVersion).toBe('test-set');
    expect(a.provisional).toBe(true);
    const noFlag = Object.fromEntries(Object.entries(manifestOf()).filter(([k]) => k !== 'provisional'));
    const b = await setup({ manifest: noFlag }).loader.loadManifest('demo_act');
    expect(b.provisional).toBe(false);
  });

  it('caches: a second call does not fetch again, and concurrent calls share one request', async () => {
    const { loader, calls } = setup();
    await Promise.all([loader.loadManifest('demo_act'), loader.loadManifest('demo_act')]);
    await loader.loadManifest('demo_act');
    expect(calls).toHaveLength(1);
  });

  it('a missing manifest is an AudioManifestError, and the failure is not cached', async () => {
    const { loader, calls } = setup({ extra: {} });
    await expect(loader.loadManifest('other_act')).rejects.toBeInstanceOf(AudioManifestError);
    await expect(loader.loadManifest('other_act')).rejects.toBeInstanceOf(AudioManifestError);
    expect(calls.filter((u) => u.includes('other_act'))).toHaveLength(2);
  });

  it('rejects invalid JSON, wrong version, wrong activity, bad clips, duplicate ids, and unsafe paths', async () => {
    const bad = [
      ['not json', '{oops'],
      ['no stimulusSetVersion', JSON.stringify(Object.fromEntries(Object.entries(manifestOf()).filter(([k]) => k !== 'stimulusSetVersion')))],
      ['empty stimulusSetVersion', JSON.stringify(manifestOf({ stimulusSetVersion: '  ' }))],
      ['number stimulusSetVersion', JSON.stringify(manifestOf({ stimulusSetVersion: 1 }))],
      ['bad provisional', JSON.stringify(manifestOf({ provisional: 'yes' }))],
      ['version', JSON.stringify(manifestOf({ manifestVersion: 2 }))],
      ['activity', JSON.stringify(manifestOf({ activityId: 'zzz' }))],
      ['clips', JSON.stringify(manifestOf({ clips: 'x' }))],
      ['duplicate', JSON.stringify(manifestOf({ clips: [{ id: 'a', path: 'x/a.wav' }, { id: 'a', path: 'x/b.wav' }] }))],
      ['dotdot', JSON.stringify(manifestOf({ clips: [{ id: 'a', path: '../secret.wav' }] }))],
      ['absolute', JSON.stringify(manifestOf({ clips: [{ id: 'a', path: '/etc/a.wav' }] }))],
      ['other site', JSON.stringify(manifestOf({ clips: [{ id: 'a', path: 'https://evil.example/a.wav' }] }))],
      ['protocol-relative', JSON.stringify(manifestOf({ clips: [{ id: 'a', path: '//evil.example/a.wav' }] }))],
      ['colon', JSON.stringify(manifestOf({ clips: [{ id: 'a', path: 'c:a.wav' }] }))],
      ['backslash', JSON.stringify(manifestOf({ clips: [{ id: 'a', path: 'x\\a.wav' }] }))],
      ['bad hash', JSON.stringify(manifestOf({ clips: [{ id: 'a', path: 'x/a.wav', sha256: 'abc' }] }))],
    ];
    for (const [label, text] of bad) {
      const { loader } = setup({ extra: { './audio/demo_act/manifest.web.json': text } });
      await expect(loader.loadManifest('demo_act'), label).rejects.toBeInstanceOf(AudioManifestError);
    }
  });

  it('rejects an activity id that could change the url', async () => {
    const { loader, calls } = setup();
    for (const id of ['', '../x', 'a/b', 'A', 'x y', 5, undefined]) await expect(loader.loadManifest(id), String(id)).rejects.toThrow(TypeError);
    expect(calls).toEqual([]);
  });
});

describe('loadClip', () => {
  it('fetches the clip next to the audio root, checks it, decodes it, and returns { id, buffer, entry }', async () => {
    const { loader, calls, audioContext } = setup();
    const clip = await loader.loadClip('demo_act', 'c1');
    expect(clip.id).toBe('c1');
    expect(clip.buffer).toEqual({ fake: 'AudioBuffer', length: clipBytes.byteLength });
    expect(clip.entry.path).toBe('demo_act/c1.wav');
    expect(calls).toEqual(['./audio/demo_act/manifest.web.json', './audio/demo_act/c1.wav']);
    expect(audioContext.decodeAudioData).toHaveBeenCalledTimes(1);
  });

  it('encodes file names (Korean letters, spaces) in the url, and does not care which source folder the clip is in', async () => {
    const { loader, calls } = setup();
    await loader.loadClip('demo_act', 'c2');
    expect(calls.at(-1)).toBe(`./audio/demo/demo_act/${encodeURIComponent('한글 소리.mp3')}`);
  });

  it('caches decoded clips: one request, even for concurrent callers', async () => {
    const { loader, calls, audioContext } = setup();
    const [a, b] = await Promise.all([loader.loadClip('demo_act', 'c1'), loader.loadClip('demo_act', 'c1')]);
    await loader.loadClip('demo_act', 'c1');
    expect(a).toBe(b);
    expect(calls.filter((u) => u.endsWith('c1.wav'))).toHaveLength(1);
    expect(audioContext.decodeAudioData).toHaveBeenCalledTimes(1);
  });

  it('an unknown clip id is AudioClipMissingError', async () => {
    const { loader } = setup();
    await expect(loader.loadClip('demo_act', 'nope')).rejects.toBeInstanceOf(AudioClipMissingError);
  });

  it('a clip file that is not on the server is AudioClipMissingError (and can be retried)', async () => {
    const files = { './audio/demo_act/manifest.web.json': JSON.stringify(manifestOf()) };
    const { fetchStub } = fakeServer(files);
    const l2 = createAudioLoader({ fetch: fetchStub, audioContext: { decodeAudioData: vi.fn() } });
    await expect(l2.loadClip('demo_act', 'c1')).rejects.toBeInstanceOf(AudioClipMissingError);
    await expect(l2.loadClip('demo_act', 'c1')).rejects.toBeInstanceOf(AudioClipMissingError);
    expect(fetchStub.mock.calls.filter(([u]) => u.endsWith('c1.wav'))).toHaveLength(2); // failure not cached
  });

  it('a network failure is AudioClipMissingError', async () => {
    const fetchStub = vi.fn(async (url) => {
      if (url.endsWith('manifest.web.json')) return { ok: true, json: async () => manifestOf() };
      throw new TypeError('Failed to fetch');
    });
    const loader = createAudioLoader({ fetch: fetchStub, audioContext: { decodeAudioData: vi.fn() } });
    await expect(loader.loadClip('demo_act', 'c1')).rejects.toBeInstanceOf(AudioClipMissingError);
  });

  it('wrong bytes (sha256 or size differ from the manifest) are AudioClipCorruptError and are never decoded', async () => {
    const damaged = bytesOf('pretend this is a wav fILE'); // same length, different content
    const { loader, audioContext } = setup({ extra: { './audio/demo_act/c1.wav': damaged } });
    await expect(loader.loadClip('demo_act', 'c1')).rejects.toBeInstanceOf(AudioClipCorruptError);
    const shorter = bytesOf('short');
    const second = setup({ extra: { './audio/demo_act/c1.wav': shorter } });
    await expect(second.loader.loadClip('demo_act', 'c1')).rejects.toBeInstanceOf(AudioClipCorruptError);
    expect(audioContext.decodeAudioData).not.toHaveBeenCalled();
    expect(second.audioContext.decodeAudioData).not.toHaveBeenCalled();
  });

  it('the size is checked even when the manifest has no sha256', async () => {
    const manifest = manifestOf({ clips: [{ id: 'c1', path: 'demo_act/c1.wav', sha256: null, bytes: 999 }] });
    const { loader, audioContext } = setup({ manifest });
    await expect(loader.loadClip('demo_act', 'c1')).rejects.toBeInstanceOf(AudioClipCorruptError);
    expect(audioContext.decodeAudioData).not.toHaveBeenCalled();
  });

  it('a clip without sha256 in the manifest is not hash-checked', async () => {
    const { loader } = setup();
    await expect(loader.loadClip('demo_act', 'c2')).resolves.toMatchObject({ id: 'c2' });
  });

  it('when the browser has no crypto.subtle the hash check is skipped (size is still checked)', async () => {
    const damaged = bytesOf('pretend this is a wav fILE');
    const { fetchStub } = fakeServer({
      './audio/demo_act/manifest.web.json': JSON.stringify(manifestOf()),
      './audio/demo_act/c1.wav': damaged,
    });
    const loader = createAudioLoader({ fetch: fetchStub, audioContext: { decodeAudioData: async () => 'ok' }, digest: async () => null });
    await expect(loader.loadClip('demo_act', 'c1')).resolves.toMatchObject({ buffer: 'ok' });
    expect(await sha256Hex(bytesOf('x'), {})).toBeNull();
    expect(await sha256Hex(bytesOf('abc'))).toBe(createHash('sha256').update('abc').digest('hex'));
  });

  it('a clip the decoder rejects is AudioClipCorruptError with the cause attached', async () => {
    const boom = new Error('EncodingError');
    const { loader } = setup({ decode: async () => { throw boom; } });
    const error = await loader.loadClip('demo_act', 'c1').catch((e) => e);
    expect(error).toBeInstanceOf(AudioClipCorruptError);
    expect(error.cause).toBe(boom);
  });

  it('no AudioContext in the browser: AudioUnavailableError', async () => {
    const { fetchStub } = fakeServer({
      './audio/demo_act/manifest.web.json': JSON.stringify(manifestOf()),
      './audio/demo_act/c1.wav': clipBytes,
    });
    const loader = createAudioLoader({ fetch: fetchStub }); // node has no AudioContext
    await expect(loader.loadClip('demo_act', 'c1')).rejects.toBeInstanceOf(AudioUnavailableError);
  });

  it('getAudioContext is called lazily and only once', async () => {
    const { fetchStub } = fakeServer({
      './audio/demo_act/manifest.web.json': JSON.stringify(manifestOf()),
      './audio/demo_act/c1.wav': clipBytes,
    });
    const getAudioContext = vi.fn(() => ({ decodeAudioData: async () => 'ok' }));
    const loader = createAudioLoader({ fetch: fetchStub, getAudioContext });
    expect(getAudioContext).not.toHaveBeenCalled();
    await loader.loadClip('demo_act', 'c1');
    loader.clearCache();
    await loader.loadClip('demo_act', 'c1');
    expect(getAudioContext).toHaveBeenCalledTimes(1);
  });

  it('clearCache makes the next call fetch again', async () => {
    const { loader, calls } = setup();
    await loader.loadClip('demo_act', 'c1');
    loader.clearCache();
    await loader.loadClip('demo_act', 'c1');
    expect(calls.filter((u) => u.endsWith('c1.wav'))).toHaveLength(2);
  });

  it('without fetch the loader says so (AudioUnavailableError)', async () => {
    const loader = createAudioLoader({ fetch: null });
    await expect(loader.loadManifest('demo_act')).rejects.toBeInstanceOf(AudioUnavailableError);
  });
});

describe('same-origin only', () => {
  it('rejects an audioRoot that points to another site', () => {
    for (const root of ['https://cdn.example/audio/', 'http://x/', '//cdn.example/audio/', 'data:audio/wav;base64,AAAA', '']) {
      expect(() => createAudioLoader({ audioRoot: root, fetch: vi.fn() }), root).toThrow(TypeError);
    }
    expect(() => createAudioLoader({ audioRoot: '/audio/', fetch: vi.fn() })).not.toThrow();
    expect(() => createAudioLoader({ audioRoot: './audio', fetch: vi.fn() })).not.toThrow();
  });

  it('every url it requests starts with the audio root', async () => {
    const { loader, calls } = setup();
    await loader.loadClip('demo_act', 'c1');
    await loader.loadClip('demo_act', 'c2');
    for (const url of calls) expect(url.startsWith('./audio/'), url).toBe(true);
  });

  it('the errors are typed AudioError subclasses with a code', () => {
    expect(new AudioClipMissingError('x')).toBeInstanceOf(AudioError);
    expect([new AudioManifestError('x'), new AudioClipMissingError('x'), new AudioClipCorruptError('x'), new AudioUnavailableError('x')].map((e) => e.code))
      .toEqual(['manifest', 'missing', 'corrupt', 'unavailable']);
  });
});
