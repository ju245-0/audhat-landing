// Phase B1: fetch wrapper, upload queue (201/200/409/422/network/401), synced storage, settings loading with fallback.
import { describe, expect, it } from 'vitest';
import { ApiNetworkError, createApiClient, createMemoryStorage, createSettingsLoader, createSyncedStorage, createUploadQueue } from '../../src/storage/index.js';

const res = (status, body = {}) => ({ status, json: async () => body });
const memKv = () => { const m = new Map(); return { get: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), set: (k, v) => m.set(k, JSON.stringify(v)), raw: m }; };
const rec = (over = {}) => ({ userId: 'S-0001', activityId: 'dictation', sessionId: 's1', kind: 'session', mode: 'regular', recordedAt: '2026-12-01T00:00:00.000Z', data: { units: [], text: '비밀 내용' }, ...over });
/** a fake server: handler(method, path, body) -> Response-like; every call is logged */
const fakeFetch = (handler) => { const calls = []; const fn = async (url, init) => { const body = init.body ? JSON.parse(init.body) : undefined; calls.push({ url, method: init.method, headers: init.headers, body }); return handler(init.method, url, body); }; fn.calls = calls; return fn; };

describe('fetch wrapper', () => {
  it('writes carry the CSRF header and a JSON body, reads do not; cookies go with the call (same origin)', async () => {
    const f = fakeFetch(() => res(200, { ok: true }));
    const api = createApiClient({ fetchFn: f });
    await api.get('/me'); await api.post('/records', { record: { a: 1 } });
    expect(f.calls[0].headers['X-Audhat-Csrf']).toBeUndefined();
    expect(f.calls[1].headers['X-Audhat-Csrf']).toBe('1');
    expect(f.calls[1].body).toEqual({ record: { a: 1 } });
  });
  it('a 401 calls onUnauthorized (except for anonymous calls such as login); a network failure throws ApiNetworkError', async () => {
    let lost = 0;
    const api = createApiClient({ fetchFn: async () => res(401, { error: 'unauthorized' }), onUnauthorized: () => { lost += 1; } });
    expect((await api.get('/me')).status).toBe(401); expect(lost).toBe(1);
    await api.post('/auth/login', {}, { anonymous: true }); expect(lost).toBe(1);
    const down = createApiClient({ fetchFn: async () => { throw new TypeError('Failed to fetch'); } });
    await expect(down.get('/me')).rejects.toBeInstanceOf(ApiNetworkError);
  });
});

