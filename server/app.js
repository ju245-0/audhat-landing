// Fastify app: routes, auth hook, CSRF, rate limits, security headers. No CORS plugin (same origin only).
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { existsSync } from 'node:fs';
import { createServices, HttpError } from './services.js';
import { registerRoutes, createAuth, cookieOptions, CSP, COOKIE, CSRF_HEADER } from './routes.js';

export { COOKIE, CSRF_HEADER };
import { hstsEnabled, HSTS_VALUE, isDevMode } from './config.js';


/** TRUST_PROXY (default off): '1' / 'true' = trust the proxy in front (client IP from X-Forwarded-For, needed for the per-IP login limit behind a reverse proxy); a number = that many hops; anything else = a list of trusted addresses / CIDRs. */
export function trustProxyOf(env) {
  const v = String(env.TRUST_PROXY ?? env.AUDHAT_TRUST_PROXY ?? '').trim();
  if (v === '' || v === '0' || v.toLowerCase() === 'false') return false;
  if (v === '1' || v.toLowerCase() === 'true') return true;
  return /^[0-9]+$/.test(v) ? Number(v) : v.split(',').map((x) => x.trim()).filter(Boolean);
}

export function buildApp({ db, now = () => new Date(), env = process.env, staticDir = null, logger = false, ipLimit = { max: 30, windowMs: 10 * 60 * 1000 } } = {}) {
  const app = Fastify({ logger, bodyLimit: 2 * 1024 * 1024, trustProxy: trustProxyOf(env), ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  const svc = createServices({ db, now });
  const secureCookie = !isDevMode(env); // Secure unless dev mode was asked for explicitly (a missing NODE_ENV is NOT dev mode)
  const hsts = hstsEnabled(env);
  app.register(cookie);

  // ---- security headers on every response
  app.addHook('onSend', async (req, reply) => {
    reply.header('Content-Security-Policy', CSP).header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options', 'DENY').header('Referrer-Policy', 'no-referrer');
    if (hsts) reply.header('Strict-Transport-Security', HSTS_VALUE);
    if (!req.url.startsWith('/assets/')) reply.header('Cache-Control', 'no-store');
  });

  // ---- CSRF: every state-changing request needs the custom header (a cross-site page cannot add it without a CORS preflight, and there is no CORS) AND a same-origin Origin
  const allowedOrigins = new Set((env.AUDHAT_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  app.addHook('onRequest', async (req, reply) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    const origin = req.headers.origin;
    const sameOrigin = !origin || allowedOrigins.has(origin) || (() => { try { return new URL(origin).host === new URL(`http://${req.headers.host}`).host; } catch { return false; } })();
    if (!sameOrigin || req.headers[CSRF_HEADER] !== '1') return reply.code(403).send({ error: 'csrf', message: '요청을 확인할 수 없어요' });
    return undefined;
  });

  // ---- per-IP rate limit for the code-guessing endpoints
  const hits = new Map();
  const limited = (req) => {
    const t = now().getTime(); const key = req.ip;
    const list = (hits.get(key) ?? []).filter((x) => t - x < ipLimit.windowMs);
    list.push(t); hits.set(key, list);
    return list.length > ipLimit.max;
  };
  const limit = async (req, reply) => { if (limited(req)) return reply.code(429).send({ error: 'rate_limited', message: '잠시 뒤에 다시 시도해 주세요' }); return undefined; };

  // ---- auth: DEFAULT DENY. Every route is either public (config: { public: true }) or declares the MODES allowed to call it. auth() without a mode list does not exist:
  // it throws while the routes are being defined, and the route table below is checked once all routes are registered. The check runs in onRequest, i.e. BEFORE the body is parsed or validated,
  // so a guest or a wrong mode gets 401 / 403 whatever it sends.
  // A request acts in ONE mode (header X-Audhat-Mode). The account is read from the database on every request (nothing about roles is kept in the session), the mode must be one the account type
  // holds, and the route must allow that mode: there is no union of permissions. An account with a single mode (admin, client, caregiver) needs no header; an expert (three modes) must send one.
  const { auth, ANY_MODE } = createAuth(svc);
  const routeTable = []; // { method, url, roles | null, public }
  app.addHook('onRoute', (r) => { for (const method of [].concat(r.method)) routeTable.push({ method, url: r.url, roles: [].concat(r.onRequest ?? []).find((f) => f?.allowedRoles)?.allowedRoles ?? null, public: r.config?.public === true }); });
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, message: err.message });
    if (err.validation) return reply.code(422).send({ error: 'invalid_request', message: '요청 형식이 맞지 않아요' });
    if (err.statusCode === 413) return reply.code(413).send({ error: 'too_large', message: '요청이 너무 커요' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: 'bad_request', message: '요청을 처리할 수 없어요' });
    req.log.error(err);
    return reply.code(500).send({ error: 'server_error', message: '서버에서 문제가 생겼어요' }); // never the internal message or paths
  });
  app.setNotFoundHandler((req, reply) => {
    if (staticDir && req.method === 'GET' && !req.url.startsWith('/api')) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'not_found', message: '없는 주소예요' });
  });

  const cookieOpts = () => cookieOptions(secureCookie);

  registerRoutes(app, { svc, auth, limit, cookieOpts, ANY_MODE });

  // every route must be public on purpose or list its roles: a forgotten auth() fails the start of the server, not a review
  const undeclared = routeTable.filter((r) => !r.public && !r.roles);
  if (undeclared.length) throw new Error(`routes without a role list: ${undeclared.map((r) => `${r.method} ${r.url}`).join(', ')}`);

  if (staticDir && existsSync(staticDir)) {
    app.register(import('@fastify/static'), { root: staticDir, wildcard: false, index: ['index.html'] });
  }
  return { app, svc, routeTable };
}
