// The HTTP routes, written once against a tiny Fastify-like interface (app.get/post/put/delete(url, {config, onRequest, preHandler, schema}, handler(req, reply))).
// server/app.js registers them on Fastify (Node); worker/app.js registers them on Hono (Cloudflare Workers). Nothing here knows which one it is.
import { HttpError, CODE_PATTERN, MODES, MODE_HEADER, SESSION_MS } from './common.js';

export const COOKIE = 'audhat_sid';
export const CSRF_HEADER = 'x-audhat-csrf';
const CODE = { type: 'string', minLength: 3, maxLength: 16, pattern: CODE_PATTERN };
const str = (max, min = 1) => ({ type: 'string', minLength: min, maxLength: max });
const body = (properties, required = Object.keys(properties)) => ({ body: { type: 'object', additionalProperties: false, properties, required } });
const params = (properties) => ({ params: { type: 'object', additionalProperties: false, properties, required: Object.keys(properties) } });

export const CSP = ["default-src 'self'", "connect-src 'self'", "img-src 'self' data: blob:", "media-src 'self' blob:", "style-src 'self' 'unsafe-inline'", "script-src 'self'", "worker-src 'self' blob:", "frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'"].join('; ');
export const cookieOptions = (secure) => ({ httpOnly: true, sameSite: 'strict', secure, path: '/', maxAge: SESSION_MS / 1000 });

/** DEFAULT DENY: every route lists the modes allowed to call it (see the long comment in server/app.js history / docs/server-policy.md). Returns { auth(modes) -> onRequest hook, ANY_MODE }. */
export function createAuth(svc) {
  const ANY_MODE = Object.freeze([...MODES]); // "any logged-in account" is written out on purpose, never implied; the only list for which the mode header is optional
  const auth = (modes) => {
    if (!Array.isArray(modes) || modes.length === 0 || modes.some((r) => !MODES.includes(r))) throw new Error('auth(): list the allowed modes explicitly');
    const anyMode = modes === ANY_MODE;
    const handler = async (req, reply) => {
      const user = await svc.userForSession(req.cookies?.[COOKIE]);
      if (!user) return reply.code(401).send({ error: 'unauthenticated', message: '로그인이 필요해요' });
      const asked = req.headers[MODE_HEADER];
      let mode;
      if (asked === undefined) {
        if (user.modes.length === 1) [mode] = user.modes;
        else if (anyMode) mode = null;
        else return reply.code(400).send({ error: 'mode_required', message: '어떤 모드로 일하는지 알려 주세요' });
      } else {
        if (typeof asked !== 'string' || !user.modes.includes(asked)) return reply.code(403).send({ error: 'forbidden', message: '권한이 없어요' }); // a mode this account type does not hold
        mode = asked;
      }
      if (!anyMode && !modes.includes(mode)) return reply.code(403).send({ error: 'forbidden', message: '권한이 없어요' });
      req.user = { ...user, mode };
      return undefined;
    };
    handler.allowedRoles = Object.freeze([...modes]);
    return handler;
  };
  return { auth, ANY_MODE };
}

