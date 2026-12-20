import { randomBytes } from 'node:crypto';
// NOTE (accounts restructure): the flow below still uses the OLD screens (admin creates designer / counselor / participant, role chooser). It must be rewritten for the new flow (admin creates an expert; the expert issues a client in 「계정 발급」; expert tabs) before it runs again. Only the code regex was updated.
// Real-browser run of Phase B1 against the PRODUCTION build served by the real server on a temporary database.
// Usage (after `npm run build` and `npm run server:build`):  node e2e/login.mjs [--skip-flow]
// admin login -> create a designer -> activate -> designer creates a subject -> activate -> subject logs in -> one day of activities -> records reached the server.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Findings, autopilot, exists, launch, newPage } from './lib.mjs';

const PORT = 3991; const BASE = `http://localhost:${PORT}/`;
const SKIP_FLOW = process.argv.includes('--skip-flow');
const dir = mkdtempSync(join(tmpdir(), 'audhat-e2e-'));
const dbPath = join(dir, 'e2e.sqlite');
const PW = process.env.E2E_PASSWORD || `e2e-${randomBytes(9).toString('hex')}`;
const results = [];
const check = (name, pass, note = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${note}`); };

const created = spawnSync(process.execPath, ['dist-server/createAdmin.js'], { env: { ...process.env, AUDHAT_DB_PATH: dbPath, AUDHAT_ADMIN_LOGIN_ID: 'e2e.admin', AUDHAT_ADMIN_PASSWORD: PW }, encoding: 'utf8' });
if (created.status !== 0) { console.error(created.stderr || created.stdout); process.exit(1); }
const server = spawn(process.execPath, ['dist-server/index.js'], { env: { ...process.env, AUDHAT_DB_PATH: dbPath, AUDHAT_STATIC_DIR: 'dist', PORT: String(PORT), HOST: '127.0.0.1', NODE_ENV: 'e2e', AUDHAT_DEV: '1' }, stdio: 'ignore' });
for (let i = 0; i < 50; i += 1) { try { if ((await fetch(BASE)).ok) break; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 200)); }

const findings = new Findings();
const { browser, context } = await launch();
const page = await newPage(context, findings, 'login');
const loginAs = async (id) => { await page.waitForSelector('#login-id'); await page.fill('#login-id', id); await page.fill('#login-password', PW); await page.click('.login-submit'); };
const logout = async () => { await page.click('.app-header .logout'); await page.waitForSelector('.login-form'); };
const activate = async (code, id) => {
  await page.click('.to-activate'); await page.waitForSelector('.activate-form');
  await page.fill('#act-code', code); await page.fill('#act-login-id', id); await page.fill('#act-password', PW); await page.fill('#act-password2', PW); await page.click('.activate-submit');
  await page.waitForSelector('.login-form');
};
try {
  await page.goto(BASE);
  await page.waitForSelector('.login-form');
  check('the first screen is the login (no code boxes)', !(await exists(page, '#participant-code')) && !(await exists(page, '.mode-toggle')));
  await page.fill('#login-id', 'nobody'); await page.fill('#login-password', 'wrong-password'); await page.click('.login-submit');
  await page.waitForFunction(() => document.querySelector('.error')?.textContent.length > 0);
  check('a wrong login shows the generic message', (await page.textContent('.error')) === '아이디 또는 비밀번호가 맞지 않아요.');
  await loginAs('E2E.Admin'); await page.waitForSelector('.go-accounts');
  check('admin login (id typed in capitals) reaches the admin area', true);
  await page.click('.go-accounts'); await page.waitForSelector('.create-designer'); await page.click('.create-designer'); await page.waitForSelector('.once-code .code-value');
  const designerCode = await page.textContent('.once-code .code-value');
  check('a designer account is created with a one-time code', designerCode.length >= 8);
  await logout(); await activate(designerCode, 'e2e.designer'); await loginAs('e2e.designer'); await page.waitForSelector('.go-subjects');
  check('designer activates and logs in', true);
  await page.click('.go-subjects'); await page.waitForSelector('.create-subject'); await page.click('.create-subject'); await page.waitForSelector('.once-code .code-value');
  const subjectCode = await page.textContent('.once-code .code-value');
  const listText = await page.textContent('body');
  check('designer creates a subject; no login id of anyone else is shown', !/e2e\.admin/.test(listText));
  await logout(); await activate(subjectCode, 'e2e.kid'); await loginAs('e2e.kid');
  await page.waitForSelector('input[name="preferred"]');
  check('the subject logs in and sees today\'s activities', true);
  if (!SKIP_FLOW) {
    // the LAST item of the list (an activity the old stub list did not contain): Start must move on, never silently do nothing
    const listed = await page.$$eval('input[name="preferred"]', (els) => els.map((e) => e.value));
    await page.check('input[name="preferred"] >> nth=-1'); await page.click('.start-today');
    const name = `Start with the last listed activity (${listed.at(-1)}) moves on`;
    try { await page.waitForSelector('.start-today', { state: 'detached', timeout: 15000 }); check(name, true); } catch { check(name, false, await page.textContent('.start-error').catch(() => '')); }
    const ok = await autopilot(page, { timeoutMs: 900000, done: async () => (await exists(page, '.today-summary')) || ((await exists(page, '.start')) && !(await exists(page, '.settings'))) });
    check('the day of activities finished', ok);
    await new Promise((r) => setTimeout(r, 2500)); // the queue sends in the background
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare('SELECT mode, json_extract(raw, \'$.kind\') AS kind FROM records').all();
    db.close();
    check('session records and the final day record reached the server', rows.filter((r) => r.kind === 'session').length >= 3 && rows.some((r) => r.kind === 'flow'), `${rows.length} records`);
    const status = await page.textContent('.sync-slot').catch(() => '');
    check('the sync line has nothing left to send', /모든 기록이 서버에 보내졌어요|^$/.test(status.replace(/\s*\S+\s*로그아웃\s*$/, '').trim()) || !/보낼 기록/.test(status), status.trim().slice(0, 80));
  }
  await page.reload(); await page.waitForSelector('input[name="preferred"], .today-summary, .start, .home', { timeout: 15000 });
  check('a reload keeps the session (cookie) and goes back to the subject area', true);
} catch (e) { check('scenario', false, e.message.slice(0, 200)); await page.screenshot({ path: 'e2e-artifacts/FAIL-login.png' }).catch(() => {}); }
await browser.close(); server.kill();
try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
// a 401 from /me (nobody logged in yet) and from a wrong login is expected; the browser reports it as a console error
findings.list = findings.list.filter((f) => !(/401/.test(f.text) && (f.kind === 'console.error' || /\/(me|auth\/login)$/.test(f.text))));
for (const f of findings.list.slice(0, 8)) console.log(`FINDING ${f.kind}: ${f.text.slice(0, 160)}`);
console.log(`${results.filter(Boolean).length}/${results.length} passed; findings ${findings.list.length}`);
process.exit(results.every(Boolean) && findings.list.length === 0 ? 0 : 1);
