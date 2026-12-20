// Test harness: an in-memory database, a controllable clock and a tiny cookie-aware client around app.inject().
import { readFileSync } from 'node:fs';
import { buildApp, CSRF_HEADER, COOKIE } from '../../server/app.js';
import { MODE_HEADER } from '../../server/services.js';
import { openDb } from '../../server/db.js';
import { createNodeAdapter } from '../../server/dbAdapter.js';
import { createWorkerApp } from '../../worker/app.js';

const safeJson = (t) => { try { return JSON.parse(t); } catch { return t; } };
/** Wraps the Workers app in the part of Fastify's test API the tests use (app.inject / app.close). */
function workerTarget(db, clock, ipLimit, env) {
  if (!db.kind) db.exec(readFileSync('worker/migrations/0002_rate_limits.sql', 'utf8')); // the Workers-only table (the Node server keeps its limiter in memory)
  const adapter = db.kind ? db : createNodeAdapter(db);
  const w = createWorkerApp({ db: adapter, now: () => new Date(clock.t), ipLimit, env: { NODE_ENV: 'test', AUDHAT_TOKEN_PEPPER: 'test-pepper-test-pepper-test-pepper-0123', ...env } });
  const app = {
    async inject({ method, url, payload, remoteAddress, headers = {} }) {
      const h = new Headers(headers);
      if (remoteAddress) h.set('cf-connecting-ip', remoteAddress);
      if (!h.has('host')) h.set('host', 'localhost:80');
      let body;
      if (payload !== undefined && !['GET', 'HEAD'].includes(method)) { body = typeof payload === 'string' ? payload : JSON.stringify(payload); if (!h.has('content-type')) h.set('content-type', 'application/json'); }
      const res = await w.fetch(new Request(`http://localhost${url}`, { method, headers: h, body }));
      const text = await res.text();
      const cookies = res.headers.getSetCookie().map((c) => { const [nv] = c.split(';'); const i = nv.indexOf('='); return { name: nv.slice(0, i), value: decodeURIComponent(nv.slice(i + 1)) }; });
      return { statusCode: res.status, body: text, headers: Object.fromEntries(res.headers), cookies };
    },
    close: async () => {},
  };
  return { app, svc: w.svc, routeTable: w.routeTable };
}
export const PW = 'correct-horse-1';
export function makeServer({ ipLimit = { max: 1000, windowMs: 600000 }, env = {}, dbPath = ':memory:', adapter = null } = {}) {
  const clock = { t: Date.parse('2026-12-03T09:00:00.000Z') };
  const db = adapter ?? openDb(dbPath); // `adapter`: run the same server on another database adapter (tests/d1 passes a local Cloudflare D1)
  // AUDHAT_TEST_TARGET=worker runs the same tests against the Cloudflare Workers app (Hono, WebCrypto, D1-style rate limit) on top of the node:sqlite adapter: `npm run test:worker-target`
  const { app, svc, routeTable } = process.env.AUDHAT_TEST_TARGET === 'worker' ? workerTarget(db, clock, ipLimit, env) : buildApp({ db, now: () => new Date(clock.t), ipLimit, env: { NODE_ENV: 'test', ...env } });
  const advance = (ms) => { clock.t += ms; };
  const client = (ip = '10.0.0.1') => {
    let cookie = null; let mode = null; // `mode` = the X-Audhat-Mode header every call sends (an expert must send one; admin / client / caregiver need none)
    const call = async (method, url, payload, { csrf = true, headers = {}, raw = false } = {}) => {
      const res = await app.inject({ method, url, payload: payload === undefined ? undefined : payload, remoteAddress: ip, headers: { ...(csrf ? { [CSRF_HEADER]: '1' } : {}), ...(cookie ? { cookie: `${COOKIE}=${cookie}` } : {}), ...(mode ? { [MODE_HEADER]: mode } : {}), ...headers } });
      const set = res.cookies.find((c) => c.name === COOKIE);
      if (set) cookie = set.value || null;
      return raw ? res : { status: res.statusCode, body: res.body ? safeJson(res.body) : null, headers: res.headers, res };
    };
    return { call, get: (u, o) => call('GET', u, undefined, o), post: (u, p, o) => call('POST', u, p ?? {}, o), put: (u, p, o) => call('PUT', u, p, o), del: (u, p, o) => call('DELETE', u, p, o), get cookie() { return cookie; }, set cookie(v) { cookie = v; }, get mode() { return mode; }, set mode(v) { mode = v; }, as(m) { mode = m; return this; } };
  };
  const admin = async (loginId = 'root.admin', password = PW) => { await svc.createAdmin({ loginId, password }); const c = client(); await c.post('/auth/login', { loginId, password }); return c; };
  /** Accounts made through the real endpoints. The admin creates experts (`roles` lists the modes the test uses: the account is an expert with all three; `c.mode` starts as the first one);
   *  a client is issued by an expert in issuer mode (`ownerDesignerCode` = that expert; a fresh expert is made when none is given) and comes with its caregiver code.
   *  Returns { code, c (logged in), loginId, password, activationCode, caregiver? } */
  const experts = new Map();
  let autoExpert = 0;
  const activateAndLogin = async (activationCode, loginId, password, profile) => {
    const c = client();
    const a = await c.post('/auth/activate', { code: activationCode, loginId, password, ...(profile ?? {}) });
    if (a.status !== 200) throw new Error(`activate failed ${a.status} ${JSON.stringify(a.body)}`);
    const l = await c.post('/auth/login', { loginId, password });
    if (l.status !== 200) throw new Error(`login failed ${l.status}`);
    return { c, loginId: a.body.loginId };
  };
  const account = async (creator, roles, loginId, { password = PW, subject = false, ownerDesignerCode, caregiverLoginId, profile = { name: '가상내담자', birthDate: '2000-01-01' } } = {}) => {
    if (subject) {
      let owner = ownerDesignerCode ? experts.get(ownerDesignerCode) : null;
      if (!owner) { autoExpert += 1; owner = await account(creator, ['issuer'], `auto.expert.${autoExpert}`); }
      const r = await owner.c.call('POST', '/clients', {}, { headers: { [MODE_HEADER]: 'issuer' } });
      if (r.status !== 201) throw new Error(`issue failed ${r.status} ${JSON.stringify(r.body)}`);
      const { c, loginId: id } = await activateAndLogin(r.body.client.activationCode, loginId, password, profile);
      const acc = { code: r.body.client.code, c, loginId: id, password, activationCode: r.body.client.activationCode, caregiver: { code: r.body.caregiver.code, activationCode: r.body.caregiver.activationCode }, owner };
      if (caregiverLoginId) acc.caregiver.c = (await activateAndLogin(r.body.caregiver.activationCode, caregiverLoginId, password)).c;
      return acc;
    }
    const r = await creator.post('/experts', {});
    if (r.status !== 201) throw new Error(`create failed ${r.status} ${JSON.stringify(r.body)}`);
    const { c, loginId: id } = await activateAndLogin(r.body.activationCode, loginId, password);
    c.mode = (roles ?? ['counselor'])[0];
    const acc = { code: r.body.code, c, loginId: id, password, activationCode: r.body.activationCode };
    experts.set(acc.code, acc);
    return acc;
  };
  return { app, svc, routeTable, db, clock, advance, client, admin, account, close: () => app.close() };
}
export const rec = (id, over = {}) => ({ id, userId: 'ignored', activityId: 'song_word', sessionId: `sess-${id}`, kind: 'session', recordedAt: '2026-12-03T00:30:00.000Z', mode: 'regular', data: { units: [{ id: 'a', tags: ['HIT'], measures: { rt_ms: 500 }, attrs: {} }, { id: 'b', tags: ['OMI'], measures: {}, attrs: {} }] }, ...over });
export const SETTINGS = (n = 10) => ({ schemaVersion: 1, settingsVersion: 0, savedAt: null, note: '', activityScoreWeights: { song_word: { correct: n, errors: { OMI: 2, LAT: 1 } } }, calcValueMaps: {}, indicatorMaps: {}, elementMaps: {}, activityElementLinks: {}, tagThresholds: {} });