/** ctx: { svc, auth(modes), limit (preHandler), cookieOpts(), ANY_MODE } */
export function registerRoutes(app, { svc, auth, limit, cookieOpts, ANY_MODE }) {
  // ---- health check: no auth, no writes, nothing sensitive (one trivial read so a broken database shows up)
  app.get('/healthz', { config: { public: true } }, async (req, reply) => {
    try { await svc.db.one('SELECT 1 AS ok'); } catch { return reply.code(503).send({ ok: false }); }
    return { ok: true };
  });

  // ================================================================ auth routes
  app.post('/auth/login', { config: { public: true }, preHandler: limit, schema: body({ loginId: str(64), password: str(256) }) }, async (req, reply) => {
    const { token, user } = await svc.login(req.body);
    reply.setCookie(COOKIE, token, cookieOpts());
    return await svc.me(user);
  });
  app.post('/auth/logout', { onRequest: auth(ANY_MODE) }, async (req, reply) => {
    await svc.logout(req.cookies[COOKIE], req.user);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });
  app.post('/auth/activate', { config: { public: true }, preHandler: limit, schema: body({ code: str(100), loginId: str(64), password: str(256), name: str(200, 0), birthDate: str(20, 0) }, ['code', 'loginId', 'password']) }, async (req) => await svc.activate(req.body));
  app.post('/auth/reset', { config: { public: true }, preHandler: limit, schema: body({ code: str(100), password: str(256) }) }, async (req) => await svc.resetPassword(req.body));
  app.get('/me', { onRequest: auth(ANY_MODE) }, async (req) => await svc.me(req.user));

  // ================================================================ admin
  // accounts: the admin creates experts (clients and caregivers are issued by an expert in issuer mode, see below) and manages any account; admin accounts exist only through the CLI
  app.post('/experts', { onRequest: auth(['admin']), schema: body({}, []) }, async (req, reply) => reply.code(201).send(await svc.createExpert(req.user)));
  app.get('/users', { onRequest: auth(['admin']) }, async () => ({ users: await svc.listUsers() }));
  app.post('/users/:code/disable', { onRequest: auth(['admin']), schema: params({ code: CODE }) }, async (req) => await svc.disableUser(req.user, req.params.code));
  app.post('/users/:code/reset-code', { onRequest: auth(['admin']), schema: params({ code: CODE }) }, async (req) => await svc.issueResetCode(req.user, req.params.code));
  app.post('/users/:code/enable', { onRequest: auth(['admin']), schema: params({ code: CODE }) }, async (req) => await svc.enableUser(req.user, req.params.code));
  // issuer mode (계정 발급): an expert issues client codes (each with its caregiver code) and looks after ITS OWN clients and their caregivers only (the service checks the ownership)
  app.post('/clients', { onRequest: auth(['issuer']), schema: body({}, []) }, async (req, reply) => reply.code(201).send(await svc.issueClient(req.user)));
  app.get('/clients', { onRequest: auth(['issuer']) }, async (req) => await svc.listOwnClients(req.user));
  app.post('/clients/:code/reset-code', { onRequest: auth(['admin', 'issuer']), schema: params({ code: CODE }) }, async (req) => {
    if (!await svc.subjectOrThrow(req.params.code)) throw new HttpError(403, 'forbidden', '권한이 없어요');
    return await svc.issueResetCode(req.user, req.params.code);
  });
  app.post('/caregivers/:code/reset-code', { onRequest: auth(['admin', 'issuer']), schema: params({ code: CODE }) }, async (req) => {
    if ((await svc.userByCode(req.params.code))?.type !== 'caregiver') throw new HttpError(403, 'forbidden', '권한이 없어요');
    return await svc.issueResetCode(req.user, req.params.code);
  });
  app.post('/clients/:code/disable', { onRequest: auth(['admin', 'issuer']), schema: params({ code: CODE }) }, async (req) => { if (!await svc.subjectOrThrow(req.params.code)) throw new HttpError(403, 'forbidden', '권한이 없어요'); return await svc.disableUser(req.user, req.params.code); });
  app.post('/clients/:code/enable', { onRequest: auth(['admin', 'issuer']), schema: params({ code: CODE }) }, async (req) => { if (!await svc.subjectOrThrow(req.params.code)) throw new HttpError(403, 'forbidden', '권한이 없어요'); return await svc.enableUser(req.user, req.params.code); });
  app.post('/clients/:code/caregiver', { onRequest: auth(['admin', 'issuer']), schema: params({ code: CODE }) }, async (req, reply) => reply.code(201).send(await svc.issueCaregiver(req.user, req.params.code)));
  app.put('/subjects/:code/disclosure', { onRequest: auth(['admin', 'designer']), schema: { ...params({ code: CODE }), ...body({ resultDisclosure: { type: 'boolean' } }) } }, async (req) => await svc.setDisclosure(req.user, req.params.code, req.body.resultDisclosure));
  const linkBody = body({ counselorCode: CODE, subjectCode: CODE });
  app.post('/links/counselor-subject', { onRequest: auth(['admin']), schema: linkBody }, async (req, reply) => reply.code(201).send(await svc.link(req.user, req.body.counselorCode, req.body.subjectCode)));
  app.delete('/links/counselor-subject', { onRequest: auth(['admin']), schema: linkBody }, async (req) => await svc.unlink(req.user, req.body.counselorCode, req.body.subjectCode));

  // ---- settings: SYSTEM (admin)
  const versionParam = params({ v: { type: 'string', pattern: '^[0-9]{1,9}$' } });
  const settingsBody = body({ document: { type: 'object' }, note: str(500, 0) }, ['document']);
  app.get('/settings/system/versions', { onRequest: auth(['admin']) }, async () => ({ versions: await svc.listVersions('SYSTEM', svc.SYSTEM_OWNER) }));
  app.post('/settings/system/versions', { onRequest: auth(['admin']), schema: settingsBody }, async (req, reply) => reply.code(201).send(await svc.createVersion(req.user, 'SYSTEM', svc.SYSTEM_OWNER, req.body)));
  app.get('/settings/system/versions/:v', { onRequest: auth(['admin']), schema: versionParam }, async (req) => await svc.getVersion('SYSTEM', svc.SYSTEM_OWNER, Number(req.params.v)) ?? notFound());
  app.post('/settings/system/versions/:v/activate', { onRequest: auth(['admin']), schema: versionParam }, async (req) => await svc.activateVersion(req.user, 'SYSTEM', svc.SYSTEM_OWNER, Number(req.params.v)));
  // ---- settings: DESIGNER (own versions only)
  app.get('/settings/versions', { onRequest: auth(['designer']) }, async (req) => ({ versions: await svc.listVersions('DESIGNER', req.user.id) }));
  app.post('/settings/versions', { onRequest: auth(['designer']), schema: settingsBody }, async (req, reply) => reply.code(201).send(await svc.createVersion(req.user, 'DESIGNER', req.user.id, req.body)));
  app.get('/settings/versions/:v', { onRequest: auth(['designer']), schema: versionParam }, async (req) => await svc.getVersion('DESIGNER', req.user.id, Number(req.params.v)) ?? notFound());
  app.post('/settings/versions/:v/activate', { onRequest: auth(['designer']), schema: versionParam }, async (req) => await svc.activateVersion(req.user, 'DESIGNER', req.user.id, Number(req.params.v)));
  // ---- the settings that apply to a staff account (designer: own active -> SYSTEM -> config; admin: SYSTEM -> config). A participant's app reads GET /my/settings; a counselor reads a linked
  // subject's settings through GET /subjects/:code/settings. Nobody else gets the document (it holds the weights and the activity-element connection map).
  app.get('/settings/resolved', { onRequest: auth(['admin', 'designer']) }, async (req) => {
    const subject = { ownerDesignerId: req.user.mode === 'designer' ? req.user.id : null };
    const { document, settingsUsed } = await svc.settingsFor(subject);
    return { settingsUsed: await svc.publicUsed(settingsUsed), document };
  });

  // ================================================================ subjects, records, notes
  app.put('/subjects/:code/designer', { onRequest: auth(['admin']), schema: { ...params({ code: CODE }), ...body({ designerCode: { anyOf: [CODE, { type: 'null' }] } }) } }, async (req) => await svc.setOwnerDesigner(req.user, req.params.code, req.body.designerCode));
  app.post('/subjects/:code/counselors', { onRequest: auth(['admin']), schema: { ...params({ code: CODE }), ...body({ counselorCode: CODE }) } }, async (req, reply) => reply.code(201).send(await svc.link(req.user, req.body.counselorCode, req.params.code)));
  app.delete('/subjects/:code/counselors', { onRequest: auth(['admin']), schema: { ...params({ code: CODE }), ...body({ counselorCode: CODE }) } }, async (req) => await svc.unlink(req.user, req.body.counselorCode, req.params.code));
  app.get('/subjects', { onRequest: auth(['admin', 'designer', 'counselor']) }, async (req) => ({ subjects: await svc.listSubjects(req.user) }));
  app.get('/subjects/:code/records', { onRequest: auth(['admin', 'designer', 'counselor']), schema: { ...params({ code: CODE }), querystring: { type: 'object', additionalProperties: false, properties: { settingsVersion: { type: 'string', pattern: '^[0-9]{1,9}$' }, settingsOwner: { type: 'string', enum: ['designer', 'system'] } } } } },
    async (req) => await svc.readSubjectRecords(req.user, req.params.code, req.query.settingsVersion ? { version: Number(req.query.settingsVersion), owner: req.query.settingsOwner ?? 'designer' } : null));
  app.get('/subjects/:code/raw-records', { onRequest: auth(['admin', 'designer', 'counselor']), schema: { ...params({ code: CODE }), querystring: { type: 'object', additionalProperties: false, properties: { limit: { type: 'string', pattern: '^[0-9]{1,3}$' }, after: { type: 'string', pattern: '^[0-9]{1,12}$' } } } } },
    async (req) => await svc.readRawRecords(req.user, req.params.code, { limit: Math.min(200, Math.max(1, Number(req.query.limit ?? 100))), after: Number(req.query.after ?? 0) }));
  app.get('/subjects/:code/settings', { onRequest: auth(['admin', 'designer', 'counselor']), schema: { ...params({ code: CODE }), querystring: { type: 'object', additionalProperties: false, properties: { version: { type: 'string', pattern: '^[0-9]{1,9}$' }, owner: { type: 'string', enum: ['designer', 'system'] } } } } },
    async (req) => await svc.readSubjectSettings(req.user, req.params.code, req.query.version ? { version: Number(req.query.version), owner: req.query.owner ?? 'designer' } : null));
  app.get('/subjects/:code/counselors', { onRequest: auth(['admin']), schema: params({ code: CODE }) }, async (req) => await svc.listLinks(req.user, req.params.code));
  // ---- participant profile (이름·생년월일) and consultation records: admin and LINKED counselors only (the service checks the link); designers and participants are refused
  app.get('/subjects/:code/profile', { onRequest: auth(['admin', 'counselor']), schema: params({ code: CODE }) }, async (req) => await svc.readProfile(req.user, req.params.code));
  app.put('/subjects/:code/profile', { onRequest: auth(['admin']), schema: { ...params({ code: CODE }), ...body({ name: str(200, 0), birthDate: str(20, 0) }) } }, async (req) => await svc.setProfile(req.user, req.params.code, req.body));
  // individual design: designer (owner of the participant) writes; that designer and the admin read; the participant reads the one in use (services.js decides the scope)
  app.get('/subjects/:code/plan/versions', { onRequest: auth(['admin', 'designer']), schema: params({ code: CODE }) }, async (req) => await svc.listPlanVersions(req.user, req.params.code));
  app.post('/subjects/:code/plan/versions', { onRequest: auth(['designer']), schema: { ...params({ code: CODE }), ...body({ document: { type: 'object' }, note: str(200, 0) }, ['document']) } }, async (req, reply) => reply.code(201).send(await svc.createPlanVersion(req.user, req.params.code, req.body)));
  app.get('/subjects/:code/plan/versions/:v', { onRequest: auth(['admin', 'designer']), schema: params({ code: CODE, v: { type: 'string', pattern: '^[0-9]{1,6}$' } }) }, async (req) => await svc.getPlanVersion(req.user, req.params.code, Number(req.params.v)) ?? notFound());
  app.post('/subjects/:code/plan/versions/:v/activate', { onRequest: auth(['designer']), schema: params({ code: CODE, v: { type: 'string', pattern: '^[0-9]{1,6}$' } }) }, async (req) => await svc.activatePlanVersion(req.user, req.params.code, Number(req.params.v)));
  app.get('/subjects/:code/plan', { onRequest: auth(['admin', 'designer']), schema: params({ code: CODE }) }, async (req) => await svc.readActivePlan(req.user, req.params.code));
  app.get('/my/plan', { onRequest: auth(['client']) }, async (req) => await svc.myPlan(req.user));
  app.get('/subjects/:code/consultations', { onRequest: auth(['admin', 'counselor']), schema: params({ code: CODE }) }, async (req) => await svc.readConsultations(req.user, req.params.code));
  app.post('/subjects/:code/consultations', { onRequest: auth(['counselor']), schema: { ...params({ code: CODE }), ...body({ consultDate: str(20, 0), story: str(20000, 0), opinion: str(20000, 0), prescription: str(20000, 0) }, ['consultDate']) } }, async (req, reply) => reply.code(201).send(await svc.saveConsultation(req.user, req.params.code, req.body)));
  app.get('/subjects/:code/notes', { onRequest: auth(['admin', 'designer', 'counselor']), schema: params({ code: CODE }) }, async (req) => await svc.readLog(req.user, req.params.code));
  app.post('/subjects/:code/notes', { onRequest: auth(['counselor']), schema: { ...params({ code: CODE }), ...body({ text: str(5000, 0), entryType: { type: 'string', enum: ['note', 'exclusion', 'exclusion_revoked'] }, recordId: str(200, 0), reason: str(1000, 0) }, []) } },
    async (req, reply) => reply.code(201).send(await svc.addNote(req.user, req.params.code, req.body.text, null, { entryType: req.body.entryType ?? 'note', recordId: req.body.recordId ?? null, reason: req.body.reason ?? null })));
  app.post('/notes/:id/correct', { onRequest: auth(['counselor']), schema: { ...params({ id: { type: 'string', pattern: '^[0-9]{1,9}$' } }), ...body({ text: str(5000) }) } }, async (req, reply) => reply.code(201).send(await svc.correctNote(req.user, Number(req.params.id), req.body.text)));
  app.post('/records', { onRequest: auth(['client', 'admin', 'designer']), schema: body({ record: { type: 'object' } }) }, async (req, reply) => { const r = await svc.uploadRecord(req.user, req.body); return reply.code(r.status).send(r.body); });
  app.get('/my/records', { onRequest: auth(['client']) }, async (req) => await svc.myRecords(req.user));
  app.get('/my/settings', { onRequest: auth(['client']) }, async (req) => await svc.mySettings(req.user));
  // 보호자: ONE read route, computed results of the linked client only (no raw records, no settings, no tags, no weights; the service checks the 1:1 link and leaves excluded records out)
  app.get('/guardian/results', { onRequest: auth(['caregiver']) }, async (req) => await svc.guardianResults(req.user));

  const notFound = () => { throw new HttpError(404, 'not_found', '없는 항목이에요'); };
}
