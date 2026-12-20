// Domain logic (ASYNC, on a database adapter: node:sqlite or Cloudflare D1, see dbAdapter.js). The routes in app.js only parse input and call these.
// Every change is ONE atomic batch (db.batch: a transaction on node:sqlite, db.batch() on D1). Checks that decide a race are SQL conditions inside the batch; see docs/d1_port_log.md.
import { createNodeAdapter } from './dbAdapter.js';
import { canonicalJson, checkLoginId, checkPassword, nodeCrypto } from './security.js';
import { normalizeRecord, RECORD_MODES } from '../src/storage/interface.js';
import { parseSettingsJson } from '../src/designer/io.js';
import { validatePlan } from '../src/designer/individual.js';
import { resolveSettings } from '../src/designer/resolveSettings.js';
import { retagRecord } from '../src/designer/retag.js';
import { buildGuardianResults } from '../src/guardian/results.js';
import { evaluateWithSettings } from '../src/designer/evaluate.js';
import { ACCOUNT_TYPES, MODES_OF, MODES, ROLES, PREFIX, CODE_PATTERN, MODE_HEADER, INVITE_MS, RESET_MS, SESSION_MS, LOCK_MS, MAX_FAILURES, REGULAR_MODE, HttpError } from './common.js';
export { ACCOUNT_TYPES, MODES_OF, MODES, ROLES, PREFIX, CODE_PATTERN, MODE_HEADER, INVITE_MS, RESET_MS, SESSION_MS, LOCK_MS, MAX_FAILURES, REGULAR_MODE, HttpError };

const fail = (status, code, message) => { throw new HttpError(status, code, message); };
const iso = (d) => d.toISOString();

/** `db` = an adapter ({ one, all, run, batch, tx }) or a raw node:sqlite connection from openDb (wrapped here).
 *  `crypto` = { tokenHash, newToken, hashPassword, verifyPassword, dummyHash }: each may be sync or async (default: node:crypto, see security.js). */
