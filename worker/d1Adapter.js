// The database adapter (contract: server/dbAdapter.js) over a Cloudflare D1 binding (env.DB). Pure JS, no Node APIs: it also runs in Workers.
// D1 has NO interactive transactions: `tx` is not available. Every change is one batch(), which D1 runs as one transaction (all statements or none), statements in order on one connection
// (so `changes()` and `last_insert_rowid()` refer to the statement before, which the batches in server/services.js rely on).
const norm = (params) => params.map((p) => (p === undefined ? null : p));

/** `onMeta({ rowsRead, rowsWritten })` (optional) is called for every statement's result: D1 bills by rows read and rows written (an index entry counts as a written row), so tests count them per request. */
export function createD1Adapter(d1, { onMeta } = {}) {
  if (!d1 || typeof d1.prepare !== 'function') throw new TypeError('createD1Adapter needs a D1 database binding');
  const bound = (sql, params = []) => d1.prepare(sql).bind(...norm(params));
  const info = (r) => {
    onMeta?.({ rowsRead: Number(r.meta?.rows_read ?? 0), rowsWritten: Number(r.meta?.rows_written ?? 0) });
    return info0(r);
  };
  const info0 = (r) => ({ changes: Number(r.meta?.changes ?? 0), lastInsertRowid: r.meta?.last_row_id ?? null });
  return {
    kind: 'd1',
    async one(sql, ...p) { const r = await bound(sql, p).all(); info(r); return r.results?.[0] ?? null; },
    async all(sql, ...p) { const r = await bound(sql, p).all(); info(r); return r.results ?? []; },
    async run(sql, ...p) { return info(await bound(sql, p).run()); },
    async batch(statements) {
      if (statements.length === 0) return [];
      const results = await d1.batch(statements.map(({ sql, params = [] }) => bound(sql, params)));
      return results.map((r) => ({ ...info(r), rows: r.results ?? [] }));
    },
    async tx() { throw new Error('D1 has no interactive transactions: use batch()'); },
  };
}
