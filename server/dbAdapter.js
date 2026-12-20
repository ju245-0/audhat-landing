// The database as the domain code sees it: an ASYNC adapter { one, all, run, batch, tx }. Two implementations:
//   - node:sqlite (this file, `createNodeAdapter`): used by the Node/Fastify server and by the tests. It wraps the synchronous DatabaseSync.
//   - Cloudflare D1 (`worker/d1Adapter.js`): the same methods over the D1 binding.
// Contract (both implementations):
//   one(sql, ...params)  -> the first row or null
//   all(sql, ...params)  -> array of rows
//   run(sql, ...params)  -> { changes, lastInsertRowid }
//   batch([{ sql, params }, ...]) -> [{ changes, lastInsertRowid, rows }, ...]   ALL statements or none (one transaction on node:sqlite, db.batch() on D1)
//   tx(fn)               -> node:sqlite ONLY: runs the async fn in one transaction with the reads and writes serialized (BEGIN IMMEDIATE ... COMMIT).
//                           D1 has no interactive transactions, so its adapter throws; code that must work on D1 uses batch() with SQL conditions instead.
//   kind                 -> 'node' | 'd1'
import { AsyncLocalStorage } from 'node:async_hooks';

export function isAdapter(db) { return db && typeof db.one === 'function' && typeof db.batch === 'function'; }

/** Wrap a node:sqlite DatabaseSync (from openDb). The raw connection stays available as `.raw` (tests and the CLI use it for direct checks). */
export function createNodeAdapter(db) {
  if (isAdapter(db)) return db;
  const inTx = new AsyncLocalStorage();
  let tail = Promise.resolve(); // the queue of exclusive sections (transactions and batches): one at a time on the one connection
  const wait = () => (inTx.getStore() ? undefined : tail); // anything outside the open transaction waits until it is finished, so it can never end up inside it
  const info = (r) => ({ changes: Number(r.changes ?? 0), lastInsertRowid: r.lastInsertRowid });

  async function exclusive(fn) {
    const prev = tail; let release;
    tail = new Promise((resolve) => { release = resolve; });
    await prev.catch(() => {});
    try { return await inTx.run(true, fn); } finally { release(); }
  }
  const begin = () => db.exec('BEGIN IMMEDIATE');
  async function inTransaction(fn) {
    begin();
    try { const out = await fn(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  return {
    kind: 'node',
    raw: db,
    async one(sql, ...p) { await wait(); return db.prepare(sql).get(...p) ?? null; },
    async all(sql, ...p) { await wait(); return db.prepare(sql).all(...p); },
    async run(sql, ...p) { await wait(); return info(db.prepare(sql).run(...p)); },
    async batch(statements) {
      const go = () => statements.map(({ sql, params = [] }) => {
        const st = db.prepare(sql);
        if (/^\s*(SELECT|WITH)\b/i.test(sql) || /\bRETURNING\b/i.test(sql)) return { changes: 0, lastInsertRowid: null, rows: st.all(...params) };
        return { ...info(st.run(...params)), rows: [] };
      });
      if (inTx.getStore()) return go(); // already inside tx(): that transaction decides
      return exclusive(() => inTransaction(go));
    },
    async tx(fn) {
      if (inTx.getStore()) return fn(); // a nested call joins the running transaction
      return exclusive(() => inTransaction(fn));
    },
  };
}
