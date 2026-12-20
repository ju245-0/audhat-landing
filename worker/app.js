// The Cloudflare Workers entry: the same routes (server/routes.js) and services (server/services.js) as the Node server, served by Hono over D1.
// This file is the glue that Fastify gives the Node server for free: body reading, request-shape checks (precompiled, no eval), CSRF, the auth hook order, cookies, error answers, security headers.
import { Hono } from 'hono';
import { registerRoutes, createAuth, cookieOptions, CSP, COOKIE, CSRF_HEADER } from '../server/routes.js';
import { createServices } from '../server/services.js';
import { HttpError } from '../server/common.js';
import { hstsEnabled, HSTS_VALUE, isDevMode, startupProblem } from '../server/config.js';
import * as V from './validators.generated.js';
import { createWebCrypto, scryptParamsFromEnv } from './webCrypto.js';

const BODY_LIMIT = 2 * 1024 * 1024;
const j = (status, payload) => ({ status, payload });
class RequestError extends Error { constructor(statusCode) { super(`request ${statusCode}`); this.statusCode = statusCode; } }

const parseCookies = (header) => {
  const out = {};
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim(); const v = part.slice(i + 1).trim();
    if (!(k in out)) { try { out[k] = decodeURIComponent(v); } catch { out[k] = v; } }
  }
  return out;
};
const serializeCookie = (name, value, o = {}) => [
  `${name}=${encodeURIComponent(value)}`,
  o.maxAge != null && `Max-Age=${Math.floor(o.maxAge)}`,
  o.path && `Path=${o.path}`,
  o.expires && `Expires=${o.expires.toUTCString()}`,
  o.httpOnly && 'HttpOnly',
  o.secure && 'Secure',
  o.sameSite && `SameSite=${o.sameSite[0].toUpperCase()}${o.sameSite.slice(1)}`,
].filter(Boolean).join('; ');

function makeReply() {
  const r = { status: 200, headers: {}, cookies: [], payload: undefined, sent: false };
  r.code = (n) => { r.status = n; return r; };
  r.header = (k, v) => { r.headers[k] = v; return r; };
  r.send = (p) => { r.payload = p; r.sent = true; return r; };
  r.setCookie = (name, value, o) => { r.cookies.push(serializeCookie(name, value, o)); return r; };
  r.clearCookie = (name, o) => { r.cookies.push(serializeCookie(name, '', { ...o, expires: new Date(0) })); return r; };
  return r;
}

const errorAnswer = (err) => {
  if (err instanceof HttpError) return j(err.status, { error: err.code, message: err.message });
  if (err?.validation) return j(422, { error: 'invalid_request', message: '요청 형식이 맞지 않아요' });
  if (err?.statusCode === 413) return j(413, { error: 'too_large', message: '요청이 너무 커요' });
  if (err?.statusCode && err.statusCode < 500) return j(err.statusCode, { error: 'bad_request', message: '요청을 처리할 수 없어요' });
  console.error('server_error', String(err?.message ?? err)); // never the request or the stack to the client
  return j(500, { error: 'server_error', message: '서버에서 문제가 생겼어요' });
};

