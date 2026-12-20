// Named scenario (Phase 3A, updated for the two-tab 결과 screen): a participant with two finished days opens 결과: 날짜별 (bar charts) and 추이 (line charts), at three screen sizes.
// Usage: node e2e/results.mjs      (dev server on :5173 is started when needed; uses the dev-only ?legacy-start entry, same as e2e/run.mjs)
// Output: e2e-artifacts/results-<size>-<view>.png and the facts below on the console. Exit code 1 when a check fails or a browser finding exists.
import { Findings, BASE, ensureServer, exists, launch, layoutCheck, newPage, shot } from './lib.mjs';

const SIZES = [['1280x800', { width: 1280, height: 800 }], ['768x1024', { width: 768, height: 1024 }], ['390x844', { width: 390, height: 844 }]];
const server = await ensureServer();
const findings = new Findings();
const { browser, context } = await launch();
const page = await newPage(context, findings, 'results');
const results = [];
const issues = [];
const check = (name, pass, note = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${note}`); };
const hscroll = () => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const tableScroll = () => page.evaluate(() => [...document.querySelectorAll('.table-wrap')].map((w) => ({ fits: w.scrollWidth <= w.clientWidth + 1, scrolls: getComputedStyle(w).overflowX })));
const small = (px) => page.evaluate((min) => [...document.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && (r.height < min || r.width < min); }).map((b) => `${b.className}|${b.textContent.trim().slice(0, 12)}`), px);

async function look(tag) {
  for (const [name, size] of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    await shot(page, `results-${name}-${tag}`);
    const l = await layoutCheck(page);
    const hs = await hscroll();
    const tiny = await small(40);
    const ts = await tableScroll();
    const problems = [...(hs ? ['page scrolls sideways'] : []), ...l.covered.map((c) => `covered: ${c}`), ...l.clipped.map((c) => `clipped: ${c}`), ...(tiny.length ? [`touch target < 40px: ${tiny.join(', ')}`] : []), ...ts.filter((t) => !t.fits && t.scrolls === 'visible').map(() => 'table wider than its box without scroll')];
    if (problems.length) issues.push({ size: name, view: tag, problems });
    console.log(`  ${tag} @${name}: hscroll=${hs} covered=${l.covered.length} clipped=${l.clipped.length} tiny=${tiny.length}`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

try {
  // A real day takes longer than the 5 minute limit of this scenario, so the participant is SEEDED: one completed day (3 activities, one of them
  // errored) written as raw records into the app's own IndexedDB; the app then draws the 결과 tab from them like from real records.
  await page.goto(BASE);
  await page.waitForSelector('#participant-code');
  const seeded = await page.evaluate(async () => {
    const d = new Date(); const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const at = (m) => new Date(d.getTime() - (60 - m) * 60000).toISOString();
    const u = (id, tags, rt) => ({ id, tags, measures: { rt_ms: rt }, attrs: { trialId: id.split(':')[0] } });
    const plan = [{ order: 1, activityId: 'cheongbaek_flags', name: '청기백기', status: 'completed', sessionId: 'E2ES1' }, { order: 2, activityId: 'voice_reaction', name: '목소리 반응하기', status: 'completed', sessionId: 'E2ES2' }, { order: 3, activityId: 'dictation', name: '받아 말하기', status: 'failed', sessionId: null }];
    const sess = (n, activityId, units) => ({ id: `E2ESESS${n}`, userId: 'E2E02', activityId, sessionId: `E2ES${n}`, kind: 'session', mode: 'regular', recordedAt: at(10 * n), partial: false, completedTrials: units.length, data: { status: 'completed', flow: { dailySessionId: 'E2EDAY', order: n }, units, raw: [], presented: [], settings: {}, eventLog: 'v1' } });
    const recs = [{ id: 'E2EDAY', userId: 'E2E02', activityId: 'daily_flow', sessionId: 'E2EDAY', kind: 'flow', mode: 'regular', recordedAt: at(50), data: { status: 'completed', startedAt: at(0), endedAt: at(50), mode: 'regular', day, plan, preference: null, dailyEvaluation: null, resultsViewedAt: null } },
      sess(1, 'cheongbaek_flags', [...Array(8)].map((_, i) => u(`a${i}:1`, [i % 4 === 3 ? 'OMI' : 'COR'], 600 + i * 40))),
      sess(2, 'voice_reaction', [...Array(8)].map((_, i) => u(`v${i}:1`, [i % 3 === 2 ? 'LAT' : 'HIT'], 500 + i * 30)))];
    const shift = (iso) => new Date(Date.parse(iso) - 86400000).toISOString();
    const yesterday = new Date(d.getTime() - 86400000); const yDay = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
    const second = JSON.parse(JSON.stringify(recs).replaceAll('E2EDAY', 'E2EDAYB').replaceAll('E2ES', 'E2ET'));
    for (const r of second) { r.recordedAt = shift(r.recordedAt); if (r.data.startedAt) { r.data.startedAt = shift(r.data.startedAt); r.data.endedAt = shift(r.data.endedAt); r.data.day = yDay; } }
    recs.push(...second);
    const { createIndexedDbStorage } = await import('/src/storage/index.js'); // the app's own storage (creates the database and its store)
    const storage = createIndexedDbStorage();
    for (const r of recs) await storage.saveRecord(r);
    return recs.length;
  });
  await page.goto(BASE);
  await page.fill('#participant-code', 'E2E02');
  await page.click('.start');
  await page.waitForSelector('.tab-home'); await page.click('.tab-home'); await page.waitForSelector('.today-summary');
  check('two seeded completed days are in storage', seeded === 6);
  const exportShown = await exists(page, '.small-row .export');
  console.log(`  home: raw export button present = ${exportShown} (dev-entry/legacy start counts as non-participant)`);
  await page.click('.tab-results'); await page.waitForSelector('.results-screen');
  check('결과 tab lists the two completed days', (await page.locator('.results-day').count()) === 2);
  check('the 날짜별 tab shows bar charts with a visually hidden table and no 표/그래프 switch', (await exists(page, '.results-activity svg')) && (await exists(page, '.results-activity .vh table')) && !(await exists(page, '.view-switch')));
  check('only activity scores are shown by default (elements / speed hidden); the 추이 tab exists because trend is on by default', !(await exists(page, '.results-elements')) && !(await exists(page, '.results-speed')) && (await exists(page, '.rtab-trend')));
  await look('day-default');
  await page.click('.rtab-trend'); await page.waitForSelector('.trend-activityScores svg');
  check('추이 tab draws a line chart with checkboxes', (await page.locator('.trend-activityScores .line-toggle').count()) >= 2);
  await look('trend-default');
  await page.click('.trend-activityScores .line-toggle >> nth=0'); await look('trend-one-line-off');

  // turn every kind on in the designer settings, then look again
  await page.goto(BASE);
  await page.click('.designer-toggle'); await page.waitForSelector('.banner-designer');
  await page.click('.nav-visibility'); await page.waitForSelector('.visibility-page');
  for (const k of ['elementScores', 'processingSpeedMs', 'trend']) { if (!(await page.isChecked(`.vis-${k}`))) await page.check(`.vis-${k}`); }
  await page.fill('.save-note', 'e2e results'); await page.click('.save');
  await page.waitForFunction(() => /저장했어요/.test(document.querySelector('.save-status')?.textContent ?? ''));
  await page.click('.nav-history'); await page.waitForSelector('.versions'); await page.click('.versions tbody tr:first-child .activate'); await page.click('.activate-yes'); await page.waitForSelector('.versions tbody tr:first-child .active-marker');
  await page.goto(BASE);
  await page.fill('#participant-code', 'E2E02'); await page.click('.start');
  await page.waitForSelector('.tab-home'); await page.click('.tab-home'); await page.waitForSelector('.today-summary'); await page.click('.tab-results'); await page.waitForSelector('.results-screen');
  check('with all kinds on, the day shows activity, element and speed sections', (await exists(page, '.results-activity')) && (await exists(page, '.results-elements')) && (await exists(page, '.results-speed')));
  await look('day-all');
  await page.click('.rtab-trend'); await page.waitForSelector('.trend-activityScores svg');
  check('with all kinds on, the 추이 tab has activity, element and speed charts', (await exists(page, '.trend-elementScores svg')) && (await exists(page, '.trend-processingSpeed svg')));
  await look('trend-all');
} catch (e) { check('scenario', false, e.message.slice(0, 200)); await shot(page, 'FAIL-results').catch(() => {}); }
await browser.close(); server.stop();
console.log('LAYOUT ISSUES', JSON.stringify(issues, null, 1));
for (const f of findings.list.slice(0, 8)) console.log(`FINDING ${f.kind}: ${f.text.slice(0, 160)}`);
console.log(`${results.filter(Boolean).length}/${results.length} passed; findings ${findings.list.length}; layout issue groups ${issues.length}`);
process.exit(results.every(Boolean) && findings.list.length === 0 ? 0 : 1);