describe('upload queue', () => {
  const setup = async (handler, { kv = memKv(), now = () => 1000 } = {}) => {
    const inner = createMemoryStorage();
    const id = await inner.saveRecord(rec());
    const fetchFn = fakeFetch(handler);
    const q = createUploadQueue({ api: createApiClient({ fetchFn }), load: async (i) => (await inner.getRecords({ ids: [i] }))[0] ?? null, kv, userCode: 'S-0001', now, autoRetry: false });
    return { inner, id, q, fetchFn, kv };
  };
  it('201 and 200 both finish the entry (the queue empties, the id is remembered as sent)', async () => {
    for (const status of [201, 200]) {
      const s = await setup(() => res(status));
      await s.q.enqueue(s.id);
      expect(s.q.status()).toMatchObject({ pending: 0, conflict: 0, invalid: 0 });
      expect(s.q.isSent(s.id)).toBe(true);
      expect(s.fetchFn.calls[0].body.record.id).toBe(s.id); // the stable client record id goes up
    }
  });
  it('409: the local record stays untouched, marked conflict, with a Korean notice; it is never sent again', async () => {
    const s = await setup(() => res(409, { error: 'record_conflict' }));
    await s.q.enqueue(s.id); await s.q.flush({ force: true });
    expect(s.q.status().conflict).toBe(1); expect(s.q.status().message).toMatch(/같은 번호의 다른 기록/);
    expect(s.fetchFn.calls).toHaveLength(1);
    expect((await s.inner.getRecords({ ids: [s.id] }))[0].data.text).toBe('비밀 내용');
  });
  it('422 (and 403): local copy kept, marked invalid with a notice', async () => {
    const s = await setup(() => res(422, { error: 'bad_record', message: '형식이 달라요' }));
    await s.q.enqueue(s.id);
    expect(s.q.status()).toMatchObject({ invalid: 1, pending: 0 }); expect(s.q.status().message).toMatch(/받지 않았어요/);
    expect(await s.inner.getRecords({ ids: [s.id] })).toHaveLength(1);
  });
  it('network failure and 5xx: stays pending, backs off, goes through when the server is back; the queue survives a reload', async () => {
    let up = false; let t = 1000;
    const s = await setup(() => (up ? res(201) : res(503)), { now: () => t });
    await s.q.enqueue(s.id);
    expect(s.q.status().pending).toBe(1);
    await s.q.flush(); expect(s.fetchFn.calls).toHaveLength(1); // not due yet: backoff
    const reloaded = createUploadQueue({ api: createApiClient({ fetchFn: s.fetchFn }), load: async (i) => (await s.inner.getRecords({ ids: [i] }))[0], kv: s.kv, userCode: 'S-0001', now: () => t, autoRetry: false });
    expect(reloaded.status().pending).toBe(1); // read back from the key-value store
    up = true; t += 10 * 60 * 1000;
    await reloaded.flush();
    expect(reloaded.status().pending).toBe(0);
    const down = await setup(async () => { throw new TypeError('offline'); });
    await down.q.enqueue(down.id);
    expect(down.q.status()).toMatchObject({ pending: 1, offline: true });
  });
  it('401 pauses (nothing is lost) and resume() after a login sends it', async () => {
    let logged = false;
    const s = await setup(() => (logged ? res(201) : res(401)));
    await s.q.enqueue(s.id);
    expect(s.q.status()).toMatchObject({ paused: true, pending: 1 });
    logged = true; await s.q.flush(); expect(s.q.status().pending).toBe(1); // still paused
    await s.q.resume(); expect(s.q.status()).toMatchObject({ paused: false, pending: 0 });
  });
  it('the persisted queue holds ids and states only, never record content', async () => {
    const s = await setup(() => res(503));
    await s.q.enqueue(s.id);
    expect([...s.kv.raw.values()].join('')).not.toMatch(/비밀 내용|S-0001"|dictation/);
  });
});

describe('synced storage', () => {
  const make = (handler = () => res(201)) => { const inner = createMemoryStorage(); const fetchFn = fakeFetch(handler); const kv = memKv(); const synced = createSyncedStorage({ inner, api: createApiClient({ fetchFn }), userCode: 'S-0001', kv, autoRetry: false, stamp: () => ({ ownerType: 'DESIGNER', ownerId: 'D-0001', version: 3, source: 'server' }) }); return { inner, fetchFn, synced }; };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  it('saves locally first, uploads session records, stamps the settings actually used, never sends in-progress flow records', async () => {
    const { inner, fetchFn, synced } = make();
    const flowId = await synced.saveRecord(rec({ kind: 'flow', data: { status: 'in_progress' } }));
    await settle(); expect(fetchFn.calls).toHaveLength(0);
    await synced.saveRecord(rec({ id: flowId, kind: 'flow', data: { status: 'completed' } }));
    await synced.saveRecord(rec());
    await settle(); await settle();
    expect(fetchFn.calls).toHaveLength(2);
    expect(fetchFn.calls[1].body.record.settingsUsed).toMatchObject({ ownerType: 'DESIGNER', version: 3 });
    expect((await inner.getRecords({})).every((r) => r.settingsUsed?.version === 3)).toBe(true);
    expect(JSON.stringify(fetchFn.calls)).not.toMatch(/"score"|activityScore/); // scores are never part of an upload
  });
  it('a day record saved again after it is final (resultsViewedAt) is not uploaded twice (no 409), and the local copy is the newest', async () => {
    const { inner, fetchFn, synced } = make();
    const id = await synced.saveRecord(rec({ kind: 'flow', data: { status: 'completed' } }));
    await settle(); await settle();
    await synced.saveRecord(rec({ id, kind: 'flow', data: { status: 'completed', resultsViewedAt: 'x' } }));
    await settle(); await settle();
    expect(fetchFn.calls).toHaveLength(1);
    expect((await inner.getRecords({ ids: [id] }))[0].data.resultsViewedAt).toBe('x');
  });
  it('a failed upload never loses the local record', async () => {
    const { inner, synced } = make(() => res(500));
    await synced.saveRecord(rec()); await settle();
    expect(await inner.getRecords({})).toHaveLength(1);
  });
  it('mergeFromServer adds missing server records by clientRecordId and never changes a local one', async () => {
    const serverRecs = [{ clientRecordId: 'a', record: rec({ id: 'a', sessionId: 'from-server' }) }, { clientRecordId: 'b', record: rec({ id: 'b', data: { units: [], text: 'server version' } }) }];
    const { inner, synced } = make((m, url) => (url === '/my/records' ? res(200, { records: serverRecs }) : res(201)));
    await inner.saveRecord(rec({ id: 'b', data: { units: [], text: 'local version' } }));
    const r = await synced.mergeFromServer();
    expect(r).toEqual({ added: 1, ok: true });
    const all = await inner.getRecords({});
    expect(all.map((x) => x.id).sort()).toEqual(['a', 'b']);
    expect(all.find((x) => x.id === 'b').data.text).toBe('local version');
    expect(synced.queue.isSent('a')).toBe(true); // already on the server: not uploaded again
  });
  it('queueUnsent picks up local final records that were never queued (saved before login or while logged out)', async () => {
    const { inner, fetchFn, synced } = make();
    await inner.saveRecord(rec({ id: 'old1' })); await inner.saveRecord(rec({ id: 'old2', kind: 'flow', data: { status: 'in_progress' } })); await inner.saveRecord(rec({ id: 'other', userId: 'S-0002' }));
    expect(await synced.queueUnsent()).toBe(1);
    expect(fetchFn.calls.map((c) => c.body.record.id)).toEqual(['old1']);
  });
});

describe('settings from the server, with fallback', () => {
  const doc = { schemaVersion: 1, settingsVersion: 4 };
  it('loads from the server, applies it and caches it; offline = the cached copy of the SAME user; otherwise built-in', async () => {
    const kv = memKv(); const applied = [];
    const ok = createApiClient({ fetchFn: async () => res(200, { document: doc, settingsUsed: { ownerType: 'DESIGNER', ownerId: 'D-0001', version: 4, isActive: true } }) });
    const a = createSettingsLoader({ api: ok, kv, userCode: 'S-0001', apply: (d) => applied.push(d) });
    expect(await a.load()).toMatchObject({ source: 'server', version: 4 }); expect(applied.at(-1)).toEqual(doc);
    const down = createApiClient({ fetchFn: async () => { throw new TypeError('offline'); } });
    const b = createSettingsLoader({ api: down, kv, userCode: 'S-0001', apply: (d) => applied.push(d) });
    expect(await b.load()).toMatchObject({ source: 'cache', version: 4 }); expect(applied.at(-1)).toEqual(doc);
    const other = createSettingsLoader({ api: down, kv, userCode: 'S-0002', apply: (d) => applied.push(d) });
    expect(await other.load()).toMatchObject({ source: 'builtin', ownerType: 'CONFIG' }); expect(applied.at(-1)).toBeNull();
    const failing = createSettingsLoader({ api: createApiClient({ fetchFn: async () => res(500) }), kv, userCode: 'S-0001', apply: () => {} });
    expect((await failing.load()).source).toBe('cache');
    expect(b.stamp()).toMatchObject({ ownerType: 'DESIGNER', version: 4, source: 'cache' }); // records carry what was really used
  });
});