/** db = an adapter (worker/d1Adapter.js, or the node adapter in tests); env = the Workers env strings; assets = env.ASSETS (static files) or null. */
export function createWorkerApp({ db, env = {}, now = () => new Date(), ipLimit = { max: 30, windowMs: 10 * 60 * 1000 }, assets = null, crypto = null } = {}) {
  let configProblem = null; let scrypt;
  try { scrypt = scryptParamsFromEnv(env); } catch (e) { configProblem = e.message; }
  const svc = createServices({ db, now, crypto: crypto ?? createWebCrypto(env.AUDHAT_TOKEN_PEPPER ?? '', scrypt) });
  const secureCookie = !isDevMode(env);
  const hsts = hstsEnabled(env);
  const allowedOrigins = new Set((env.AUDHAT_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  const { auth, ANY_MODE } = createAuth(svc);

  // per-IP limit: a fixed-window counter in D1 (the Node server keeps a sliding window in memory; that cannot be shared between isolates)
  const limit = async (req, reply) => {
    const w = Math.floor(now().getTime() / ipLimit.windowMs);
    const out = await svc.db.batch([
      { sql: 'INSERT INTO rate_limits(key, windowStart, n) VALUES (?, ?, 1) ON CONFLICT(key, windowStart) DO UPDATE SET n = n + 1 RETURNING n', params: [req.ip, w] },
      { sql: 'DELETE FROM rate_limits WHERE windowStart < ?', params: [w - 1] },
    ]);
    if (out[0].rows[0].n > ipLimit.max) return reply.code(429).send({ error: 'rate_limited', message: '잠시 뒤에 다시 시도해 주세요' });
    return undefined;
  };

  // ---- route table filled by the shared route file
  const table = [];
  const reg = (method) => (url, opts, handler) => { if (typeof opts === 'function') { handler = opts; opts = {}; } table.push({ method, url, opts: opts ?? {}, handler }); };
  const registrar = { get: reg('GET'), post: reg('POST'), put: reg('PUT'), delete: reg('DELETE') };
  registerRoutes(registrar, { svc, auth, limit, cookieOpts: () => cookieOptions(secureCookie), ANY_MODE });
  const routeTable = table.flatMap((r) => (r.method === 'GET' ? [r, { ...r, method: 'HEAD' }] : [r])).map((r) => ({ method: r.method, url: r.url, roles: [].concat(r.opts.onRequest ?? []).find((f) => f?.allowedRoles)?.allowedRoles ?? null, public: r.opts.config?.public === true }));
  const undeclared = routeTable.filter((r) => !r.public && !r.roles);
  if (undeclared.length) throw new Error(`routes without a role list: ${undeclared.map((r) => `${r.method} ${r.url}`).join(', ')}`);

  const validate = (route, part, data) => {
    const name = V.SCHEMA_INDEX[`${route.method} ${route.url}`]?.[part];
    if (!name) return;
    if (!V[name](data)) { const e = new Error('validation'); e.validation = true; throw e; }
  };

  const secure = (headers, path) => {
    headers.set('Content-Security-Policy', CSP); headers.set('X-Content-Type-Options', 'nosniff'); headers.set('X-Frame-Options', 'DENY'); headers.set('Referrer-Policy', 'no-referrer');
    if (hsts) headers.set('Strict-Transport-Security', HSTS_VALUE);
    if (!path.startsWith('/assets/')) headers.set('Cache-Control', 'no-store');
    return headers;
  };
  const toResponse = (reply, path) => {
    const headers = secure(new Headers(), path);
    for (const [k, v] of Object.entries(reply.headers)) headers.set(k, v);
    for (const c of reply.cookies) headers.append('Set-Cookie', c);
    if (reply.payload === undefined) return new Response(null, { status: reply.status === 200 ? 204 : reply.status, headers });
    headers.set('Content-Type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(reply.payload), { status: reply.status, headers });
  };

  async function readBody(request, headers) {
    if (['GET', 'HEAD'].includes(request.method)) return undefined;
    const declared = Number(headers['content-length'] ?? 0);
    if (declared > BODY_LIMIT) throw new RequestError(413);
    const text = await request.text();
    if (new TextEncoder().encode(text).length > BODY_LIMIT) throw new RequestError(413);
    if (text === '') { if (/json/i.test(headers['content-type'] ?? '')) throw new RequestError(400); return undefined; }
    if (!/^application\/json/i.test(headers['content-type'] ?? '')) throw new RequestError(415);
    try { return JSON.parse(text); } catch { throw new RequestError(400); }
  }

  async function handle(route, c) {
    const request = c.req.raw; const url = new URL(request.url); const reply = makeReply();
    try {
      const headers = Object.fromEntries(request.headers);
      const query = {};
      for (const [k, v] of url.searchParams) query[k] = k in query ? [].concat(query[k], v) : v;
      const req = { method: request.method, url: url.pathname + url.search, headers, cookies: parseCookies(headers.cookie), ip: headers['cf-connecting-ip'] ?? 'unknown', params: c.req.param(), query, body: undefined, user: undefined };
      // CSRF: every state-changing request needs the custom header AND a same-origin Origin (there is no CORS)
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        const origin = headers.origin;
        const sameOrigin = !origin || allowedOrigins.has(origin) || (() => { try { return new URL(origin).host === new URL(`http://${headers.host ?? url.host}`).host; } catch { return false; } })();
        if (!sameOrigin || headers[CSRF_HEADER] !== '1') return toResponse(reply.code(403).send({ error: 'csrf', message: '요청을 확인할 수 없어요' }), url.pathname);
      }
      for (const hook of [].concat(route.opts.onRequest ?? [])) { await hook(req, reply); if (reply.sent) return toResponse(reply, url.pathname); }
      req.body = await readBody(request, headers);
      validate(route, 'params', req.params); validate(route, 'body', req.body); validate(route, 'querystring', req.query);
      for (const hook of [].concat(route.opts.preHandler ?? [])) { await hook(req, reply); if (reply.sent) return toResponse(reply, url.pathname); }
      const out = await route.handler(req, reply);
      if (!reply.sent && out !== reply) reply.send(out);
      return toResponse(reply, url.pathname);
    } catch (err) {
      const a = errorAnswer(err);
      return toResponse(makeReply().code(a.status).send(a.payload), url.pathname);
    }
  }

  const hono = new Hono({ strict: false });
  for (const route of table) hono.on(route.method, route.url, (c) => handle(route, c));
  hono.notFound(async (c) => {
    const request = c.req.raw; const path = new URL(request.url).pathname;
    if (assets && ['GET', 'HEAD'].includes(request.method) && !path.startsWith('/api')) {
      const res = await assets.fetch(request);
      return new Response(res.body, { status: res.status, headers: secure(new Headers(res.headers), path.startsWith('/assets/') ? '/assets/' : path) });
    }
    return toResponse(makeReply().code(404).send({ error: 'not_found', message: '없는 주소예요' }), path);
  });

  /** Daily housekeeping (Cron Trigger): old sessions and codes, and the rate-limit windows that are over. Returns the number of rows removed. */
  const purge = async () => {
    const out = await svc.purgeExpired();
    const w = Math.floor(now().getTime() / ipLimit.windowMs);
    const rl = await svc.db.run('DELETE FROM rate_limits WHERE windowStart < ?', w - 1);
    return { ...out, rateLimits: rl.changes };
  };
  const problem = configProblem ?? startupProblem(env);
  return {
    svc, routeTable, purge,
    fetch: async (request, e, ctx) => (problem ? new Response(JSON.stringify({ error: 'misconfigured', message: '서버 설정이 맞지 않아요' }), { status: 503, headers: secure(new Headers({ 'Content-Type': 'application/json' }), '/') }) : hono.fetch(request, e, ctx)),
  };
}
