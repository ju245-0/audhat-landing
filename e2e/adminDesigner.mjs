import { randomBytes } from 'node:crypto';
// NOTE (accounts restructure): the flow below still uses the OLD screens (admin creates designer / counselor / participant, role chooser). It must be rewritten for the new flow (admin creates an expert; the expert issues a client in 「계정 발급」; expert tabs) before it runs again. Only the code regex was updated.
// Real-browser run of Phase B2b against the PRODUCTION build + real server + temporary database.
// Usage (after `npm run build` and `npm run server:build`):  node e2e/adminDesigner.mjs
// admin creates designer + 2 counselors; designer creates a subject, saves a settings version (NOT active), compares, activates with confirmation,
// edits the report settings, links both counselors; the subject uploads records; counselor 1 excludes a session; counselor 2 sees the same exclusion
// and revokes it; counselor 1 sees it revoked; the designer sees the exclusion log read-only. Screenshots at 3 sizes.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Findings, launch, newPage } from './lib.mjs';

const PORT = 3993; const BASE = `http://localhost:${PORT}/`;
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
const page = await newPage(context, findings, 'admin-designer');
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
    await page.screenshot({ path: `e2e-artifacts/admin-${name}-${label}.png`, fullPage: true });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`${name} at ${label}: no horizontal page scroll`, over <= 1, `overflow ${over}px`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
};
const lastCodes = async () => ({ code: await page.textContent('.once-code .code-value'), account: (await page.textContent('.once-code')).match(/(?:CG|[AEC])-\d{4}/)[0] });
const record = (id, hoursAgo, tags) => ({ id, userId: 'x', activityId: 'song_word', sessionId: `s-${id}`, kind: 'session', recordedAt: new Date(Date.now() - hoursAgo * 3600000).toISOString(), mode: 'regular', completedTrials: tags.length, data: { status: 'completed', units: tags.map((t, i) => ({ id: `t${i}`, tags: [t], measures: t === 'HIT' ? { rt_ms: 400 + i * 50 } : {}, attrs: {} })), raw: [], presented: [], settings: {} } });
const cellSel = (row, col) => `input.cell[data-row="${row}"][data-col="${col}"]`;
const typeCell = async (row, col, v) => { await page.fill(cellSel(row, col), v); await page.dispatchEvent(cellSel(row, col), 'change'); };
const confirmLink = async (account) => {
  await page.fill('#link-code-input', account); await page.click('.link-counselor'); await page.waitForSelector('.confirm-yes');
  check(`linking ${account} asks for confirmation naming the counselor`, (await page.textContent('.confirm-text')).includes(account));
  await page.click('.confirm-yes'); await page.waitForSelector(`.linked-row[data-counselor="${account}"]`);
};
try {
  await page.goto(BASE);
  await page.waitForSelector('.login-form');
  await loginAs('e2e.admin'); await page.waitForSelector('.go-accounts');
  check('admin home has the link-management entry', await page.isVisible('.go-links'));
  await page.click('.go-accounts'); await page.waitForSelector('.create-designer');
  await page.click('.create-designer'); await page.waitForSelector('.once-code .code-value');
  const designer = await lastCodes();
  await page.click('.create-counselor'); await page.waitForFunction((d) => document.querySelector('.once-code .code-value')?.textContent !== d, designer.code);
  const c1 = await lastCodes();
  await page.click('.create-counselor'); await page.waitForFunction((d) => document.querySelector('.once-code .code-value')?.textContent !== d, c1.code);
  const c2 = await lastCodes();
  await logout(); await activate(designer.code, 'e2e.designer'); await activate(c1.code, 'e2e.counsel1'); await activate(c2.code, 'e2e.counsel2');

  // ---- designer: save (not active) -> compare -> activate with confirmation
  await loginAs('e2e.designer'); await page.waitForSelector('.go-subjects');
  await page.click('.go-subjects'); await page.waitForSelector('.create-subject'); await page.click('.create-subject'); await page.waitForSelector('.once-code .code-value');
  const subject = await lastCodes();
  await page.click('.back'); await page.waitForSelector('.go-designer'); await page.click('.go-designer'); await page.waitForSelector('table.designer-table');
  await typeCell('song_word', 'correct', '1'); await page.fill('.save-note', 'first'); await page.click('.save');
  await page.waitForFunction(() => /저장했어요/.test(document.querySelector('.save-status')?.textContent ?? ''));
  check('saving says the version is not in use yet', (await page.textContent('.save-status')).includes('아직 사용 중이 아니에요'));
  await typeCell('song_word', 'correct', '2'); await page.fill('.save-note', 'second'); await page.click('.save');
  await page.waitForFunction(() => /버전 2/.test(document.querySelector('.save-status')?.textContent ?? ''));
  await page.click('.nav-history'); await page.waitForSelector('table.versions');
  check('two versions listed, none active, author is the designer code', (await page.$$('table.versions tbody tr')).length === 2 && (await page.$$('.active-marker')).length === 0 && (await page.textContent('tr[data-version="1"]')).includes(designer.account));
  await page.selectOption('.cmp-a', '1'); await page.selectOption('.cmp-b', '2'); await page.click('.compare-btn'); await page.waitForSelector('.cmp-out .diff-table');
  check('the compare view lists the changed cell', (await page.textContent('.cmp-out')).includes('song_word'));
  await page.click('tr[data-version="2"] .activate'); await page.waitForSelector('.activate-confirm');
  const confirmText = await page.textContent('.activate-confirm');
  check('the confirmation names the version, the number of participants and the warnings', confirmText.includes('버전 2') && /참가자: 1명/.test(confirmText) && confirmText.includes('이미 모인 기록은 바뀌지 않아요') && confirmText.includes('프로그램 도중'));
  await shots('history-confirm');
  await page.click('.activate-yes'); await page.waitForSelector('tr[data-version="2"] .active-marker');
  check('after confirming, version 2 is the one in use and version 1 is not', !(await page.$('tr[data-version="1"] .active-marker')));

  // ---- report settings page
  await page.click('.nav-report'); await page.waitForSelector('.report-settings-page');
  check('report settings show the provisional defaults', (await page.textContent('.report-settings-page')).includes('임시 기본값') && (await page.$$('.pairs-table tbody tr')).length === 2);
  await page.fill('.report-gap', '20'); await page.dispatchEvent('.report-gap', 'change');
  await page.fill('.save-note', 'gap'); await page.click('.save'); await page.waitForFunction(() => /버전 3/.test(document.querySelector('.save-status')?.textContent ?? ''));
  await shots('report-settings');
  await page.click('.designer-home');

  // ---- designer links both counselors
  await page.waitForSelector('.go-subjects'); await page.click('.go-subjects'); await page.waitForSelector('.manage-links'); await page.click('.manage-links'); await page.waitForSelector('.link-add');
  await confirmLink(c1.account); await confirmLink(c2.account);
  check('both counselors are listed as linked', (await page.$$('.linked-row')).length === 2);
  await shots('links');
  await logout();

  // ---- the subject uploads records
  await activate(subject.code, 'e2e.kid'); await loginAs('e2e.kid'); await page.waitForSelector('input[name="preferred"]');
  const posted = await page.evaluate(async (recs) => {
    const out = [];
    for (const r of recs) out.push((await fetch('/records', { method: 'POST', credentials: 'same-origin', headers: { 'X-Audhat-Csrf': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ record: r }) })).status);
    return out;
  }, [record('e2e-1', 30, ['HIT', 'HIT', 'OMI']), record('e2e-2', 5, ['HIT', 'OMI', 'OMI', 'HIT'])]);
  check('records uploaded', posted.every((s) => s === 201), posted.join(','));
  await logout();

  // ---- counselor 1 excludes; counselor 2 sees the same and revokes; counselor 1 sees it revoked
  await loginAs('e2e.counsel1'); await page.waitForSelector('.participant-open'); await page.click('.participant-open'); await page.waitForSelector('.frame-activity-rec');
  await page.click('.frame-activity-rec .exclude >> nth=0'); await page.fill('.reason-input', '아이가 자리를 비움'); await page.click('.exclude-confirm'); await page.waitForSelector('.is-excluded');
  check('counselor 1 excluded a session', true);
  await logout();
  await loginAs('e2e.counsel2'); await page.waitForSelector('.participant-open'); await page.click('.participant-open'); await page.waitForSelector('.frame-activity-rec');
  const badge = await page.textContent('.excluded-badge').catch(() => '');
  check('counselor 2 sees the same exclusion with the author and the reason', badge.includes(c1.account) && badge.includes('아이가 자리를 비움'), badge.trim().slice(0, 80));
  await page.click('.open-report'); await page.waitForSelector('.report-corrections');
  check('counselor 2\'s report counts the same correction', (await page.textContent('.report-corrections')).includes('정정 1건 반영'));
  await page.click('.back'); await page.waitForSelector('.unexclude'); await page.click('.unexclude'); await page.waitForFunction(() => !document.querySelector('.is-excluded'));
  check('counselor 2 revoked it (a new entry)', true);
  await logout();
  await loginAs('e2e.counsel1'); await page.waitForSelector('.participant-open'); await page.click('.participant-open'); await page.waitForSelector('.frame-activity-rec');
  check('counselor 1 now sees the session included again', !(await page.$('.is-excluded')));
  await logout();

  // ---- designer: read-only exclusion log; unlink keeps everything
  await loginAs('e2e.designer'); await page.waitForSelector('.go-subjects'); await page.click('.go-subjects'); await page.waitForSelector('.manage-links'); await page.click('.manage-links'); await page.waitForSelector('.exclusion-table');
  const rows = await page.$$eval('.exclusion-table tbody tr', (trs) => trs.map((t) => t.textContent));
  check('the designer sees both log entries (read-only), with author codes', rows.length === 2 && rows.some((r) => r.includes(c1.account)) && rows.some((r) => r.includes(c2.account)), String(rows.length));
  await page.click(`.linked-row[data-counselor="${c2.account}"] .unlink`); await page.waitForSelector('.confirm-yes');
  check('unlinking warns that nothing is deleted', (await page.textContent('.confirm-text')).includes('지워지지 않아요'));
  await page.click('.confirm-yes'); await page.waitForSelector('.former');
  check('after unlinking, the counselor is listed under former links', (await page.$$('.linked-row')).length === 1);
  await shots('links-after');
  check('no login id is on screen', !/e2e\.(admin|designer|counsel1|counsel2|kid)/.test(await page.textContent('body')));
  await logout();
} catch (e) { check('scenario', false, e.message.slice(0, 220)); await page.screenshot({ path: 'e2e-artifacts/FAIL-adminDesigner.png' }).catch(() => {}); }
await browser.close(); server.kill();
try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
findings.list = findings.list.filter((f) => !(/401|403/.test(f.text) && (f.kind === 'console.error' || /\/(me|auth\/login)$/.test(f.text))));
for (const f of findings.list.slice(0, 8)) console.log(`FINDING ${f.kind}: ${f.text.slice(0, 160)}`);
console.log(`${results.filter(Boolean).length}/${results.length} passed; findings ${findings.list.length}`);
process.exit(results.every(Boolean) && findings.list.length === 0 ? 0 : 1);
