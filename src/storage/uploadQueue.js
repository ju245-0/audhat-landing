// Upload queue: local-first. A record is ALWAYS saved on this device first; the queue only remembers WHICH record ids still have to go to the
// server (the record itself stays in the local storage). Survives reloads (the queue lives in a small key-value store, localStorage in the browser).
// Per id: pending (try again later) | conflict (409: the server has other content under that id; local copy kept, never overwritten)
//         | invalid (422/403: the server refused it; local copy kept). Done (201/200) entries are removed.
// 401 = paused until the person logs in again. Network trouble / 5xx = retry with backoff, and again at the next app start.
import { ApiNetworkError } from './serverApi.js';

export const STATUS = Object.freeze({ PENDING: 'pending', CONFLICT: 'conflict', INVALID: 'invalid' });
const BACKOFF_MS = [5000, 15000, 60000, 300000];

/** key-value store over localStorage (or memory when it is missing). Only this module family touches it. */
export function createLocalKv({ storageObject = globalThis.localStorage, prefix = 'audhat.' } = {}) {
  const memory = new Map();
  const ok = () => { try { return Boolean(storageObject); } catch { return false; } };
  return {
    get(key) { try { const t = ok() ? storageObject.getItem(prefix + key) : memory.get(key); return t == null ? null : JSON.parse(t); } catch { return null; } },
    set(key, value) { try { const t = JSON.stringify(value); if (ok()) storageObject.setItem(prefix + key, t); else memory.set(key, t); } catch { /* full or blocked: the queue is rebuilt from local records next start */ } },
  };
}

export function createUploadQueue({ api, load, kv = createLocalKv(), userCode, now = () => Date.now(), timers = { set: (fn, ms) => globalThis.setTimeout(fn, ms), clear: (id) => globalThis.clearTimeout(id) }, autoRetry = true }) {
  const key = `queue.${userCode}`;
  const listeners = new Set();
  let entries = kv.get(key) ?? {};
  const sentKey = `sent.${userCode}`;
  const sent = new Set(kv.get(sentKey) ?? []); // ids the server already has (so they are not sent again at every start)
  const markSent = (id) => { sent.add(id); kv.set(sentKey, [...sent]); };
  let paused = false; let offline = false; let running = null; let timer = null; let lastMessage = '';
  const save = () => { kv.set(key, entries); };
  const emit = () => { for (const l of listeners) l(status()); };

  function status() {
    const list = Object.values(entries);
    return { pending: list.filter((e) => e.status === STATUS.PENDING).length, conflict: list.filter((e) => e.status === STATUS.CONFLICT).length, invalid: list.filter((e) => e.status === STATUS.INVALID).length, paused, offline, message: lastMessage };
  }
  function enqueue(id) {
    if (!entries[id]) { entries[id] = { status: STATUS.PENDING, attempts: 0, nextAt: 0 }; save(); emit(); }
    return flush();
  }
  function schedule() {
    if (!autoRetry || paused) return;
    if (timer !== null) { timers.clear(timer); timer = null; }
    const due = Object.values(entries).filter((e) => e.status === STATUS.PENDING);
    if (!due.length) return;
    const wait = Math.max(1000, Math.min(...due.map((e) => e.nextAt)) - now());
    timer = timers.set(() => { timer = null; flush(); }, wait);
  }
  /** Try every due pending record once. Never throws. One flush at a time. */
  function flush({ force = false } = {}) {
    if (running) return running;
    running = (async () => {
      await null; // let `running` be assigned before the work (and its finally) can run
      try {
        let progressed = true; let stop = false;
        while (progressed && !stop) { // rescan: a record queued while this flush was running is picked up in the same run
        progressed = false;
        for (const id of Object.keys(entries)) {
          const e = entries[id];
          if (!e || e.status !== STATUS.PENDING || (!force && e.nextAt > now()) || paused) continue;
          const record = await load(id);
          if (!record) { delete entries[id]; progressed = true; continue; } // the local copy is gone: nothing to send
          let res;
          try { res = await api.post('/records', { record }); } catch (err) {
            if (!(err instanceof ApiNetworkError)) throw err;
            offline = true; e.attempts += 1; e.nextAt = now() + BACKOFF_MS[Math.min(e.attempts - 1, BACKOFF_MS.length - 1)]; lastMessage = '서버에 연결할 수 없어요. 기록은 이 기기에 안전하게 있고 나중에 다시 보내요.'; stop = true; break;
          }
          offline = false;
          if (res.status === 201 || res.status === 200) { delete entries[id]; markSent(id); lastMessage = ''; progressed = true; } else if (res.status === 401) { paused = true; lastMessage = '로그인이 필요해요. 로그인하면 남은 기록을 보내요.'; stop = true; break; } else if (res.status === 409) { e.status = STATUS.CONFLICT; progressed = true; lastMessage = '서버에 같은 번호의 다른 기록이 있어 보내지 못했어요. 이 기기의 기록은 그대로 두었어요.'; } else if (res.status === 422 || res.status === 403) { e.status = STATUS.INVALID; progressed = true; e.reason = res.body?.message ?? ''; lastMessage = '서버가 이 기록을 받지 않았어요. 이 기기의 기록은 그대로 두었어요.'; } else { e.attempts += 1; e.nextAt = now() + BACKOFF_MS[Math.min(e.attempts - 1, BACKOFF_MS.length - 1)]; lastMessage = '서버가 바빠요. 잠시 뒤 다시 보내요.'; stop = true; break; }
        }
        }
      } finally { save(); running = null; emit(); schedule(); }
    })();
    return running;
  }
  /** After a login: lift the pause and send what is waiting. */
  function resume() { paused = false; lastMessage = ''; for (const e of Object.values(entries)) if (e.status === STATUS.PENDING) e.nextAt = 0; emit(); return flush(); }
  function stop() { if (timer !== null) { timers.clear(timer); timer = null; } }
  const ids = (st) => Object.keys(entries).filter((i) => entries[i].status === st);
  return { markSent, isSent: (id) => sent.has(id), enqueue, flush, resume, stop, status, onChange: (l) => { listeners.add(l); return () => listeners.delete(l); }, ids, has: (id) => Boolean(entries[id]), pause() { paused = true; stop(); emit(); } };
}
