import { randomBytes } from 'node:crypto';
// NOTE (accounts restructure): the flow below still uses the OLD screens (admin creates designer / counselor / participant, role chooser). It must be rewritten for the new flow (admin creates an expert; the expert issues a client in 「계정 발급」; expert tabs) before it runs again. Only the code regex was updated.
// Design / responsive AUDIT tooling (no app code is touched): captures every distinct screen at 5 sizes from the PRODUCTION build served by the real
// server on a temporary, seeded database. Output: e2e-artifacts/screens/<screen>__<w>x<h>.png (git-ignored) + metrics.json (automatic layout facts).
// Usage (after `npm run build` and `npm run server:build`):  node e2e/screens.mjs     (budget ~9 minutes; whatever is not reached is listed as SKIPPED)
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Findings, autopilot, exists, launch, newPage } from './lib.mjs';

const PORT = 3994; const BASE = `http://localhost:${PORT}/`;
const OUT = 'e2e-artifacts/screens'; mkdirSync(OUT, { recursive: true });
const SIZES = [[1280, 800], [1024, 600], [768, 1024], [1024, 768], [390, 844]];
const DEADLINE = Date.now() + 9.3 * 60 * 1000;
const dir = mkdtempSync(join(tmpdir(), 'audhat-screens-'));
const dbPath = join(dir, 'screens.sqlite');
const PW = process.env.E2E_PASSWORD || `e2e-${randomBytes(9).toString('hex')}`;
const metrics = []; const skipped = []; const captured = [];

const created = spawnSync(process.execPath, ['dist-server/createAdmin.js'], { env: { ...process.env, AUDHAT_DB_PATH: dbPath, AUDHAT_ADMIN_LOGIN_ID: 'scr.admin', AUDHAT_ADMIN_PASSWORD: PW }, encoding: 'utf8' });
if (created.status !== 0) { console.error(created.stderr || created.stdout); process.exit(1); }
const server = spawn(process.execPath, ['dist-server/index.js'], { env: { ...process.env, AUDHAT_DB_PATH: dbPath, AUDHAT_STATIC_DIR: 'dist', PORT: String(PORT), HOST: '127.0.0.1', NODE_ENV: 'e2e', AUDHAT_DEV: '1' }, stdio: 'ignore' });
for (let i = 0; i < 50; i += 1) { try { if ((await fetch(BASE)).ok) break; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 200)); }

const findings = new Findings();
const { browser, context } = await launch({ stubSpeech: true });
const page = await newPage(context, findings, 'screens');
page.on('dialog', (d) => d.accept().catch(() => {}));
const left = () => DEADLINE - Date.now();
// stages: login, admin, designer, results, counselor, activities (ACTS=<id,id> limits the activities)
// ONLY=results,activities  -> screenshots are taken only in those stages (the other stages still run to set the data up)
const ONLY = (process.env.ONLY ?? '').split(',').filter(Boolean); let quiet = ONLY.length > 0;
const stage = (name) => { quiet = ONLY.length > 0 && !ONLY.includes(name); };

/** Automatic layout facts of what is on screen now (read-only). */
const measure = () => page.evaluate(() => {
  const vw = window.innerWidth;
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden]'); };
  const label = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}|${(el.textContent || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 14)}`;
  const tiny = []; const wide = [];
  for (const el of document.querySelectorAll('button, a[href], select, textarea, input:not([type=hidden]), [role=button]')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    if (Math.min(r.width, r.height) < 44 && !(el.type === 'checkbox' || el.type === 'radio')) tiny.push(`${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (r.right > vw + 1) wide.push(`${label(el)} right=${Math.round(r.right)}`);
  }
  const texts = new Map();
  for (const el of document.querySelectorAll('h1, h2, h3, h4, caption')) if (vis(el)) { const t = el.textContent.trim(); texts.set(t, (texts.get(t) ?? 0) + 1); }
  const dupHeadings = [...texts].filter(([, n]) => n > 1).map(([t]) => t);
  const small = [...document.querySelectorAll('p, td, th, li, span, label, button')].filter((el) => vis(el) && el.children.length === 0 && el.textContent.trim() && parseFloat(getComputedStyle(el).fontSize) < 13).length;
  const hdr = document.querySelector('.app-header'); const hr = hdr && vis(hdr) ? hdr.getBoundingClientRect() : null;
  return { hscroll: document.documentElement.scrollWidth - vw, docHeight: document.documentElement.scrollHeight, tiny, wide, dupHeadings, smallTextNodes: small, header: hr ? { h: Math.round(hr.height), position: getComputedStyle(hdr).position } : null };
});