export function createServices({ db: given, now = () => new Date(), crypto: cr = nodeCrypto }) {
  const db = createNodeAdapter(given);
  const { one, all, run } = db;
  const { tokenHash, newToken, hashPassword, verifyPassword, dummyHash } = cr;
  const amap = (list, fn) => Promise.all(list.map(fn)); // async map, results in order
  const afilter = async (list, fn) => { const keep = await amap(list, fn); return list.filter((_, i) => keep[i]); };
  const at = () => iso(now());
  const isAdmin = (u) => (u.mode ?? u.type) === 'admin';

  // ------------------------------------------------------------ users
  const typeOf = async (userId) => (await one('SELECT role FROM user_roles WHERE userId = ?', userId))?.role ?? null;
  const hydrate = async (row) => { if (!row) return null; const type = await typeOf(row.id); return { ...row, type, modes: MODES_OF[type] ?? [], resultDisclosure: Boolean(row.resultDisclosure) }; };
  const userById = async (id) => hydrate(await one('SELECT * FROM users WHERE id = ?', id));
  const userByCode = async (code) => hydrate(await one('SELECT * FROM users WHERE code = ?', code));
  const codeOf = async (id) => (await one('SELECT code FROM users WHERE id = ?', id))?.code ?? null;

  /** `role` = the MODE the actor acted as (decided by the server from the verified request mode); null when there is none (a login of an expert has not chosen a mode yet). */
  const audit = async (actor, action, target = null, role = null) => { await run('INSERT INTO audit_log(actor, action, target, at, role) VALUES (?,?,?,?,?)', actor ?? 'anonymous', action, target, at(), role); };
  /** The mode of this request; for a login / sign-up (no mode chosen yet) the only mode of the account, or null when it has several (experts). */
  const soleRole = (u) => u.mode ?? (u.modes.length === 1 ? u.modes[0] : null);
  const isExpert = (a) => a?.type === 'expert' && a.status !== 'disabled';

  // ------------------------------------------------------------ writes: ONE atomic batch per change (works on node:sqlite and on D1, which has no interactive transactions)
  // Reads and checks come first (they only decide the error message); everything that must not race is a SQL condition inside the batch, and the answer is read from the `changes` of the batch.
  const st = (sql, ...params) => ({ sql, params });
  const batch = (statements) => db.batch(statements);
  /** SQL for the account code the counter has just reached ('E-0003'). Valid after the counter statement of the SAME batch and until the next counter statement of the same prefix. */
  const codeSql = (prefix) => `('${prefix}-' || printf('%04d', (SELECT n FROM code_counters WHERE prefix = '${prefix}')))`;
  /** An audit row. `target` is a text or { sql, params } (an SQL expression). `ifChanged`: only when the statement right before it changed a row. */
  const auditRow = (actor, action, target, role, { ifChanged = false } = {}) => {
    const t = target !== null && typeof target === 'object' ? target : { sql: '?', params: [target ?? null] };
    return st(ifChanged
      ? `INSERT INTO audit_log(actor, action, target, at, role) SELECT ?, ?, ${t.sql}, ?, ? WHERE (SELECT changes()) > 0`
      : `INSERT INTO audit_log(actor, action, target, at, role) VALUES (?, ?, ${t.sql}, ?, ?)`, actor ?? 'anonymous', action, ...t.params, at(), role ?? null);
  };
  const isUnique = (e, what = 'UNIQUE') => new RegExp(what.startsWith('UNIQUE') ? what : `UNIQUE constraint failed: ${what}`).test(String(e?.message ?? e));
  /** Statements that create an invited account of `type` (counter, user, account type, activation code). Its code is codeSql(prefix) afterwards. */
  async function accountStatements(type, { ownerId = null, createdBy = null } = {}) {
    const prefix = PREFIX[type]; const token = await newToken(24);
    const expiresAt = iso(new Date(now().getTime() + INVITE_MS));
    const who = `(SELECT id FROM users WHERE code = ${codeSql(prefix)})`;
    return {
      prefix, activationCode: token, expiresAt,
      statements: [
        st('INSERT INTO code_counters(prefix, n) VALUES (?, 1) ON CONFLICT(prefix) DO UPDATE SET n = n + 1', prefix),
        st(`INSERT INTO users(code, status, ownerDesignerId, createdBy, createdAt) VALUES (${codeSql(prefix)}, 'invited', ?, ?, ?)`, ownerId, createdBy, at()),
        st(`INSERT INTO user_roles(userId, role) VALUES (${who}, ?)`, type),
        st(`INSERT INTO invites(userId, tokenHash, purpose, createdAt, expiresAt) VALUES (${who}, ?, 'activation', ?, ?)`, await tokenHash(token), at(), expiresAt),
      ],
    };
  }

  // ------------------------------------------------------------ participant profile (이름·생년월일): its OWN table, never in records / settings / logs / exports
  const KST_MS = 9 * 3600 * 1000;
  const todayKst = () => new Date(now().getTime() + KST_MS).toISOString().slice(0, 10);
  const isRealDate = (text) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(text ?? '')) return false; const d = new Date(`${text}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text; };
  /** { name, birthDate } checked. The error messages never repeat what was typed. */
  function checkProfile({ name, birthDate } = {}) {
    const n = typeof name === 'string' ? name.trim() : '';
    if (n.length < 1 || n.length > 40) fail(422, 'bad_profile', '이름은 1~40자로 적어 주세요');
    if (!isRealDate(birthDate) || birthDate < '1900-01-01') fail(422, 'bad_profile', '생년월일은 YYYY-MM-DD 형식의 올바른 날짜로 적어 주세요');
    if (birthDate > todayKst()) fail(422, 'bad_profile', '생년월일은 오늘 이후일 수 없어요');
    return { name: n, birthDate };
  }
  const profileUpsert = (subjectId, p, { ifChanged = false } = {}) => st(`INSERT INTO subject_profiles(subjectId, name, birthDate, updatedAt) ${ifChanged ? 'SELECT ?,?,?,? WHERE (SELECT changes()) > 0' : 'VALUES (?,?,?,?)'} ON CONFLICT(subjectId) DO UPDATE SET name = excluded.name, birthDate = excluded.birthDate, updatedAt = excluded.updatedAt`, subjectId, p.name, p.birthDate, at());
  const profileOf = async (subjectId) => { const r = await one('SELECT name, birthDate FROM subject_profiles WHERE subjectId = ?', subjectId); return r ? { name: r.name, birthDate: r.birthDate } : null; };



  // ------------------------------------------------------------ accounts: the admin creates experts; an expert (issuer mode) issues a client code, which also creates the caregiver code (1:1)

  /** Admin only: an expert account (code E-). The expert signs up with the activation code and chooses a login id and password. */
  async function createExpert(actor) {
    if (!isAdmin(actor)) fail(403, 'forbidden', '권한이 없어요');
    const a = await accountStatements('expert', { createdBy: actor.id });
    const out = await batch([...a.statements, auditRow(actor.code, 'account.create', { sql: codeSql('E'), params: [] }, 'admin'), st(`SELECT ${codeSql('E')} AS code`)]);
    return { type: 'expert', code: out[out.length - 1].rows[0].code, activationCode: a.activationCode, expiresAt: a.expiresAt };
  }
  const caregiverOf = async (clientId) => (await one('SELECT caregiverId FROM client_caregivers WHERE clientId = ? AND unlinkedAt IS NULL', clientId))?.caregiverId ?? null;
  const clientOfCaregiver = async (caregiverId) => (await one('SELECT clientId FROM client_caregivers WHERE caregiverId = ? AND unlinkedAt IS NULL', caregiverId))?.clientId ?? null;

  /** Issuer mode: a client code and its caregiver code. The issuing expert becomes the designer-owner and the counselor of the client. Returns both activation codes (shown once). */
  async function issueClient(actor) {
    if (actor.mode !== 'issuer') fail(403, 'forbidden', '권한이 없어요');
    const c = await accountStatements('client', { ownerId: actor.id, createdBy: actor.id });
    const g = await accountStatements('caregiver', { createdBy: actor.id });
    const idOf = (prefix) => `(SELECT id FROM users WHERE code = ${codeSql(prefix)})`;
    const out = await batch([
      ...c.statements,
      st(`INSERT INTO counselor_subjects(counselorId, subjectId, linkedAt) VALUES (?, ${idOf('C')}, ?)`, actor.id, at()),
      auditRow(actor.code, 'client.issue', { sql: codeSql('C'), params: [] }, 'issuer'),
      auditRow(actor.code, 'link.add', { sql: `? || '>' || ${codeSql('C')}`, params: [actor.code] }, 'issuer'),
      ...g.statements,
      st(`INSERT INTO client_caregivers(clientId, caregiverId, linkedAt) VALUES (${idOf('C')}, ${idOf('CG')}, ?)`, at()),
      auditRow(actor.code, 'caregiver.issue', { sql: `${codeSql('CG')} || '>' || ${codeSql('C')}`, params: [] }, actor.mode),
      st(`SELECT ${codeSql('C')} AS clientCode, ${codeSql('CG')} AS caregiverCode`),
    ]);
    const codes = out[out.length - 1].rows[0];
    return { client: { code: codes.clientCode, activationCode: c.activationCode, expiresAt: c.expiresAt }, caregiver: { code: codes.caregiverCode, activationCode: g.activationCode, expiresAt: g.expiresAt } };
  }

  /** A client that has no caregiver yet (a client made before caregivers existed): the issuing (owner) expert or the admin makes the caregiver code. */
  async function issueCaregiver(actor, clientCode) {
    const s = await subjectOrThrow(clientCode);
    if (!s || !(await canManageAccount(actor, s))) fail(403, 'forbidden', '권한이 없어요');
    if ((await caregiverOf(s.id)) !== null) fail(409, 'caregiver_exists', '이미 보호자 코드가 있어요');
    const g = await accountStatements('caregiver', { createdBy: actor.id });
    let out;
    try { // the unique index "one caregiver per client" is what stops two requests at once: the whole batch is rolled back
      out = await batch([
        ...g.statements,
        st(`INSERT INTO client_caregivers(clientId, caregiverId, linkedAt) VALUES (?, (SELECT id FROM users WHERE code = ${codeSql('CG')}), ?)`, s.id, at()),
        auditRow(actor.code, 'caregiver.issue', { sql: `${codeSql('CG')} || '>' || ?`, params: [s.code] }, actor.mode),
        st(`SELECT ${codeSql('CG')} AS code`),
      ]);
    } catch (e) { if (isUnique(e, 'client_caregivers')) fail(409, 'caregiver_exists', '이미 보호자 코드가 있어요'); throw e; }
    return { caregiver: { code: out[out.length - 1].rows[0].code, activationCode: g.activationCode, expiresAt: g.expiresAt } };
  }

  // Who may manage an account (deactivate, reissue its code, reset its password): the admin (any account), or the expert in issuer mode for the clients it is responsible for (the designer-owner)
  // and those clients' caregivers. Authority follows the responsible expert: when the owner changes, it moves to the new owner.
  const ownsAccount = async (actor, u) => {
    if (actor.mode !== 'issuer') return false;
    if (u.type === 'client') return u.ownerDesignerId === actor.id;
    if (u.type === 'caregiver') { const c = await clientOfCaregiver(u.id); return c !== null && (await userById(c))?.ownerDesignerId === actor.id; }
    return false;
  };
  const canManageAccount = async (actor, u) => isAdmin(actor) || (await ownsAccount(actor, u));
  /** Unknown code and not-allowed look the same to an expert (403); the admin gets 404 for an unknown code. */
  async function manageable(actor, code) {
    const u = await userByCode(code);
    if (!u) { if (isAdmin(actor)) fail(404, 'not_found'); fail(403, 'forbidden', '권한이 없어요'); }
    if (!(await canManageAccount(actor, u))) fail(403, 'forbidden', '권한이 없어요');
    return u;
  }
  const activeAdminCount = async () => (await one("SELECT COUNT(*) AS n FROM users u JOIN user_roles r ON r.userId = u.id WHERE r.role = 'admin' AND u.status = 'active'")).n;


  /** Deactivate an account. A client takes its caregiver along. The last active admin can never be deactivated (also checked inside the batch, so two requests at once cannot disable the last two). */
  async function disableUser(actor, code) {
    const u = await manageable(actor, code);
    if (u.id === actor.id) fail(422, 'cannot_disable_self', '자기 자신은 비활성화할 수 없어요');
    if (u.type === 'admin' && u.status === 'active' && (await activeAdminCount()) <= 1) fail(409, 'last_admin', '마지막 남은 관리자는 비활성화할 수 없어요');
    const accounts = [u];
    if (u.type === 'client') { const g = await caregiverOf(u.id); const gu = g === null ? null : await userById(g); if (gu) accounts.push(gu); }
    const lastAdminGuard = " AND (SELECT COUNT(*) FROM users a JOIN user_roles r ON r.userId = a.id WHERE r.role = 'admin' AND a.status = 'active') > 1";
    const out = await batch(accounts.flatMap((x) => [
      st(`UPDATE users SET status = 'disabled' WHERE id = ? AND status <> 'disabled'${x.type === 'admin' ? lastAdminGuard : ''}`, x.id),
      auditRow(actor.code, 'account.disable', x.code, actor.mode, { ifChanged: true }),
      st("UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'disabled')", at(), x.id, x.id),
      st("UPDATE invites SET usedAt = ? WHERE userId = ? AND usedAt IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'disabled')", at(), x.id, x.id),
    ]));
    if (u.type === 'admin' && u.status !== 'disabled' && out[0].changes === 0) fail(409, 'last_admin', '마지막 남은 관리자는 비활성화할 수 없어요');
    return { code, status: 'disabled' };
  }


  /** Bring a disabled account back (sessions stay revoked: the user logs in again). A never-activated account goes back to 'invited' (issue a code). A client takes its caregiver along. */
  async function enableUser(actor, code) {
    const u = await manageable(actor, code);
    if (u.status !== 'disabled') fail(409, 'not_disabled', '비활성화된 계정이 아니에요');
    const accounts = [u];
    if (u.type === 'client') { const g = await caregiverOf(u.id); const gu = g === null ? null : await userById(g); if (gu && gu.status === 'disabled') accounts.push(gu); }
    const out = await batch(accounts.flatMap((x) => [
      st("UPDATE users SET status = CASE WHEN passwordHash IS NOT NULL THEN 'active' ELSE 'invited' END, failedAttempts = 0, lockedUntil = NULL WHERE id = ? AND status = 'disabled'", x.id),
      auditRow(actor.code, 'account.enable', x.code, actor.mode, { ifChanged: true }),
    ]));
    if (out[0].changes === 0) fail(409, 'not_disabled', '비활성화된 계정이 아니에요');
    return { code, status: u.passwordHash ? 'active' : 'invited' };
  }


  /** A new activation code (never-activated account) or a password reset code (active account). Admin: any non-admin account. Issuer mode: only its OWN clients and their caregivers. */
  async function issueResetCode(actor, code) {
    const u = await manageable(actor, code);
    if (u.type === 'admin') fail(403, 'admin_cli_only', '관리자 비밀번호는 서버 명령(CLI)으로만 바꿔요');
    if (u.status === 'disabled') fail(409, 'disabled', '비활성화된 계정이에요');
    const purpose = u.status === 'invited' ? 'activation' : 'reset';
    const token = await newToken(24); const hash = await tokenHash(token);
    const expiresAt = iso(new Date(now().getTime() + (purpose === 'reset' ? RESET_MS : INVITE_MS)));
    const out = await batch([
      st('INSERT INTO invites(userId, tokenHash, purpose, createdAt, expiresAt) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND status = ?)', u.id, hash, purpose, at(), expiresAt, u.id, u.status), // only while the account is still in the state we looked at
      auditRow(actor.code, purpose === 'reset' ? 'password.reset-code' : 'account.activation-code', code, actor.mode, { ifChanged: true }),
      st('UPDATE invites SET usedAt = ? WHERE userId = ? AND usedAt IS NULL AND tokenHash <> ? AND EXISTS (SELECT 1 FROM invites WHERE tokenHash = ?)', at(), u.id, hash, hash), // an older unused code is superseded
    ]);
    if (out[0].changes === 0) fail(409, 'conflict', '계정 상태가 바뀌었어요. 다시 시도해 주세요');
    return { code, purpose, resetCode: token, activationCode: purpose === 'activation' ? token : undefined, expiresAt };
  }

  async function findInvite(token, purpose) {
    const inv = await one('SELECT * FROM invites WHERE tokenHash = ? AND purpose = ?', await tokenHash(token), purpose);
    if (!inv || inv.usedAt || inv.expiresAt <= at()) return null;
    return inv;
  }


  async function activate({ code, loginId, password, name, birthDate }) {
    const inv = await findInvite(code, 'activation');
    if (!inv) fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
    const user = await userById(inv.userId);
    if (!user || user.status !== 'invited') fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
    const given = (name !== undefined && name !== null && name !== '') || (birthDate !== undefined && birthDate !== null && birthDate !== '');
    if (user.type !== 'client' && given) fail(422, 'profile_only_clients', '이름·생년월일은 내담자만 적어요');
    const profile = user.type === 'client' ? checkProfile({ name, birthDate }) : null; // a new client must give both; other accounts have none
    const id = checkLoginId(loginId);
    if (!id.ok) fail(422, 'bad_login_id', id.error);
    const pw = checkPassword(password, id.loginId);
    if (!pw.ok) fail(422, 'bad_password', pw.error);
    if (await one('SELECT 1 AS x FROM users WHERE loginId = ?', id.loginId)) fail(409, 'login_id_taken', '이미 쓰는 아이디예요. 다른 아이디를 정해 주세요');
    const hash = await hashPassword(password);
    let out;
    try { // the activation code is CLAIMED first (usedAt IS NULL): of two requests with the same code only one gets changes = 1, and the unique login id is the last guard
      out = await batch([
        st('UPDATE invites SET usedAt = ? WHERE id = ? AND usedAt IS NULL AND expiresAt > ?', at(), inv.id, at()),
        st("UPDATE users SET loginId = ?, passwordHash = ?, status = 'active', passwordChangedAt = ?, failedAttempts = 0, lockedUntil = NULL WHERE id = ? AND status = 'invited' AND (SELECT changes()) > 0", id.loginId, hash, at(), user.id),
        ...(profile ? [profileUpsert(user.id, profile, { ifChanged: true })] : []),
        auditRow(user.code, 'account.activate', user.code, soleRole(user), { ifChanged: true }),
      ]);
    } catch (e) { if (isUnique(e, 'users.loginId')) fail(409, 'login_id_taken', '이미 쓰는 아이디예요. 다른 아이디를 정해 주세요'); throw e; }
    if (out[0].changes === 0) fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
    return { code: user.code, loginId: id.loginId };
  }


  async function resetPassword({ code, password }) {
    const inv = await findInvite(code, 'reset');
    if (!inv) fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
    const user = await userById(inv.userId);
    if (!user || user.status !== 'active') fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
    const pw = checkPassword(password, user.loginId);
    if (!pw.ok) fail(422, 'bad_password', pw.error);
    const hash = await hashPassword(password);
    const out = await batch([
      st('UPDATE invites SET usedAt = ? WHERE id = ? AND usedAt IS NULL AND expiresAt > ?', at(), inv.id, at()), // claim the code first
      st("UPDATE users SET passwordHash = ?, passwordChangedAt = ?, failedAttempts = 0, lockedUntil = NULL WHERE id = ? AND status = 'active' AND (SELECT changes()) > 0", hash, at(), user.id),
      auditRow(user.code, 'password.reset', user.code, soleRole(user), { ifChanged: true }),
      st('UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL AND (SELECT changes()) > 0', at(), user.id),
    ]);
    if (out[0].changes === 0) fail(400, 'invalid_code', '코드가 맞지 않거나 이미 썼거나 기간이 지났어요');
    return { code: user.code };
  }

  // ------------------------------------------------------------ login / sessions
  const GENERIC = () => fail(401, 'login_failed', '아이디 또는 비밀번호가 맞지 않아요');
  /** Same error for unknown id / wrong password / locked / disabled / not yet activated. Returns { token, user }. */
  async function login({ loginId, password }) {
    const id = checkLoginId(loginId);
    const row = id.ok ? await one('SELECT * FROM users WHERE loginId = ?', id.loginId) : null;
    if (!row) { await verifyPassword(String(password ?? ''), await dummyHash()); await audit(null, 'login.failure', null); GENERIC(); }
    const locked = row.lockedUntil && row.lockedUntil > at();
    const okPw = await verifyPassword(String(password ?? ''), row.passwordHash);
    if (row.status !== 'active' || locked) { await audit(row.code, 'login.failure', row.code); GENERIC(); }
    if (!okPw) {
      const failures = row.failedAttempts + 1;
      if (failures >= MAX_FAILURES) await run('UPDATE users SET failedAttempts = 0, lockedUntil = ? WHERE id = ?', iso(new Date(now().getTime() + LOCK_MS)), row.id);
      else await run('UPDATE users SET failedAttempts = ? WHERE id = ?', failures, row.id);
      await audit(row.code, failures >= MAX_FAILURES ? 'login.locked' : 'login.failure', row.code, null);
      GENERIC();
    }
    await run('UPDATE users SET failedAttempts = 0, lockedUntil = NULL WHERE id = ?', row.id);
    const token = await newToken(32);
    await run('INSERT INTO sessions(userId, tokenHash, createdAt, expiresAt) VALUES (?,?,?,?)', row.id, await tokenHash(token), at(), iso(new Date(now().getTime() + SESSION_MS)));
    const user = await userById(row.id);
    await audit(row.code, 'login.success', row.code, soleRole(user));
    return { token, user };
  }
  async function userForSession(token) {
    if (!token) return null;
    const s = await one('SELECT * FROM sessions WHERE tokenHash = ?', await tokenHash(token));
    if (!s || s.revokedAt || s.expiresAt <= at()) return null;
    const u = await userById(s.userId);
    return u && u.status === 'active' ? { ...u, sessionId: s.id } : null;
  }
  async function logout(token, user) {
    await run('UPDATE sessions SET revokedAt = ? WHERE tokenHash = ? AND revokedAt IS NULL', at(), await tokenHash(token));
    await audit(user.code, 'logout', user.code, soleRole(user));
  }

  // ------------------------------------------------------------ subjects, scope, links
  const activeLink = async (counselorId, subjectId) => Boolean(await one('SELECT 1 AS x FROM counselor_subjects WHERE counselorId = ? AND subjectId = ? AND unlinkedAt IS NULL', counselorId, subjectId));
  /** Data scope, judged by the MODE of this request and one relationship (admin: all; designer mode: the clients it is the owner of; counselor mode: the clients linked to it). No union. */
  const canReadSubject = async (u, s) => isAdmin(u) || (u.mode === 'designer' && s.ownerDesignerId === u.id) || (u.mode === 'counselor' && (await activeLink(u.id, s.id)));
  /** The mode that gave this actor the right to read this subject = the mode of the request (null when not allowed). Chosen by the server for the audit log. */
  const accessVia = async (u, s) => ((await canReadSubject(u, s)) ? u.mode : null);
  const canManageSubject = (u, s) => isAdmin(u) || (u.mode === 'designer' && s.ownerDesignerId === u.id);
  async function subjectOrThrow(code) { // unknown code and not-allowed look the same to the caller (no enumeration)
    const s = await userByCode(code);
    return s && s.type === 'client' ? s : null;
  }
  const settingsSourceOf = async (s) => {
    const d = s.ownerDesignerId ? await activeVersionOf('DESIGNER', s.ownerDesignerId) : null;
    if (d !== null) return { ownerType: 'DESIGNER', version: d };
    const sys = await activeVersionOf('SYSTEM', SYSTEM_OWNER);
    return sys !== null ? { ownerType: 'SYSTEM', version: sys } : { ownerType: 'CONFIG', version: null };
  };
  const subjectView = async (s) => ({ code: s.code, status: s.status, resultDisclosure: s.resultDisclosure, ownerDesignerCode: s.ownerDesignerId ? await codeOf(s.ownerDesignerId) : null, settingsSource: await settingsSourceOf(s) });

  const recordStats = async (s) => { const r = await one("SELECT COUNT(*) AS n, MAX(json_extract(raw, '$.recordedAt')) AS last FROM records WHERE subjectId = ?", s.id); return { recordCount: r.n, lastRecordAt: r.last ?? null }; };
  /** Who may read a client's name / birth date / consultation records: the admin; an expert in counselor mode for a client linked to it; an expert in issuer mode for its OWN client that it is also linked to
   *  (the same expert is that client's counselor; the name prevents resetting the wrong person's password). NOT designer mode, clients (not even their own), caregivers, anyone else. */
  const canReadProfile = async (u, s) => isAdmin(u) || (u.mode === 'counselor' && (await activeLink(u.id, s.id))) || (u.mode === 'issuer' && s.ownerDesignerId === u.id && (await activeLink(u.id, s.id)));
  const lastConsultOf = async (s) => (await one('SELECT MAX(consultDate) AS d FROM consultations WHERE subjectId = ? AND consultDate <= ?', s.id, todayKst()))?.d ?? null;
  async function listSubjects(u) {
    const rows = await amap(await all("SELECT u.* FROM users u JOIN user_roles r ON r.userId = u.id AND r.role = 'client' ORDER BY u.code"), hydrate);
    const readable = await afilter(rows, (s) => canReadSubject(u, s));
    return amap(readable, async (s) => ({ ...(await subjectView(s)), ...(await recordStats(s)), ...((await canReadProfile(u, s)) ? { profile: await profileOf(s.id), lastConsultDate: await lastConsultOf(s) } : {}) }));
  }
  /** One participant's profile: admin and linked counselors only. { code, profile: {name, birthDate} | null } */
  async function readProfile(actor, code) {
    const s = await subjectOrThrow(code);
    if (!s || !(await canReadProfile(actor, s))) fail(403, 'forbidden', '권한이 없어요');
    return { code: s.code, profile: await profileOf(s.id) };
  }

  /** Admin only: set or correct a participant's name / birth date (an existing account without a profile gets one here). The audit row names the account, not the values. */
  async function setProfile(actor, code, input) {
    const s = await subjectOrThrow(code);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    const p = checkProfile(input);
    await batch([profileUpsert(s.id, p), auditRow(actor.code, 'profile.set', s.code, 'admin')]);
    return { code: s.code, profile: p };
  }

  // ------------------------------------------------------------ consultation records (append-only): counselor redesign stage 2
  const MEMO_MAX = 5000;
  const consultView = async (r, version) => ({ id: r.id, consultDate: r.consultDate, memo: { story: r.story, opinion: r.opinion, prescription: r.prescription }, savedAt: r.savedAt, authorCode: await codeOf(r.counselorId), version });
  async function consultRows(s) {
    const rows = await all('SELECT * FROM consultations WHERE subjectId = ? ORDER BY id', s.id);
    const n = new Map();
    return amap(rows, (r) => { const v = (n.get(r.consultDate) ?? 0) + 1; n.set(r.consultDate, v); return consultView(r, v); });
  }
  /** Every saved version (oldest first) and `current` = the latest version of each consult date. Admin (read) and linked counselors. */
  async function readConsultations(actor, code) {
    const s = await subjectOrThrow(code);
    if (!s || !(await canReadProfile(actor, s))) fail(403, 'forbidden', '권한이 없어요');
    const versions = await consultRows(s);
    const latest = new Map(); for (const v of versions) latest.set(v.consultDate, v);
    await audit(actor.code, 'consult.read', s.code, actor.mode);
    return { code: s.code, versions, current: [...latest.values()].sort((a, b) => (a.consultDate < b.consultDate ? -1 : a.consultDate > b.consultDate ? 1 : 0)) };
  }

  /** Save a NEW version of the consultation of one date (linked counselors only). Saving the same content again stores nothing. Nothing is edited or deleted. */
  async function saveConsultation(actor, code, { consultDate, story = '', opinion = '', prescription = '' } = {}) {
    const s = await subjectOrThrow(code);
    if (!s || actor.mode !== 'counselor' || !(await activeLink(actor.id, s.id))) fail(403, 'forbidden', '권한이 없어요');
    if (!isRealDate(consultDate)) fail(422, 'bad_consult', '상담일은 YYYY-MM-DD 형식의 올바른 날짜로 적어 주세요');
    const fields = { story, opinion, prescription };
    for (const v of Object.values(fields)) if (typeof v !== 'string' || v.length > MEMO_MAX) fail(422, 'bad_consult', `메모는 ${MEMO_MAX}자까지 쓸 수 있어요`);
    const out = await batch([
      // stored only when the LATEST version of this date does not already have exactly this content
      st(`INSERT INTO consultations(subjectId, counselorId, consultDate, story, opinion, prescription, savedAt) SELECT ?, ?, ?, ?, ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM consultations WHERE id = (SELECT MAX(id) FROM consultations WHERE subjectId = ? AND consultDate = ?) AND story = ? AND opinion = ? AND prescription = ?)`,
      s.id, actor.id, consultDate, story, opinion, prescription, at(), s.id, consultDate, story, opinion, prescription),
      auditRow(actor.code, 'consult.save', s.code, 'counselor', { ifChanged: true }), // account code only: no date text, no memo text
      st('SELECT MAX(id) AS id FROM consultations WHERE subjectId = ? AND consultDate = ?', s.id, consultDate),
    ]);
    const id = out[2].rows[0].id;
    return { saved: out[0].changes === 1, ...(await consultRows(s)).filter((v) => v.id === id)[0] };
  }

  // ------------------------------------------------------------ individual design (개별 설계): per-participant activity selection, append-only versions
  // Written ONLY by the designer who owns the participant; read by that designer and the admin; the participant reads their own active one (the app filters the candidate pool with it).
  // Counselors, other designers and everyone else get nothing (403, same answer as an unknown code). Rows are immutable (triggers); "use" moves a pointer.
  const canWritePlan = (u, s) => Boolean(s) && u.mode === 'designer' && s.ownerDesignerId === u.id;
  const canReadPlan = (u, s) => Boolean(s) && (canWritePlan(u, s) || isAdmin(u));
  const planActiveOf = async (s) => (await one('SELECT version FROM subject_plan_active WHERE subjectId = ?', s.id))?.version ?? null;
  const planAuthor = async (s, version) => (await one("SELECT actor FROM audit_log WHERE action = 'plan.create' AND target = ? ORDER BY id LIMIT 1", `${s.code}#${version}`))?.actor ?? null;
  const planView = async (s, r, active) => ({ version: r.version, savedAt: r.savedAt, note: r.note, active: r.version === active, authorCode: await planAuthor(s, r.version) });
  const planSubject = async (actor, code, mode) => { const s = await subjectOrThrow(code); if (!(mode === 'write' ? canWritePlan(actor, s) : canReadPlan(actor, s))) fail(403, 'forbidden', '권한이 없어요'); return s; };
  async function listPlanVersions(actor, code) {
    const s = await planSubject(actor, code, 'read'); const active = await planActiveOf(s);
    return { code: s.code, versions: await amap(await all('SELECT version, savedAt, note FROM subject_plans WHERE subjectId = ? ORDER BY version', s.id), (r) => planView(s, r, active)) };
  }
  async function getPlanVersion(actor, code, version) {
    const s = await planSubject(actor, code, 'read');
    const r = await one('SELECT * FROM subject_plans WHERE subjectId = ? AND version = ?', s.id, version);
    return r ? { ...(await planView(s, r, await planActiveOf(s))), document: JSON.parse(r.document) } : null;
  }

  async function createPlanVersion(actor, code, { document, note = '' } = {}) {
    const s = await planSubject(actor, code, 'write');
    const v = validatePlan(document ?? null);
    if (!v.document) fail(422, 'bad_plan', v.errors.join(' / '));
    if (typeof note !== 'string' || note.length > 200) fail(422, 'bad_plan', 'note는 200자 이하의 글이어야 해요');
    for (let attempt = 0; attempt < 6; attempt += 1) { // the next version number is chosen INSIDE the insert; a clash with a request at the same moment (UNIQUE) just tries again
      const savedAt = at();
      let out;
      try {
        out = await batch([
          st("INSERT INTO subject_plans(subjectId, version, document, savedAt, note) SELECT ?, COALESCE(MAX(version), 0) + 1, json_set(?, '$.planVersion', COALESCE(MAX(version), 0) + 1, '$.savedAt', ?), ?, ? FROM subject_plans WHERE subjectId = ?", s.id, JSON.stringify(v.document), savedAt, savedAt, note, s.id),
          auditRow(actor.code, 'plan.create', { sql: "? || '#' || (SELECT MAX(version) FROM subject_plans WHERE subjectId = ?)", params: [s.code, s.id] }, 'designer', { ifChanged: true }), // codes only: no activity list, no note text
          st('SELECT MAX(version) AS version FROM subject_plans WHERE subjectId = ?', s.id),
        ]);
      } catch (e) { if (isUnique(e)) continue; throw e; }
      return { version: out[2].rows[0].version, savedAt, note };
    }
    return fail(503, 'busy', '잠시 뒤에 다시 시도해 주세요');
  }

  async function activatePlanVersion(actor, code, version) {
    const s = await planSubject(actor, code, 'write');
    const out = await batch([
      st('INSERT INTO subject_plan_active(subjectId, version) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM subject_plans WHERE subjectId = ? AND version = ?) ON CONFLICT(subjectId) DO UPDATE SET version = excluded.version', s.id, version, s.id, version),
      auditRow(actor.code, 'plan.activate', `${s.code}#${version}`, 'designer', { ifChanged: true }),
    ]);
    if (out[0].changes === 0) fail(404, 'not_found');
    return { version, active: true };
  }
  /** The plan in use ({ version, document }) or { version: null, document: null } — nothing selected = today's behavior. */
  const activePlanOf = async (s) => { const v = await planActiveOf(s); if (v === null) return { version: null, document: null }; const r = await one('SELECT document FROM subject_plans WHERE subjectId = ? AND version = ?', s.id, v); return { version: v, document: JSON.parse(r.document) }; };
  async function readActivePlan(actor, code) { const s = await planSubject(actor, code, 'read'); return { code: s.code, ...(await activePlanOf(s)) }; }
  async function myPlan(user) {
    if (user.mode !== 'client') fail(403, 'forbidden', '내담자만 볼 수 있어요');
    return activePlanOf(user);
  }


  /** Extra counselor links and the responsible (owner) expert of a client are managed by the admin only. */
  async function link(actor, counselorCode, subjectCode) {
    const s = await subjectOrThrow(subjectCode); const c = await userByCode(counselorCode);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    if (!isExpert(c)) fail(422, 'bad_counselor', '전문가를 찾을 수 없어요');
    await batch([
      st('INSERT INTO counselor_subjects(counselorId, subjectId, linkedAt) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM counselor_subjects WHERE counselorId = ? AND subjectId = ? AND unlinkedAt IS NULL)', c.id, s.id, at(), c.id, s.id),
      auditRow(actor.code, 'link.add', `${c.code}>${s.code}`, 'admin'),
    ]);
    return { counselorCode: c.code, subjectCode: s.code, linked: true };
  }
  async function unlink(actor, counselorCode, subjectCode) {
    const s = await subjectOrThrow(subjectCode); const c = await userByCode(counselorCode);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    if (!c) fail(404, 'not_found');
    await run('UPDATE counselor_subjects SET unlinkedAt = ? WHERE counselorId = ? AND subjectId = ? AND unlinkedAt IS NULL', at(), c.id, s.id);
    await audit(actor.code, 'link.remove', `${c.code}>${s.code}`, 'admin');
    return { counselorCode: c.code, subjectCode: s.code, linked: false };
  }
  /** B2b: who is linked to a subject (admin only). History keeps the unlinked ones with the time they were unlinked; nothing is deleted. */
  async function listLinks(actor, subjectCode) {
    const s = await subjectOrThrow(subjectCode);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    const rows = await all('SELECT counselorId, linkedAt, unlinkedAt FROM counselor_subjects WHERE subjectId = ? ORDER BY id', s.id);
    const view = async (r) => ({ counselorCode: await codeOf(r.counselorId), linkedAt: r.linkedAt, unlinkedAt: r.unlinkedAt });
    return { subject: { code: s.code }, linked: await amap(rows.filter((r) => r.unlinkedAt === null), view), former: await amap(rows.filter((r) => r.unlinkedAt !== null), view) };
  }

  async function setDisclosure(actor, subjectCode, value) {
    const s = await subjectOrThrow(subjectCode);
    if (!s || !canManageSubject(actor, s)) fail(403, 'forbidden', '권한이 없어요');
    await batch([st('UPDATE users SET resultDisclosure = ? WHERE id = ?', value ? 1 : 0, s.id), auditRow(actor.code, `disclosure.${value ? 'on' : 'off'}`, s.code, actor.mode)]);
    return { code: s.code, resultDisclosure: Boolean(value) };
  }
  /** admin only: hand a client to another responsible expert (or to nobody: null = managed by the admin, settings come from SYSTEM). The issuing authority moves with it, and the new
   *  expert is linked as a counselor too (so it can read the client's name). Records, old links and history stay as they are. */

  async function setOwnerDesigner(actor, subjectCode, designerCode) {
    const s = await subjectOrThrow(subjectCode);
    if (!isAdmin(actor) || !s) fail(403, 'forbidden', '권한이 없어요');
    let owner = null;
    if (designerCode !== null && designerCode !== undefined) {
      const d = await userByCode(designerCode);
      if (!isExpert(d)) fail(422, 'bad_owner', '담당 전문가를 찾을 수 없어요');
      owner = d.id;
    }
    await batch([
      st('UPDATE users SET ownerDesignerId = ? WHERE id = ?', owner, s.id),
      ...(owner !== null ? [
        st('INSERT INTO counselor_subjects(counselorId, subjectId, linkedAt) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM counselor_subjects WHERE counselorId = ? AND subjectId = ? AND unlinkedAt IS NULL)', owner, s.id, at(), owner, s.id),
        auditRow(actor.code, 'link.add', `${designerCode}>${s.code}`, 'admin', { ifChanged: true }), // only when the link was really added
      ] : []),
      auditRow(actor.code, 'subject.designer.set', `${s.code}>${owner === null ? '-' : designerCode}`, 'admin'),
    ]);
    return { code: s.code, ownerDesignerCode: owner === null ? null : designerCode };
  }

  // ------------------------------------------------------------ settings versions
  const ownerKey = (type, id) => `${type}:${id}`;
  const SYSTEM_OWNER = 0;
  const authorOf = async (ownerType, ownerId, version) => (await one("SELECT actor FROM audit_log WHERE action = 'settings.create' AND target = ? ORDER BY id LIMIT 1", `${ownerType === 'SYSTEM' ? 'SYSTEM' : await codeOf(ownerId)}#${version}`))?.actor ?? null; // an account CODE (never a login id)
  const versionView = async (row, active) => ({ version: row.version, savedAt: row.savedAt, note: row.note, active: row.version === active, authorCode: await authorOf(row.ownerType, row.ownerId, row.version) });
  const activeVersionOf = async (type, id) => (await one('SELECT version FROM settings_active WHERE ownerKey = ?', ownerKey(type, id)))?.version ?? null;


  async function createVersion(actor, ownerType, ownerId, { document, note = '' }) {
    const parsed = parseSettingsJson(JSON.stringify(document ?? null));
    if (!parsed.settings) fail(422, 'bad_settings', parsed.errors.join(' / '));
    const ownerLabel = ownerType === 'SYSTEM' ? 'SYSTEM' : await codeOf(ownerId);
    for (let attempt = 0; attempt < 6; attempt += 1) { // the version number is chosen inside the insert (MAX + 1) and written into the document there; a clash with a request at the same moment just tries again
      const savedAt = at();
      let out;
      try {
        out = await batch([
          st("INSERT INTO settings_versions(ownerType, ownerId, version, document, savedAt, note) SELECT ?, ?, COALESCE(MAX(version), 0) + 1, json_set(?, '$.settingsVersion', COALESCE(MAX(version), 0) + 1, '$.savedAt', ?, '$.note', ?), ?, ? FROM settings_versions WHERE ownerType = ? AND ownerId = ?",
            ownerType, ownerId, JSON.stringify(parsed.settings), savedAt, note, savedAt, note, ownerType, ownerId),
          auditRow(actor.code, 'settings.create', { sql: "? || '#' || (SELECT MAX(version) FROM settings_versions WHERE ownerType = ? AND ownerId = ?)", params: [ownerLabel, ownerType, ownerId] }, ownerType === 'SYSTEM' ? 'admin' : 'designer', { ifChanged: true }),
          st('SELECT MAX(version) AS version FROM settings_versions WHERE ownerType = ? AND ownerId = ?', ownerType, ownerId),
        ]);
      } catch (e) { if (isUnique(e)) continue; throw e; }
      return { version: out[2].rows[0].version, savedAt, note, warnings: parsed.warnings };
    }
    return fail(503, 'busy', '잠시 뒤에 다시 시도해 주세요');
  }

  async function activateVersion(actor, ownerType, ownerId, version) {
    const out = await batch([
      st('INSERT INTO settings_active(ownerKey, version) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM settings_versions WHERE ownerType = ? AND ownerId = ? AND version = ?) ON CONFLICT(ownerKey) DO UPDATE SET version = excluded.version', ownerKey(ownerType, ownerId), version, ownerType, ownerId, version),
      auditRow(actor.code, 'settings.activate', `${ownerType === 'SYSTEM' ? 'SYSTEM' : await codeOf(ownerId)}#${version}`, ownerType === 'SYSTEM' ? 'admin' : 'designer', { ifChanged: true }),
    ]);
    if (out[0].changes === 0) fail(404, 'not_found');
    return { version, active: true };
  }
  async function listVersions(ownerType, ownerId) {
    const active = await activeVersionOf(ownerType, ownerId);
    return amap(await all('SELECT ownerType, ownerId, version, savedAt, note FROM settings_versions WHERE ownerType = ? AND ownerId = ? ORDER BY version', ownerType, ownerId), (r) => versionView(r, active));
  }
  async function getVersion(ownerType, ownerId, version) {
    const row = await one('SELECT * FROM settings_versions WHERE ownerType = ? AND ownerId = ? AND version = ?', ownerType, ownerId, version);
    if (!row) return null;
    return { ...(await versionView(row, await activeVersionOf(ownerType, ownerId))), document: JSON.parse(row.document) };
  }
  const activeDoc = async (ownerType, ownerId) => { const v = await activeVersionOf(ownerType, ownerId); return v === null ? null : { ownerId: ownerType === 'SYSTEM' ? null : ownerId, version: v, document: (await getVersion(ownerType, ownerId, v)).document }; };

  /** Settings that apply to a subject: owner designer's ACTIVE -> SYSTEM ACTIVE -> built-in config. `requested` = { owner: 'designer'|'system', version }. */
  async function settingsFor(subject, requested = null) {
    const designerActive = subject.ownerDesignerId ? await activeDoc('DESIGNER', subject.ownerDesignerId) : null;
    const systemActive = await activeDoc('SYSTEM', SYSTEM_OWNER);
    let req = null;
    if (requested?.version !== undefined && requested.version !== null) {
      const owner = requested.owner === 'system' ? 'SYSTEM' : 'DESIGNER';
      const ownerId = owner === 'SYSTEM' ? SYSTEM_OWNER : subject.ownerDesignerId; // only the subject's owner designer or SYSTEM
      const v = ownerId === null || ownerId === undefined ? null : await getVersion(owner, ownerId, requested.version);
      if (!v) fail(404, 'version_not_found', '그 설정 버전을 볼 수 없어요');
      req = { ownerType: owner, ownerId: owner === 'SYSTEM' ? null : ownerId, version: v.version, document: v.document, isActive: v.active };
    }
    return resolveSettings({ designerActive, systemActive, requested: req });
  }
  const publicSettingsUsed = async (used) => ({ ...used, ownerId: used.ownerType === 'DESIGNER' ? await codeOf(used.ownerId) : null }); // designer CODE, never the internal id

  // ------------------------------------------------------------ records

  async function uploadRecord(user, input) {
    const raw = input?.record;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail(422, 'bad_record', 'record가 필요해요');
    const mode = raw.mode ?? REGULAR_MODE;
    if (!RECORD_MODES.includes(mode)) fail(422, 'bad_record', `record.mode must be one of ${RECORD_MODES.join(', ')}`);
    const clientMode = user.mode === 'client';
    const staff = isAdmin(user) || user.mode === 'designer';
    if (mode === REGULAR_MODE && !clientMode) fail(403, 'mode_not_allowed', '정규 기록은 내담자 계정만 올릴 수 있어요');
    if (mode !== REGULAR_MODE && !staff) fail(403, 'mode_not_allowed', '테스트·시연·점검 모드 기록은 로그인한 설계자 모드·관리자만 올릴 수 있어요');
    if (typeof raw.id !== 'string' || raw.id === '') fail(422, 'bad_record', 'record.id(기기에서 만든 기록 번호)가 필요해요');
    let record;
    try { record = normalizeRecord({ ...raw, userId: user.code }); } catch (e) { fail(422, 'bad_record', e.message); }
    const contentHash = await canonicalHash(record);
    const readPrev = () => one('SELECT contentHash, uploadedAt FROM records WHERE subjectId = ? AND clientRecordId = ?', user.id, record.id);
    const answer = (prev) => { // the same record id again: the same content is a no-op (200), other content is refused (409)
      if (prev.contentHash !== contentHash) fail(409, 'record_conflict', '같은 기록 번호에 다른 내용이 이미 있어요');
      return { status: 200, body: { stored: false, clientRecordId: record.id, contentHash, uploadedAt: prev.uploadedAt } };
    };
    const known = await readPrev();
    if (known) return answer(known);
    const under = await publicSettingsUsed((await settingsFor(user)).settingsUsed);
    const uploadedAt = at();
    // ONE statement: the unique (subjectId, clientRecordId) decides when two uploads of the same record arrive together (the second one changes nothing and is answered from the stored row)
    const r = await run('INSERT INTO records(subjectId, clientRecordId, contentHash, mode, raw, uploadedAt, uploadedUnderSettings) VALUES (?,?,?,?,?,?,?) ON CONFLICT(subjectId, clientRecordId) DO NOTHING', user.id, record.id, contentHash, record.mode ?? null, JSON.stringify(record), uploadedAt, JSON.stringify(under));
    if (r.changes === 1) return { status: 201, body: { stored: true, clientRecordId: record.id, contentHash, uploadedAt } };
    return answer(await readPrev());
  }
  const canonicalHash = async (record) => tokenHash(canonicalJson(record)); // HMAC of the canonical text
  function resultsOf(record, document) {
    try {
      const units = retagRecord(record, document).units;
      const r = evaluateWithSettings(document, record.activityId, units);
      return { activityScore: r.activityScore, values: r.values, indicators: r.indicators, elements: r.elements };
    } catch { return { error: 'unscorable' }; }
  }
  async function recordsOf(subject, requested = null) {
    const { document, settingsUsed } = await settingsFor(subject, requested);
    const rows = await all('SELECT * FROM records WHERE subjectId = ? ORDER BY id', subject.id);
    return {
      settingsUsed: await publicSettingsUsed(settingsUsed),
      records: rows.map((r) => { const record = JSON.parse(r.raw); return { clientRecordId: r.clientRecordId, mode: r.mode, uploadedAt: r.uploadedAt, uploadedUnderSettings: JSON.parse(r.uploadedUnderSettings), record, results: resultsOf(record, document) }; }),
    };
  }
  async function readSubjectRecords(actor, code, requested) {
    const s = await subjectOrThrow(code);
    if (!s || !(await canReadSubject(actor, s))) fail(403, 'forbidden', '권한이 없어요');
    await audit(actor.code, 'records.read', s.code, await accessVia(actor, s));
    return { subject: await subjectView(s), ...(await recordsOf(s, requested)) };
  }
  /** B2a: the raw records of a subject, one page at a time (`after` = the last row id of the previous page). No scores: the client computes them (src/report/buildReport.js). */
  async function readRawRecords(actor, code, { limit = 100, after = 0 } = {}) {
    const s = await subjectOrThrow(code);
    if (!s || !(await canReadSubject(actor, s))) fail(403, 'forbidden', '권한이 없어요');
    if (after === 0) await audit(actor.code, 'records.read', s.code, await accessVia(actor, s)); // once per full read, not once per page
    const rows = await all('SELECT id, clientRecordId, uploadedAt, uploadedUnderSettings, raw FROM records WHERE subjectId = ? AND id > ? ORDER BY id LIMIT ?', s.id, after, limit + 1);
    const page = rows.slice(0, limit);
    return {
      subject: { code: s.code }, total: (await recordStats(s)).recordCount,
      records: page.map((r) => ({ clientRecordId: r.clientRecordId, uploadedAt: r.uploadedAt, uploadedUnderSettings: JSON.parse(r.uploadedUnderSettings), record: JSON.parse(r.raw) })),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }
  /** B2a: the settings of a subject for a counselor: the one in force now, the versions the subject's records were uploaded under, and the document of the selected one. */
  async function readSubjectSettings(actor, code, requested = null) {
    const s = await subjectOrThrow(code);
    if (!s || !(await canReadSubject(actor, s))) fail(403, 'forbidden', '권한이 없어요');
    await audit(actor.code, 'settings.read', s.code, await accessVia(actor, s));
    const selected = await settingsFor(s, requested);
    const used = (await all('SELECT uploadedUnderSettings AS u, COUNT(*) AS n FROM records WHERE subjectId = ? GROUP BY uploadedUnderSettings ORDER BY MIN(id)', s.id)).map((r) => ({ ...JSON.parse(r.u), records: r.n }));
    return { subject: { code: s.code }, active: await publicSettingsUsed((await settingsFor(s)).settingsUsed), used, selected: { settingsUsed: await publicSettingsUsed(selected.settingsUsed), document: selected.document } };
  }
  /** 보호자: computed FINAL results of the one client this caregiver is linked to (src/guardian/results.js). Records the counselor excluded are left out. No tags, weights, links or settings are sent. */
  async function guardianResults(user) {
    if (user.mode !== 'caregiver') fail(403, 'forbidden', '권한이 없어요');
    const id = await clientOfCaregiver(user.id); const s = id === null ? null : await userById(id);
    if (!s) return { subject: null, activityIds: [], days: [] };
    const notes = await all("SELECT recordRef, entryType FROM counselor_notes WHERE subjectId = ? AND entryType IN ('exclusion', 'exclusion_revoked') ORDER BY id", s.id);
    const hidden = new Set(excludedNow(notes.map((n) => ({ entryType: n.entryType, recordRef: n.recordRef }))));
    const records = (await all('SELECT clientRecordId, raw FROM records WHERE subjectId = ? ORDER BY id', s.id)).filter((r) => !hidden.has(r.clientRecordId)).map((r) => JSON.parse(r.raw));
    await audit(user.code, 'results.read', s.code, 'caregiver');
    return { subject: { code: s.code }, ...buildGuardianResults(records, (await settingsFor(s)).document) };
  }
  /** The subject's own raw records (no scores), for local history / allocation. Not tied to resultDisclosure. */
  async function myRecords(user) {
    if (user.mode !== 'client') fail(403, 'forbidden', '내담자만 볼 수 있어요');
    return { subject: { code: user.code }, records: (await all('SELECT clientRecordId, uploadedAt, raw FROM records WHERE subjectId = ? ORDER BY id', user.id)).map((r) => ({ clientRecordId: r.clientRecordId, uploadedAt: r.uploadedAt, record: JSON.parse(r.raw) })) };
  }
  /** The settings that apply to this subject (document + settingsUsed). */
  async function mySettings(user) {
    if (user.mode !== 'client') fail(403, 'forbidden', '내담자만 볼 수 있어요');
    const { document, settingsUsed } = await settingsFor(user);
    return { settingsUsed: await publicSettingsUsed(settingsUsed), document };
  }

  // ------------------------------------------------------------ notes (append-only)
  const ENTRY_TYPES = ['note', 'exclusion', 'exclusion_revoked'];
  const noteView = async (n) => ({ id: n.id, subjectCode: await codeOf(n.subjectId), counselorCode: await codeOf(n.counselorId), entryType: n.entryType ?? 'note', text: n.text, recordId: n.recordRef ?? null, reason: n.reason ?? null, createdAt: n.createdAt, correctionOf: n.correctionOf });
  /** Record ids that are excluded RIGHT NOW according to a list of entries (oldest first): the last exclusion / revocation of a record decides. */
  const excludedNow = (entries) => { const m = new Map(); for (const e of entries) if (e.recordRef && (e.entryType === 'exclusion' || e.entryType === 'exclusion_revoked')) m.set(e.recordRef, e.entryType === 'exclusion'); return [...m].filter(([, v]) => v).map(([k]) => k); };
  /**
   * Append one entry to the counselor log. Entries are never changed or deleted (triggers); stored records are never touched.
   *   note               { text }
   *   exclusion          { recordId, reason }   marks ONE session record as left out of the counselor's report
   *   exclusion_revoked  { recordId, reason? }  a NEW entry that undoes the latest exclusion of that record
   */

  async function addNote(actor, code, text, correctionOf = null, { entryType = 'note', recordId = null, reason = null } = {}) {
    const s = await subjectOrThrow(code);
    if (!s || actor.mode !== 'counselor' || !(await activeLink(actor.id, s.id))) fail(403, 'forbidden', '권한이 없어요');
    if (!ENTRY_TYPES.includes(entryType)) fail(422, 'bad_entry', '알 수 없는 종류예요');
    const trimmed = typeof text === 'string' ? text.trim() : '';
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (entryType === 'note' && trimmed === '') fail(422, 'bad_entry', '메모 내용이 필요해요');
    if (entryType !== 'note') {
      if (typeof recordId !== 'string' || recordId === '') fail(422, 'bad_entry', '기록 번호가 필요해요');
      if (entryType === 'exclusion' && why === '') fail(422, 'reason_required', '제외 사유가 필요해요');
    }
    let ref = null;
    if (entryType !== 'note') {
      const row = await one('SELECT raw FROM records WHERE subjectId = ? AND clientRecordId = ?', s.id, recordId);
      if (!row) fail(404, 'record_not_found', '그 기록을 찾을 수 없어요');
      if (JSON.parse(row.raw).kind !== 'session') fail(422, 'not_a_session', '세션 기록만 제외할 수 있어요');
      ref = recordId;
    }
    const body = entryType === 'note' ? trimmed : (why || '(사유 없음)');
    const action = correctionOf ? 'note.correct' : (entryType === 'note' ? 'note.add' : entryType === 'exclusion' ? 'exclusion.add' : 'exclusion.revoke');
    // "is this record excluded right now" = the LATEST exclusion / revocation entry of ANY author for it. That judgement is the WHERE of the insert itself, so two counselors at once cannot both exclude it
    // (exactly one row is stored; the other gets changes = 0 and a 409). A note has no such condition.
    const latest = "(SELECT entryType FROM counselor_notes WHERE subjectId = ? AND recordRef = ? AND entryType IN ('exclusion', 'exclusion_revoked') ORDER BY id DESC LIMIT 1)";
    const cond = entryType === 'note' ? '1' : entryType === 'exclusion' ? `${latest} IS NOT 'exclusion'` : `${latest} IS 'exclusion'`;
    const out = await batch([
      st(`INSERT INTO counselor_notes(subjectId, counselorId, text, createdAt, correctionOf, entryType, recordRef, reason) SELECT ?,?,?,?,?,?,?,? WHERE ${cond}`,
        s.id, actor.id, body, at(), correctionOf, entryType, ref, entryType === 'note' ? null : why || null, ...(entryType === 'note' ? [] : [s.id, ref])),
      st('SELECT * FROM counselor_notes WHERE id = last_insert_rowid()'),
      auditRow(actor.code, action, s.code, 'counselor', { ifChanged: true }),
    ]);
    if (out[0].changes === 0) {
      if (entryType === 'exclusion') fail(409, 'already_excluded', '이미 제외된 기록이에요');
      fail(409, 'not_excluded', '제외되어 있지 않은 기록이에요');
    }
    return noteView(out[1].rows[0]);
  }
  async function correctNote(actor, noteId, text) {
    const n = await one('SELECT * FROM counselor_notes WHERE id = ?', noteId);
    if (!n || n.counselorId !== actor.id) fail(403, 'forbidden', '권한이 없어요'); // only the author corrects, and only while still linked (addNote checks)
    if ((n.entryType ?? 'note') !== 'note') fail(422, 'bad_entry', '제외 표시는 정정하지 않고 취소 항목을 새로 더해요');
    return addNote(actor, await codeOf(n.subjectId), text, n.id);
  }
  async function listNotes(actor, code) {
    const s = await subjectOrThrow(code);
    if (!s) fail(403, 'forbidden', '권한이 없어요');
    if (!(await canReadSubject(actor, s))) fail(403, 'forbidden', '권한이 없어요');
    // B2b: exclusion entries are shared with everyone who may read the subject (all linked counselors, the owning designer and admin, read-only for the latter);
    // ordinary notes stay as before: the author sees their own, admin sees all, a designer sees none.
    const rows = (await all('SELECT * FROM counselor_notes WHERE subjectId = ? ORDER BY id', s.id)).filter((n) => isAdmin(actor) || (n.entryType ?? 'note') !== 'note' || n.counselorId === actor.id);
    await audit(actor.code, 'notes.read', s.code, await accessVia(actor, s));
    return amap(rows, noteView);
  }
  /** Entries plus the record ids that are excluded now (what the counselor's report leaves out). */
  async function readLog(actor, code) {
    const notes = await listNotes(actor, code);
    return { notes, excludedRecordIds: excludedNow(notes.map((n) => ({ entryType: n.entryType, recordRef: n.recordId }))) };
  }

  // ------------------------------------------------------------ admin lists
  const relationCodes = async (u) => {
    if (u.type === 'client') { const g = await caregiverOf(u.id); return { caregiverCode: g === null ? null : await codeOf(g) }; }
    if (u.type === 'caregiver') { const c = await clientOfCaregiver(u.id); return { clientCode: c === null ? null : await codeOf(c) }; }
    return {};
  };
  const userView = async (u, forAdmin) => ({ code: u.code, type: u.type, modes: u.modes, status: u.status, ownerDesignerCode: u.ownerDesignerId ? await codeOf(u.ownerDesignerId) : null, resultDisclosure: u.type === 'client' ? u.resultDisclosure : undefined, createdAt: u.createdAt, issuedByCode: u.createdBy ? await codeOf(u.createdBy) : null, ...(forAdmin ? { loginId: u.loginId } : {}) });
  const listUsers = async () => amap(await amap(await all('SELECT * FROM users ORDER BY code'), hydrate), async (u) => ({ ...(await userView(u, true)), ...(await relationCodes(u)), ...(u.type === 'client' ? { profile: await profileOf(u.id) } : {}) }));
  /** Issuer mode: the clients this expert is responsible for, with the caregiver code and status. The name and birth date come only for a client the expert is also linked to (see canReadProfile). */
  async function listOwnClients(actor) {
    if (actor.mode !== 'issuer') fail(403, 'forbidden', '권한이 없어요');
    const rows = await amap(await all("SELECT u.* FROM users u JOIN user_roles r ON r.userId = u.id AND r.role = 'client' WHERE u.ownerDesignerId = ? ORDER BY u.code", actor.id), hydrate);
    return { clients: await amap(rows, async (c) => { const gid = await caregiverOf(c.id); const g = gid === null ? null : await userById(gid); return { code: c.code, status: c.status, createdAt: c.createdAt, caregiver: g ? { code: g.code, status: g.status } : null, ...((await canReadProfile(actor, c)) ? { profile: await profileOf(c.id) } : {}) }; }) };
  }
  const me = async (u) => ({ code: u.code, type: u.type, modes: u.modes, loginId: u.loginId, status: u.status, resultDisclosure: u.type === 'client' ? u.resultDisclosure : undefined, ownerDesignerCode: u.ownerDesignerId ? await codeOf(u.ownerDesignerId) : null, recordModes: recordModesOf(u) });
  const recordModesOf = (u) => [...new Set([...(u.type === 'client' ? ['regular'] : []), ...(u.type === 'admin' || u.type === 'expert' ? ['test', 'demo', 'check'] : [])])];


  /** CLI: create or reset the first admin. Not reachable through HTTP. */
  async function createAdmin({ loginId, password }) {
    const id = checkLoginId(loginId); if (!id.ok) throw new Error(id.error);
    const pw = checkPassword(password, id.loginId); if (!pw.ok) throw new Error(pw.error);
    const hash = await hashPassword(password);
    const existing = await one('SELECT * FROM users WHERE loginId = ?', id.loginId);
    if (existing) {
      if ((await typeOf(existing.id)) !== 'admin') throw new Error('이미 쓰는 아이디예요');
      await batch([
        st('UPDATE users SET passwordHash = ?, passwordChangedAt = ?, failedAttempts = 0, lockedUntil = NULL WHERE id = ?', hash, at(), existing.id),
        st('UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL', at(), existing.id),
        auditRow(existing.code, 'password.reset-cli', existing.code, 'admin'),
      ]);
      return { code: existing.code, created: false };
    }
    let out;
    try {
      out = await batch([
        st("INSERT INTO code_counters(prefix, n) VALUES ('A', 1) ON CONFLICT(prefix) DO UPDATE SET n = n + 1"),
        st(`INSERT INTO users(code, loginId, passwordHash, status, createdAt, passwordChangedAt) VALUES (${codeSql('A')}, ?, ?, 'active', ?, ?)`, id.loginId, hash, at(), at()),
        st(`INSERT INTO user_roles(userId, role) VALUES ((SELECT id FROM users WHERE code = ${codeSql('A')}), 'admin')`),
        st(`INSERT INTO audit_log(actor, action, target, at, role) VALUES (${codeSql('A')}, 'account.create-admin-cli', ${codeSql('A')}, ?, 'admin')`, at()),
        st(`SELECT ${codeSql('A')} AS code`),
      ]);
    } catch (e) { if (isUnique(e, 'users.loginId')) throw new Error('이미 쓰는 아이디예요'); throw e; }
    return { code: out[out.length - 1].rows[0].code, created: true };
  }

  /** Housekeeping: removes sessions that ended more than a day ago (expired or logged out) and activation / reset codes that expired or were used more than 30 days ago.
   *  Nothing the research data or the audit log depends on. Safe to run any time and more than once (Workers: the daily Cron Trigger, see worker/index.js). */
  async function purgeExpired() {
    const day = iso(new Date(now().getTime() - 24 * 3600 * 1000));
    const month = iso(new Date(now().getTime() - 30 * 24 * 3600 * 1000));
    const out = await batch([
      st('DELETE FROM sessions WHERE expiresAt < ? OR (revokedAt IS NOT NULL AND revokedAt < ?)', day, day),
      st('DELETE FROM invites WHERE expiresAt < ? OR (usedAt IS NOT NULL AND usedAt < ?)', month, month),
    ]);
    return { sessions: out[0].changes, invites: out[1].changes };
  }

  return {
    purgeExpired, audit, userByCode, userById, createExpert, issueClient, issueCaregiver, listOwnClients, disableUser, issueResetCode, activate, resetPassword, login, userForSession, logout,
    listSubjects, readProfile, setProfile, readConsultations, saveConsultation, listPlanVersions, getPlanVersion, createPlanVersion, activatePlanVersion, readActivePlan, myPlan, link, unlink, setDisclosure, setOwnerDesigner, subjectOrThrow, canManageSubject, canReadSubject, createVersion, activateVersion, listVersions, getVersion, settingsFor,
    uploadRecord, listLinks, publicUsed: publicSettingsUsed, readSubjectRecords, readRawRecords, readSubjectSettings, readLog, guardianResults, myRecords, mySettings, enableUser, addNote, correctNote, listNotes, listUsers, userView, me, createAdmin, SYSTEM_OWNER,
    db,
  };
}
