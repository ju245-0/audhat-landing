import { randomBytes } from 'node:crypto';
// NOTE (accounts restructure): the flow below still uses the OLD screens (admin creates designer / counselor / participant, role chooser). It must be rewritten for the new flow (admin creates an expert; the expert issues a client in 「계정 발급」; expert tabs) before it runs again. Only the code regex was updated.
// Real-browser run of Phase B2a: counselor screens connected to the server (PRODUCTION build + real server + temporary database).
// Usage (after `npm run build` and `npm run server:build`):  node e2e/counselorServer.mjs
// admin makes a designer + a counselor; designer makes a subject and links the counselor; the subject uploads 3 session records;
// the counselor logs in -> subject list -> report -> adds a note -> excludes a session (report says 정정 1건) -> un-excludes. Screenshots at 3 sizes.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Findings, launch, newPage } from './lib.mjs';

const PORT = 3992; const BASE = `http://localhost:${PORT}/`;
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
const page = await newPage(context, findings, 'counselor');
const loginAs = async (id) => { await page.waitForSelector('#login-id'); await page.fill('#login-id', id); await page.fill('#login-password', PW); await page.click('.login-submit'); };
const logout = async () => { await page.click('.app-header .logout'); await page.waitForSelector('.login-form'); };
const activate = async (code, id) => {
  await page.click('.to-activate'); await page.waitForSelector('.activate-form');
  await page.fill('#act-code', code); await page.fill('#act-login-id', id); await page.fill('#act-password', PW); await page.fill('#act-password2', PW); await page.click('.activate-submit');
  await page.waitForSelector('.login-form');
};
const SIZES = [['1280x800', 1280, 800], ['768x1024', 768, 1024], ['390x844', 390, 844]];
const shots = async (name) => {
  for (const [label, w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(150);
    await page.screenshot({ path: `e2e-artifacts/counselor-${name}-${label}.png`, fullPage: true });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`${name} at ${label}: no horizontal page scroll`, over <= 1, `overflow ${over}px`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
};
const record = (id, hoursAgo, tags) => ({ id, userId: 'x', activityId: 'song_word', sessionId: `s-${id}`, kind: 'session', recordedAt: new Date(Date.now() - hoursAgo * 3600000).toISOString(), mode: 'regular', completedTrials: tags.length, data: { status: 'completed', units: tags.map((t, i) => ({ id: `t${i}`, tags: [t], measures: t === 'HIT' ? { rt_ms: 400 + i * 50 } : {}, attrs: {} })), raw: [], presented: [], settings: {} } });
try {
  await page.goto(BASE);
  await page.waitForSelector('.login-form');
  await loginAs('e2e.admin'); await page.waitForSelector('.go-accounts');
  await page.click('.go-accounts'); await page.waitForSelector('.create-designer');
  await page.click('.create-designer'); await page.waitForSelector('.once-code .code-value');
  const designerCode = await page.textContent('.once-code .code-value');
  await page.click('.create-counselor'); await page.waitForFunction((d) => document.querySelector('.once-code .code-value')?.textContent !== d, designerCode);
  const counselorCode = await page.textContent('.once-code .code-value');
  const counselorAccount = (await page.textContent('.once-code')).match(/C-\d{4}/)[0];
  await logout(); await activate(designerCode, 'e2e.designer'); await loginAs('e2e.designer'); await page.waitForSelector('.go-subjects');
  await page.click('.go-subjects'); await page.waitForSelector('.create-subject'); await page.click('.create-subject'); await page.waitForSelector('.once-code .code-value');
  const subjectCode = await page.textContent('.once-code .code-value');
  await logout(); await activate(counselorCode, 'e2e.counselor');
  // the counselor is not linked yet: an empty list
  await loginAs('e2e.counselor'); await page.waitForSelector('.counselor-empty');
  check('an unlinked counselor lands on the subject list with the empty-state message', (await page.textContent('.counselor-empty')).includes('연결된 참가자가 없어요'));
  await shots('empty');
  await logout(); await loginAs('e2e.designer'); await page.waitForSelector('.go-subjects'); await page.click('.go-subjects');
  await page.waitForSelector('.manage-links'); await page.click('.manage-links'); await page.waitForSelector('#link-code-input'); await page.fill('#link-code-input', counselorAccount); await page.click('.link-counselor'); await page.waitForSelector('.confirm-yes'); await page.click('.confirm-yes'); await page.waitForSelector('.linked-row');
  await page.waitForTimeout(800);
  await logout();
  // the subject activates and uploads records through the app's own session cookie
  await activate(subjectCode, 'e2e.kid'); await loginAs('e2e.kid'); await page.waitForSelector('input[name="preferred"]');
  const posted = await page.evaluate(async (recs) => {
    const out = [];
    for (const r of recs) out.push((await fetch('/records', { method: 'POST', credentials: 'same-origin', headers: { 'X-Audhat-Csrf': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ record: r }) })).status);
    return out;
  }, [record('e2e-1', 30, ['HIT', 'HIT', 'OMI']), record('e2e-2', 5, ['HIT', 'OMI', 'OMI', 'HIT']), record('e2e-3', 2, ['HIT', 'HIT', 'HIT'])]);
  check('three session records were uploaded', posted.every((s) => s === 201), posted.join(','));
  await logout(); await loginAs('e2e.counselor');
  await page.waitForSelector('.participant');
  check('the linked subject shows with its record count', (await page.textContent('.participant')).includes('기록 3개'), (await page.textContent('.participant')).trim().slice(0, 80));
  await shots('list');
  await page.click('.participant-open'); await page.waitForSelector('.frame-root');
  check('the subject view lists the sessions and shows which settings computed the numbers', (await page.$$('.session-item')).length === 3 && (await page.textContent('.settings-used')).includes('계산했어요'));
  await shots('subject');
  await page.fill('.note-input', '첫 관찰 메모'); await page.click('.note-save'); await page.waitForSelector('.note-row');
  check('a note is added and listed', (await page.textContent('.note-row')).includes('첫 관찰 메모'));
  await page.click('.exclude >> nth=0'); await page.waitForSelector('.reason-input');
  await page.click('.exclude-confirm');
  check('an exclusion without a reason is refused', (await page.textContent('.reason-msg')).includes('사유'));
  await page.fill('.reason-input', '아이가 자리를 비움'); await page.click('.exclude-confirm'); await page.waitForSelector('.is-excluded');
  check('the session is marked as left out', true);
  await page.click('.open-report'); await page.waitForSelector('.report-corrections');
  check('the report says 정정 1건 반영 and names the settings used', (await page.textContent('.report-corrections')).includes('정정 1건 반영') && (await page.textContent('.report-settings-used')).length > 10);
  await shots('report');
  await page.click('.toggle-exclusions'); await page.waitForFunction(() => !document.querySelector('.report-corrections').textContent.includes('정정 1건 반영'));
  check('the toggle shows the report without the exclusions', true);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('.export-raw')]);
  check('the raw CSV downloads with the participant code in the name', /^S-\d{4}_raw\.csv$/.test(download.suggestedFilename()), download.suggestedFilename());
  await page.emulateMedia({ media: 'print' });
  check('print view hides the buttons', !(await page.isVisible('.export-raw')));
  await page.emulateMedia({ media: 'screen' });
  await page.click('.back'); await page.waitForSelector('.unexclude'); await page.click('.unexclude');
  await page.waitForFunction(() => !document.querySelector('.is-excluded'));
  check('un-excluding restores the session (a new log entry, nothing deleted)', true);
  check('no login id is on screen', !/e2e\.(admin|designer|counselor|kid)/.test(await page.textContent('body')));
} catch (e) { check('scenario', false, e.message.slice(0, 200)); await page.screenshot({ path: 'e2e-artifacts/FAIL-counselorServer.png' }).catch(() => {}); }
await browser.close(); server.kill();
try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
findings.list = findings.list.filter((f) => !(/401|403/.test(f.text) && (f.kind === 'console.error' || /\/(me|auth\/login)$/.test(f.text))));
for (const f of findings.list.slice(0, 8)) console.log(`FINDING ${f.kind}: ${f.text.slice(0, 160)}`);
console.log(`${results.filter(Boolean).length}/${results.length} passed; findings ${findings.list.length}`);
process.exit(results.every(Boolean) && findings.list.length === 0 ? 0 : 1);