/** One screen at all sizes. `full` = whole scrollable page (default); false = the viewport only (activity frames). */
async function snap(name, { full = true, sizes = SIZES } = {}) {
  if (page.isClosed() || quiet) return;
  captured.push(name);
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(140);
    await page.screenshot({ path: join(OUT, `${name}__${w}x${h}.png`), fullPage: full }).catch(() => {});
    metrics.push({ screen: name, size: `${w}x${h}`, ...(await measure().catch(() => ({}))) });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}
const loginAs = async (id) => { await page.waitForSelector('#login-id'); await page.fill('#login-id', id); await page.fill('#login-password', PW); await page.click('.login-submit'); };
const logout = async () => { await page.click('.app-header .logout'); await page.waitForSelector('.login-form'); };
const activate = async (code, id, shotName = null) => {
  await page.click('.to-activate'); await page.waitForSelector('.activate-form');
  if (shotName) await snap(shotName);
  await page.fill('#act-code', code); await page.fill('#act-login-id', id); await page.fill('#act-password', PW); await page.fill('#act-password2', PW); await page.click('.activate-submit');
  await page.waitForSelector('.login-form');
};
const codes = async () => ({ code: await page.textContent('.once-code .code-value'), account: (await page.textContent('.once-code')).match(/(?:CG|[AEC])-\d{4}/)[0] });
const step = async (name, fn) => { try { await fn(); } catch (e) { skipped.push(`${name}: ${String(e.message).split('\n')[0].slice(0, 120)}`); await snap(`FAIL-${name}`).catch(() => {}); } };
const cellSel = (row, col) => `input.cell[data-row="${row}"][data-col="${col}"]`;
const typeCell = async (row, col, v) => { await page.fill(cellSel(row, col), v); await page.dispatchEvent(cellSel(row, col), 'change'); };
const saveVersion = async (note) => { await page.fill('.save-note', note); await page.click('.save'); await page.waitForFunction((n) => /저장했어요/.test(document.querySelector('.save-status')?.textContent ?? ''), note); };
const intoDesigner = async () => { if (await exists(page, '.area-designer')) await page.click('.area-designer'); await page.waitForSelector('.go-designer'); };

const record = (id, hoursAgo, tags, activityId = 'song_word') => ({ id, userId: 'x', activityId, sessionId: `s-${id}`, kind: 'session', recordedAt: new Date(Date.now() - hoursAgo * 3600000).toISOString(), mode: 'regular', completedTrials: tags.length, data: { status: 'completed', units: tags.map((t, i) => ({ id: `t${i}:1`, tags: [t], measures: t === 'HIT' || t === 'COR' ? { rt_ms: 400 + i * 50 } : {}, attrs: { trialId: `t${i}` } })), raw: [], presented: [], settings: {}, eventLog: 'v1' } });
let designer; let c1; let subject;
try {
  // ------------------------------------------------------------ login, activation, admin
  stage('login');
  await page.goto(BASE); await page.waitForSelector('.login-form'); await snap('01-login');
  await page.click('.login-submit'); await page.waitForTimeout(300); await snap('01-login-empty-error');
  stage('admin');
  await loginAs('scr.admin'); await page.waitForSelector('.go-accounts'); await snap('02-admin-home');
  await page.click('.go-accounts'); await page.waitForSelector('.create-designer');
  await page.click('.create-designer'); await page.waitForSelector('.once-code .code-value'); designer = await codes(); await snap('03-admin-accounts-onecode');
  await page.click('.create-counselor'); await page.waitForFunction((d) => document.querySelector('.once-code .code-value')?.textContent !== d, designer.code); c1 = await codes();
  await page.evaluate(async (code) => { await fetch(`/users/${code}/roles`, { method: 'POST', credentials: 'same-origin', headers: { 'X-Audhat-Csrf': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'counselor' }) }); }, designer.account);
  await page.reload(); await page.waitForSelector('.go-accounts'); await page.click('.go-accounts'); await page.waitForSelector('table.users, .user-list'); await snap('04-admin-accounts-list');
  await logout(); await activate(designer.code, 'scr.designer', '05-activate'); await activate(c1.code, 'scr.counselor');

  // ------------------------------------------------------------ designer (also counselor => the role chooser)
  stage('designer');
  await loginAs('scr.designer'); await page.waitForSelector('.area-designer'); await snap('06-role-chooser');
  await page.click('.area-designer'); await page.waitForSelector('.go-subjects'); await snap('07-staff-home');
  await page.click('.go-subjects'); await page.waitForSelector('.create-subject'); await page.click('.create-subject'); await page.waitForSelector('.once-code .code-value');
  subject = await codes(); await snap('08-designer-subjects');
  await page.click('.manage-links'); await page.waitForSelector('.link-add'); await snap('09-links-empty');
  await page.fill('#link-code-input', c1.account); await page.click('.link-counselor'); await page.waitForSelector('.confirm-yes'); await snap('10-links-confirm-link');
  await page.click('.confirm-yes'); await page.waitForSelector('.linked-row'); await snap('11-links-linked');
  await page.click('.unlink'); await page.waitForSelector('.confirm-yes'); await snap('12-links-confirm-unlink'); await page.click('.confirm-no');
  await page.click('.back'); await page.waitForSelector('.create-subject'); await page.click('.back'); await page.waitForSelector('.area-designer, .go-designer'); if (await exists(page, '.area-designer')) await page.click('.area-designer'); await page.waitForSelector('.go-designer');

  await page.click('.go-designer'); await page.waitForSelector('table.designer-table');
  for (const a of ['cheongbaek_flags', 'voice_reaction', 'dictation']) await typeCell(a, 'correct', '1');
  await snap('13-designer-score');
  await saveVersion('screens v1');
  const NAV = ['values', 'indicators', 'elements', 'links', 'thresholds', 'allocation', 'visibility', 'report', 'io', 'preview'];
  for (const id of NAV) await step(`designer-${id}`, async () => { await page.click(`.nav-${id}`); await page.waitForTimeout(500); await snap(`14-designer-${id}`); });
  await step('designer-report-error', async () => { await page.click('.nav-report'); await page.waitForSelector('.report-min-items'); await page.fill('.report-min-items', '0'); await page.dispatchEvent('.report-min-items', 'change'); await page.waitForTimeout(300); await snap('14b-designer-report-min-error');
    await page.fill('.report-min-items', ''); await page.dispatchEvent('.report-min-items', 'change'); await page.waitForTimeout(300); });
  await step('designer-visibility-save', async () => { await page.click('.nav-visibility'); await page.waitForSelector('.visibility-page'); for (const k of ['elementScores', 'processingSpeedMs', 'trend']) await page.check(`.vis-${k}`); await saveVersion('screens v2 visibility'); });
  await page.click('.nav-history'); await page.waitForSelector('table.versions'); await snap('15-version-history');
  await page.selectOption('.cmp-a', '1'); await page.selectOption('.cmp-b', '2'); await page.click('.compare-btn'); await page.waitForSelector('.cmp-out .diff-table'); await snap('16-version-compare');
  await page.click('tr[data-version="2"] .activate'); await page.waitForSelector('.activate-confirm'); await snap('17-activate-confirm');
  await page.click('.activate-yes'); await page.waitForSelector('tr[data-version="2"] .active-marker'); await snap('18-version-history-active');
  await page.click('.designer-home'); await page.waitForSelector('.area-designer, .go-designer');
  await logout();

  // ------------------------------------------------------------ participant (empty home, seeded completed day, results)
  await activate(subject.code, 'scr.kid'); await loginAs('scr.kid'); await page.waitForSelector('input[name="preferred"]'); await snap('20-participant-today');
  const day = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  const at = (m) => new Date(Date.now() - (60 - m) * 60000).toISOString();
  const plan = [['cheongbaek_flags', '청기백기', 'completed', 'SCRS1'], ['voice_reaction', '목소리 반응하기', 'completed', 'SCRS2'], ['dictation', '받아 말하기', 'completed', 'SCRS3']].map(([activityId, name, status, sessionId], i) => ({ order: i + 1, activityId, name, status, sessionId }));
  const flowRec = { id: 'SCRDAY', userId: 'x', activityId: 'daily_flow', sessionId: 'SCRDAY', kind: 'flow', mode: 'regular', recordedAt: at(50), data: { status: 'completed', startedAt: at(0), endedAt: at(50), mode: 'regular', day, plan, preference: null, dailyEvaluation: null, resultsViewedAt: null } };
  const sess = (n, act, tags) => { const r = record(`SCRSESS${n}`, (60 - 10 * n) / 60, tags, act); r.sessionId = `SCRS${n}`; r.data.flow = { dailySessionId: 'SCRDAY', order: n }; return r; };
  // the dev seed's SYNTHETIC raw day (built from tools/seedDev/rawDay.js by the dev seed build) so the four activity views have data
  spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.seed.config.js', '--logLevel', 'error'], { encoding: 'utf8' });
  const { syntheticRawDay } = await import('../dist-seed/rawDay.js');
  const rawDay = syntheticRawDay(new Date(Date.now() - 3 * 3600000), (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  const seeds = [...rawDay, flowRec, sess(1, 'cheongbaek_flags', ['COR', 'COR', 'OMI', 'COR', 'COR', 'LAT', 'COR', 'COR']), sess(2, 'voice_reaction', ['HIT', 'HIT', 'LAT', 'HIT', 'OMI', 'HIT']), sess(3, 'dictation', ['COR', 'COR', 'COR', 'OMI']),
    record('SCR-OLD1', 30, ['HIT', 'HIT', 'OMI', 'HIT'], 'song_word'), record('SCR-OLD2', 26, ['HIT', 'OMI', 'OMI', 'HIT', 'HIT'], 'song_word'), record('SCR-OLD3', 3, ['HIT', 'HIT', 'HIT', 'OMI'], 'song_word')];
  const posted = await page.evaluate(async (recs) => { const out = []; for (const r of recs) out.push((await fetch('/records', { method: 'POST', credentials: 'same-origin', headers: { 'X-Audhat-Csrf': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ record: r }) })).status); return out; }, seeds);
  if (!posted.every((s) => s === 201)) skipped.push(`seed upload statuses: ${posted.join(',')}`);
  stage('results');
  await page.reload(); await page.waitForSelector('.tab-home, input[name="preferred"]');
  await step('participant-home-after-day', async () => { if (await exists(page, '.tab-home')) await page.click('.tab-home'); await page.waitForSelector('.today-summary'); await snap('21-participant-home-day-done'); });
  await step('results', async () => {
    await page.click('.tab-results'); await page.waitForSelector('.results-screen'); await snap('22-results-list');
    await page.click('.results-day'); await page.waitForSelector('.results-screen h2'); await page.waitForTimeout(400); await snap('23-results-day-default');
    if (await exists(page, '.rtab-trend')) { await page.click('.rtab-trend'); await page.waitForTimeout(300); await snap('24-results-trend'); await snap('26-header-participant-viewport', { full: false }); await page.click('.rtab-day'); }
    await page.waitForTimeout(200); await snap('25-results-day-bars');
  });
  await logout();
  stage('counselor');

  // ------------------------------------------------------------ counselor
  await loginAs('scr.counselor'); await page.waitForSelector('.participant-open'); await snap('30-counselor-list');
  const FRAME_SIZES = [[1280, 800], [768, 1024], [390, 844]];
  const press = (sel) => page.evaluate((x) => document.querySelector(x)?.click(), sel); // by script: the sidebar is a select on narrow screens
  const wait = (ms = 250) => page.waitForTimeout(ms);
  await step('counselor-subject', async () => {
    await page.click('.participant-open'); await page.waitForSelector('.frame-root'); await snap('31-counselor-frame-records', { sizes: FRAME_SIZES });
    await page.click('.exclude >> nth=0'); await page.waitForSelector('.reason-input'); await snap('32-counselor-exclusion-form', { sizes: FRAME_SIZES }); await page.click('.exclude-cancel');
    // 활동별 결과: 전체, then one activity with every sidebar section
    await press('.right-results'); await wait(); await snap('33-frame-results-all', { sizes: FRAME_SIZES });
    await press('.pill-cheongbaek_flags'); await wait();
    for (const id of ['overview', 'raw', 'list', 'detail', 'blocks', 'errors', 'deep', 'quality', 'period', 'traits', 'memo', 'draft']) { await press(`.side-${id}`); await wait(); await snap(`34-frame-section-${id}`, { sizes: FRAME_SIZES }); }
    await press('.pill-song_word'); await press('.side-overview'); await wait(); await snap('35-frame-activity-no-record', { sizes: FRAME_SIZES });
    // 추이
    await press('.right-trend'); await wait(); await snap('36-frame-trend-activity', { sizes: FRAME_SIZES });
    await press('.sub-total'); await wait(); await snap('37-frame-trend-total-notready', { sizes: FRAME_SIZES });
    await press('.sub-element'); await wait(); await snap('38-frame-trend-element', { sizes: FRAME_SIZES });
    await press('.sub-activity'); await press('.view-all'); await wait(); await snap('39-frame-trend-all-days', { sizes: FRAME_SIZES });
    await press('.period-month'); await wait(); await snap('39b-frame-trend-month', { sizes: FRAME_SIZES });
    await press('.chart-table-toggle'); await wait(); await snap('39c-frame-trend-table', { sizes: FRAME_SIZES });
    // the four activity views (노래 시간축 / 목소리 입력 시점 지도 / 지시키 타임라인 / 받아 말하기 단어 칩) on the dev seed's synthetic raw day
    await press('.right-results'); await press('.session-item[data-id="SYN-RAWDAY"]'); await wait();
    for (const a of ['song_word', 'voice_reaction', 'instruction_key', 'dictation']) {
      await press(`.pill-${a}`); await press('.side-deep'); await wait(); await snap(`35v-frame-visual-${a}`, { sizes: FRAME_SIZES });
      await press('.side-detail'); await wait(); await snap(`35w-frame-detail-visual-${a}`, { sizes: FRAME_SIZES });
    }
    await press('.right-results'); await press('.pill-weights'); await wait(); await snap('35x-frame-weights', { full: true, sizes: FRAME_SIZES });
    await press('.open-report'); await page.waitForSelector('.report-corrections'); await snap('34-counselor-report');
  });
  await logout();

  // ------------------------------------------------------------ admin links
  await loginAs('scr.admin'); await page.waitForSelector('.go-links');
  await step('admin-links', async () => { await page.click('.go-links'); await page.waitForSelector('.manage-links'); await snap('40-admin-subjects'); await page.click('.manage-links'); await page.waitForSelector('.link-add'); await snap('41-admin-links'); });
  await logout();

  // ------------------------------------------------------------ activities (staff test mode): guide + one in-activity frame each, then one run to the end
  stage('activities');
  await loginAs('scr.designer'); await page.waitForSelector('.area-designer');
  const ACTS = (process.env.ACTS ?? 'instruction_key,cheongbaek_flags,shape_direction_switch,voice_reaction,song_word,recall_answer,listening_in_noise,dictation').split(','); // ACTS=instruction_key limits the run (screens only)
  const SHOW = { '.begin': 'start', '.guide-ok': 'guide', '.practice-ok': 'practice', '.practice-done-ok': 'practice-done', '.judgment-next': 'judgment', '.block-continue': 'block-end', '.face': 'participation', '.answer-input': 'answer', '.answer-interim': 'answer-voice', '.daily-text': 'daily-evaluation', '.results-open': 'results-open', '.result-card': 'day-end-card', '.check-done': 'check-notes' };
  let settingsShot = false;
  for (const id of ACTS) {
    if (left() < 50000) { skipped.push(`activity ${id}: out of time budget`); continue; }
    const full = id === 'song_word' && left() > 200000; // one complete run so that the day-end screens appear
    await step(`activity-${id}`, async () => {
      await page.goto(BASE); await page.waitForSelector('.area-designer, .go-test', { timeout: 20000 });
      if (await exists(page, '.area-designer')) await page.click('.area-designer');
      await page.waitForSelector('.go-test'); await page.click('.go-test'); await page.waitForSelector('.settings');
      if (!settingsShot) { settingsShot = true; await snap('50-test-mode-settings'); }
      const row = `li[data-activity="${id}"]`;
      await page.check(`${row} .sel`); await page.fill(`${row} .blocks`, '1'); await page.fill(`${row} .items`, '1'); await page.click('.run-plan');
      let framed = false;
      await autopilot(page, {
        timeoutMs: Math.min(full ? 150000 : 60000, left() - 20000), keyStyle: 'good', seen: new Set(['.settings']),
        onScreen: async (cls) => { if (SHOW[cls] && !(['.begin', '.practice-ok', '.practice-done-ok', '.judgment-next', '.block-continue', '.check-done'].includes(cls) && !full && cls !== '.begin')) await snap(`6x-${id}-${SHOW[cls]}`, { full: false }); },
        done: async () => {
          const intro = await page.evaluate(() => ['.guide-ok', '.begin', '.practice-ok', '.practice-done-ok', '.judgment-next', '.block-continue', '.face'].some((c) => document.querySelector(c)));
          const guideShown = await page.evaluate(() => { const g = document.querySelector('.key-guide'); return Boolean(g && !g.hidden); });
          if (!framed && !intro && (guideShown || (await exists(page, '.status')))) { framed = true; await page.waitForTimeout(500); await snap(`6x-${id}-in-activity`, { full: false }); if (!full) return true; }
          if (full && (await exists(page, '.result-card'))) { await page.waitForTimeout(400); return true; }
          return false;
        },
      });
    });
  }
} catch (e) { skipped.push(`FATAL: ${String(e.message).split('\n')[0].slice(0, 200)}`); await snap('FAIL-fatal').catch(() => {}); }
writeFileSync(join(OUT, 'metrics.json'), JSON.stringify({ captured, skipped, metrics }, null, 1));
await browser.close(); server.kill();
try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
// touch-target / overflow summary (D1): every interactive element under 44px high at the touch sizes, and any page-level horizontal scroll
{
  const touch = metrics.filter((m) => ['768x1024', '390x844', '1024x768', '1024x600'].includes(m.size));
  const tinyAll = touch.flatMap((m) => (m.tiny ?? []).map((t) => `${m.screen}@${m.size}: ${t}`));
  const heights = tinyAll.map((t) => Number(t.split(' ').pop().split('x')[1]));
  const over = metrics.filter((m) => (m.hscroll ?? 0) > 1).map((m) => `${m.screen}@${m.size} ${m.hscroll}px`);
  console.log(`TOUCH <44px elements at touch sizes: ${tinyAll.length}; smallest height ${heights.length ? Math.min(...heights) : '>=44'}`);
  for (const t of [...new Set(tinyAll)].slice(0, 25)) console.log(`  tiny ${t}`);
  console.log(`OVERFLOW (page-level horizontal scroll) screens: ${over.length}${over.length ? ` -> ${over.join(' | ')}` : ''}`);
}
console.log(`captured ${captured.length} screens x ${SIZES.length} sizes -> ${OUT}`);
console.log(`captured: ${captured.join(', ')}`);
console.log(`SKIPPED / FAILED (${skipped.length}): ${skipped.join(' | ') || 'none'}`);
for (const f of findings.list.slice(0, 6)) console.log(`FINDING ${f.kind}: ${f.text.slice(0, 120)}`);
