// Real-browser end-to-end run (Playwright, Chromium). Usage: node e2e/run.mjs [only-scenario-prefix]   (npm run e2e)
// Acts as the tester: plays every activity in check / test / demo / regular mode, controls, audio files, speech fallback and stub, storage,
// counselor screen, reload / back. Findings (console errors, page errors, failed requests, rejections) are collected per scenario.
// Output: e2e-artifacts/report.json, screenshots, and a table on the console. Exit code 1 when a scenario failed or a finding exists.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  ART, BASE, Findings, autopilot, dumpDb, ensureServer, enterMode, exists, launch, layoutCheck, newPage, pickInSettings, records, saveReport, shot, validateStored,
} from './lib.mjs';

const ACTIVITIES = ['instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'voice_reaction', 'song_word', 'recall_answer', 'listening_in_noise', 'dictation'];
const only = process.argv[2] ?? '';
const table = [];
const findings = new Findings();
const layoutIssues = [];
const record = (scenario, activity, pass, note = '') => { table.push({ scenario, activity, pass, note }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${scenario}  ${activity}  ${note}`); };
const wants = (name) => !only || name.startsWith(only);
const endOfFlow = (page) => async () => (await exists(page, '.start')) && !(await exists(page, '.settings'));

/** Screenshots + layout facts for every distinct screen type. */
const screenHook = (page, tag, viewportName) => async (cls) => {
  await shot(page, `${tag}-${viewportName}-${cls.replace(/[^a-z-]/g, '')}`);
  const l = await layoutCheck(page);
  if (l.covered.length || l.hscroll || l.barOverlaps.length || l.clipped.length) layoutIssues.push({ tag, viewport: viewportName, screen: cls, ...l });
};

async function openCheck(page, id) {
  await enterMode(page, '0002');
  await page.waitForSelector('input[name="check-activity"]');
  await page.check(`input[name="check-activity"][value="${id}"]`);
  await page.click('.run-check');
}

async function checkModeRun(context, id, viewportName) {
  const name = `check/${id}`;
  const page = await newPage(context, findings, name);
  const judgments = [];
  try {
    await openCheck(page, id);
    const seen = new Set();
    let lastJ = '';
    const hook = screenHook(page, `check-${id}`, viewportName);
    const ok = await autopilot(page, {
      seen, onScreen: hook, timeoutMs: 300000,
      done: async () => {
        if (await exists(page, '.judgment tbody tr')) {
          const t = await page.locator('.judgment-answer, .judgment').first().innerText();
          if (t !== lastJ) { lastJ = t; judgments.push(t.replace(/\s+/g, ' ').slice(0, 200)); }
        }
        return endOfFlow(page)();
      },
    });
    const recs = await records(page);
    const mine = recs.find((r) => r.kind === 'session' && r.activityId === id && r.mode === 'check');
    const bad = await validateStored(page);
    const note = `judgment panels ${judgments.length}; memo ${mine?.data?.checkNotes ? 'saved' : 'MISSING'}; units ${mine?.data?.units?.length ?? 0}; ${judgments[0] ?? ''}`.slice(0, 220);
    record('check', id, ok && judgments.length > 0 && mine?.data?.checkNotes === '자동 시험 메모' && bad.length === 0, bad.length ? `invalid: ${bad[0]}` : note);
    if (!(ok && mine)) await shot(page, `FAIL-check-${id}`);
  } catch (e) { record('check', id, false, e.message.slice(0, 160)); await shot(page, `FAIL-check-${id}`).catch(() => {}); }
  await page.close();
}

async function modeAll(context, code, label, viewportName) {
  const name = `${label}/all`;
  const page = await newPage(context, findings, name);
  try {
    await enterMode(page, code);
    await page.waitForSelector('.settings');
    for (const id of ACTIVITIES) { await page.check(`li[data-activity="${id}"] .sel`); await page.fill(`li[data-activity="${id}"] .blocks`, '1'); await page.fill(`li[data-activity="${id}"] .items`, '1'); }
    if (label === 'demo') record('demo', 'corner label', await exists(page, '.banner-corner'), '시연 모드 label');
    await page.click('.run-plan');
    const barSeen = { missing: 0, screens: 0 };
    const seen = new Set();
    const hook = screenHook(page, `${label}`, viewportName);
    const ok = await autopilot(page, {
      seen, onScreen: hook, timeoutMs: 900000,
      done: async () => {
        if (await exists(page, '.guide-ok, .status, .block-continue, .face')) {
          barSeen.screens += 1;
          const visible = await page.locator('.testbar:not([hidden])').count();
          if (!visible) barSeen.missing += 1;
        }
        return endOfFlow(page)();
      },
    });
    const recs = (await records(page)).filter((r) => r.kind === 'session' && r.mode === label);
    const ids = new Set(recs.map((r) => r.activityId));
    const bad = await validateStored(page);
    for (const id of ACTIVITIES) record(label, id, ok && ids.has(id) && !bad.length, ids.has(id) ? `status ${recs.find((r) => r.activityId === id).data.status}` : 'no record');
    record(label, 'bottom bar on every screen', barSeen.missing === 0 && barSeen.screens > 0, `${barSeen.screens} samples, bar missing ${barSeen.missing}`);
    record(label, 'storage valid', bad.length === 0, bad.slice(0, 2).join('; '));
  } catch (e) { record(label, 'all', false, e.message.slice(0, 160)); await shot(page, `FAIL-${label}`).catch(() => {}); }
  await page.close();
}

async function regularFlow(context, viewportName) {
  const name = 'regular/flow';
  const page = await newPage(context, findings, name);
  try {
    await page.goto(BASE);
    await page.fill('#participant-code', 'E2E01');
    await page.click('.start');
    await page.waitForSelector('input[name="preferred"]');
    const hidden = { settings: await exists(page, '.settings'), skip: await exists(page, '.testbar:not([hidden])') };
    await page.check('input[name="preferred"] >> nth=0');
    await page.click('.start-today');
    const seen = new Set();
    let sawRewardDisabled = false; let neverBar = true;
    const ok = await autopilot(page, {
      seen, onScreen: screenHook(page, 'regular', viewportName), timeoutMs: 900000,
      done: async () => {
        if (await exists(page, '.testbar:not([hidden])')) neverBar = false;
        if (await exists(page, '.block-continue[disabled]')) sawRewardDisabled = true;
        return (await exists(page, '.today-summary')) || endOfFlow(page)();
      },
    });
    // the home screen after the flow
    const recs = await records(page);
    const flow = recs.find((r) => r.kind === 'flow' && r.mode === 'regular');
    const sessions = recs.filter((r) => r.kind === 'session' && r.mode === 'regular');
    const bad = await validateStored(page);
    record('regular', 'flow x3 activities', ok && sessions.length >= 3 && flow?.data?.status === 'completed' && bad.length === 0,
      `sessions ${sessions.length}, flow ${flow?.data?.status}, continue-disabled-seen ${sawRewardDisabled}, controls hidden ${!hidden.settings && !hidden.skip && neverBar}`);
    record('regular', 'no settings/skip/record controls', !hidden.settings && !hidden.skip && neverBar, '');
    record('regular', 'reward button disabled until clip ends', sawRewardDisabled, '');
    record('regular', 'participation + daily evaluation saved', Boolean(flow?.data?.dailyEvaluation?.text) && sessions.every((s) => s.data.evaluation?.participation), '');
  } catch (e) { record('regular', 'flow', false, e.message.slice(0, 160)); await shot(page, 'FAIL-regular').catch(() => {}); }
  await page.close();
}

async function controls(context) {
  // 중단 (abort) returns within 2 s and saves a partial record; 건너뛰기 records skipped; 처음으로 asks first
  const page = await newPage(context, findings, 'controls');
  page.on('dialog', (d) => d.accept());
  try {
    await enterMode(page, '0000');
    await pickInSettings(page, 'voice_reaction', { blocks: 2, items: 2 });
    await page.waitForSelector('.begin'); await page.click('.begin');
    await page.waitForSelector('.guide-ok'); await page.click('.guide-ok');
    await page.waitForSelector('.start-problem, .status', { timeout: 20000 });
    await page.waitForTimeout(500);
    // skip
    await page.click('.testbar .skip');
    await page.waitForTimeout(1500);
    let recsNow = await page.evaluate(() => document.body.innerText.includes('건너뛰었어요'));
    // abort
    const t0 = Date.now();
    await page.click('.testbar .abort');
    await page.waitForFunction(() => !!document.querySelector('.start') || document.body.innerText.includes('중단했어요'), null, { timeout: 8000 }).catch(() => {});
    const dt = Date.now() - t0;
    await page.waitForTimeout(500);
    const recs = (await records(page)).filter((r) => r.kind === 'session');
    const rec = recs[0];
    const skipped = rec?.data?.raw?.some((r) => r.type === 'skipped');
    record('controls', '중단 returns < 2 s, partial record', dt < 2000 && rec?.partial === true && rec?.data?.status === 'aborted', `${dt} ms, status ${rec?.data?.status}, forced ${rec?.data?.abortForced}`);
    record('controls', '건너뛰기 records skipped', Boolean(skipped), `screen message ${recsNow}`);
  } catch (e) { record('controls', 'abort/skip', false, e.message.slice(0, 160)); await shot(page, 'FAIL-controls').catch(() => {}); }
  await page.close();

  // 처음으로 asks first
  const p2 = await newPage(context, findings, 'controls2');
  let asked = 0;
  p2.on('dialog', (d) => { asked += 1; d.dismiss(); });
  try {
    await enterMode(p2, '0000');
    await pickInSettings(p2, 'song_word');
    await p2.waitForSelector('.begin'); await p2.click('.begin'); await p2.waitForSelector('.guide-ok');
    await p2.click('.go-start');
    await p2.waitForTimeout(600);
    record('controls', '처음으로 asks for confirmation', asked === 1 && (await exists(p2, '.guide-ok')), `dialogs ${asked}`);
  } catch (e) { record('controls', '처음으로', false, e.message.slice(0, 160)); }
  await p2.close();

  // focus loss: regular restarts the problem; test modes only record a focusLoss event
  for (const mode of ['regular', 'test']) {
    const p = await newPage(context, findings, `focus-${mode}`);
    try {
      if (mode === 'test') { await enterMode(p, '0000'); await pickInSettings(p, 'cheongbaek_flags', { blocks: 1, items: 3 }); } else {
        await p.goto(BASE); await p.fill('#participant-code', 'E2E02'); await p.click('.start'); await p.waitForSelector('input[name="preferred"]');
        await p.check('input[name="preferred"] >> nth=2'); await p.click('.start-today');
      }
      await p.waitForSelector('.begin'); await p.click('.begin'); await p.waitForSelector('.guide-ok'); await p.click('.guide-ok');
      await p.waitForSelector('.status', { timeout: 15000 });
      await p.waitForTimeout(800);
      for (let i = 0; i < 3; i += 1) { await p.evaluate(() => window.dispatchEvent(new Event('blur'))); await p.waitForTimeout(500); if (await exists(p, '.resume')) break; }
      const resume = await exists(p, '.resume');
      if (resume) await p.click('.resume');
      await p.click(mode === 'test' ? '.testbar .abort' : '.go-start').catch(() => {});
      await p.waitForTimeout(800);
      const recs = (await records(p)).filter((r) => r.kind === 'session');
      const raw = recs[0]?.data?.raw ?? [];
      const hasFocus = raw.some((r) => r.type === 'focusLoss'); const hasInter = raw.some((r) => r.type === 'interruption');
      record('controls', `focus loss (${mode})`, mode === 'regular' ? resume : (!resume && hasFocus), `restart prompt ${resume}, focusLoss event ${hasFocus}, interruption ${hasInter}`);
    } catch (e) { record('controls', `focus loss (${mode})`, false, e.message.slice(0, 160)); }
    await p.close();
  }
}

async function inputDot(context) {
  const page = await newPage(context, findings, 'inputdot');
  try {
    await enterMode(page, '0000');
    await pickInSettings(page, 'cheongbaek_flags', { blocks: 1, items: 3 });
    await page.waitForSelector('.begin'); await page.click('.begin'); await page.waitForSelector('.guide-ok');
    await page.keyboard.press('Digit5'); await page.waitForTimeout(60);
    const onGuide = await page.evaluate(() => { const d = document.querySelector('.input-dot'); return !!d && !d.hidden; });
    await page.click('.guide-ok');
    await page.waitForSelector('.status', { timeout: 15000 });
    await page.waitForTimeout(300);
    await page.keyboard.press('Digit5'); await page.waitForTimeout(60);
    const dot = await page.evaluate(() => { const d = document.querySelector('.input-dot'); if (!d || d.hidden) return null; const cs = getComputedStyle(d); const r = d.getBoundingClientRect(); return { bg: cs.backgroundColor, w: Math.round(r.width), h: Math.round(r.height), op: cs.opacity }; });
    await page.waitForTimeout(500);
    const gone = await page.evaluate(() => { const d = document.querySelector('.input-dot'); return !d || d.hidden; });
    record('input dot', 'gray dot on key during activity', Boolean(dot) && dot.bg === 'rgb(184, 184, 184)' && dot.w === 28 && gone && !onGuide, JSON.stringify({ dot, gone, onGuide }));
  } catch (e) { record('input dot', 'dot', false, e.message.slice(0, 160)); }
  await page.close();
}

async function audioFiles() {
  const root = 'public/audio';
  const walk = (d, o = []) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p, o) : o.push(p.replaceAll('\\', '/')); } return o; };
  const files = walk(root).filter((f) => /\.(mp3|wav|ogg|m4a)$/i.test(f));
  const manifests = walk(root).filter((f) => f.endsWith('manifest.web.json'));
  const listed = new Set(); const problems = [];
  for (const m of manifests) {
    const doc = JSON.parse(readFileSync(m, 'utf-8'));
    for (const c of doc.clips) {
      listed.add(`${root}/${c.path}`);
      const res = await fetch(`${BASE}audio/${c.path}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!res.ok) problems.push(`HTTP ${res.status} ${c.path}`);
      else if (buf.length === 0) problems.push(`0 byte ${c.path}`);
      else if (buf.length !== c.bytes) problems.push(`size ${buf.length} != manifest ${c.bytes} ${c.path}`);
    }
  }
  const unlisted = files.filter((f) => !listed.has(f));
  record('audio', 'every manifest entry reachable, non-empty', problems.length === 0, `${listed.size} entries; ${problems.slice(0, 3).join('; ')}`);
  record('audio', 'every audio file is in a manifest', unlisted.length === 0, `${files.length} files; unlisted ${unlisted.slice(0, 3).join(', ')}`);
}

async function playbackEvents(context) {
  const page = await newPage(context, findings, 'playback');
  try {
    await enterMode(page, '0000');
    await pickInSettings(page, 'song_word');
    await page.waitForSelector('.begin'); await page.click('.begin');
    await page.waitForSelector('.guide-ok');
    await page.waitForTimeout(2500);
    const guide = await page.evaluate(() => ({ started: window.__e2e.audioStarts.length, ended: window.__e2e.audioEnds }));
    await page.click('.guide-ok');
    await page.waitForFunction(() => window.__e2e.audioStarts.length >= 2, null, { timeout: 30000 });
    const t = await page.evaluate(() => window.__e2e.audioStarts.map((s) => s.dur));
    await autopilot(page, { done: endOfFlow(page), timeoutMs: 200000 });
    const end = await page.evaluate(() => ({ started: window.__e2e.audioStarts.length, ended: window.__e2e.audioEnds }));
    record('audio', 'clips start and end (guide spoken on the guide screen, song played)', guide.started >= 1 && end.ended >= 3 && end.started >= end.ended, `guide started ${guide.started}/ended ${guide.ended}; end started ${end.started}/ended ${end.ended}; durations ${t.slice(0, 3).map((d) => d && d.toFixed(1))}`);
  } catch (e) { record('audio', 'playback events', false, e.message.slice(0, 160)); }
  await page.close();
}

async function speech(context, stubContext) {
  const page = await newPage(context, findings, 'speech-check');
  try {
    await page.goto(BASE);
    await page.click('.speech-check');
    await page.waitForSelector('.sc-message');
    await page.waitForTimeout(400);
    const msg = await page.locator('.sc-message').innerText();
    const installShown = await page.locator('.sc-install').isVisible();
    const talkHidden = await page.locator('.sc-talk').isHidden();
    record('speech', '음성 인식 점검 in real Chromium (available() answer shown, no throw)', msg.length > 0 && (talkHidden || /쓸 수 있어요/.test(msg)), `${msg} | install button ${installShown}`);
    await shot(page, 'speech-check-fallback');
  } catch (e) { record('speech', '음성 인식 점검', false, e.message.slice(0, 160)); }
  await page.close();

  // no Web Speech API at all: the check screen says the keyboard is used and nothing throws
  const pn = await newPage(context, findings, 'speech-none');
  try {
    await pn.addInitScript(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; });
    await pn.goto(BASE);
    await pn.click('.speech-check');
    await pn.waitForSelector('.sc-message');
    await pn.waitForTimeout(400);
    const msg = await pn.locator('.sc-message').innerText();
    record('speech', '음성 인식 점검 without any recognizer: keyboard fallback message', /키보드/.test(msg) && (await pn.locator('.sc-talk').isHidden()) && (await pn.locator('.sc-install').isHidden()), msg);
    await shot(pn, 'speech-check-none');
  } catch (e) { record('speech', '음성 인식 점검 (no API)', false, e.message.slice(0, 160)); }
  await pn.close();

  const p2 = await newPage(stubContext, findings, 'speech-stub');
  try {
    await p2.addInitScript(() => { window.__speechText = '노란 나비가 날아간다'; });
    await enterMode(p2, '0000');
    await pickInSettings(p2, 'dictation');
    const ok = await autopilot(p2, { done: endOfFlow(p2), timeoutMs: 120000 });
    const rec = (await records(p2)).find((r) => r.kind === 'session' && r.activityId === 'dictation');
    const ans = rec?.data?.raw?.find((r) => r.type === 'answer');
    const info = await p2.evaluate(() => ({ gum: window.__e2e.gum, rec: window.__e2e.recorder, pl: window.__e2e.recognitions.map((r) => r.processLocallyAtStart), avail: window.__e2e.availableArgs }));
    record('speech', 'stub recognizer: speech path, transcript + timings stored', ok && rec?.data?.inputMode === 'speech' && ans?.text?.length > 0 && ans.timing?.firstInterimMs != null && ans.timing?.finalMs != null,
      `inputMode ${rec?.data?.inputMode}; text "${ans?.text}"; timing ${JSON.stringify(ans?.timing)?.slice(0, 120)}`);
    record('speech', 'processLocally = true, on-device availability asked, no getUserMedia/MediaRecorder', info.pl.length > 0 && info.pl.every((v) => v === true) && info.gum === 0 && info.rec === 0 && info.avail?.processLocally === true && info.avail?.langs?.[0] === 'ko-KR', JSON.stringify(info));
  } catch (e) { record('speech', 'stub recognizer', false, e.message.slice(0, 160)); await shot(p2, 'FAIL-speech-stub').catch(() => {}); }
  await p2.close();
}

async function errorInjection(context) {
  // a clip that cannot be loaded makes the first activity fail: it is skipped, the result card says (오류 발생), the flow goes on
  const page = await newPage(context, findings, 'error-injection');
  await page.route('**/audio/voice_reaction/**', (route) => route.fulfill({ status: 500, body: 'boom' }));
  try {
    await page.goto(BASE); await page.fill('#participant-code', 'E2E03'); await page.click('.start'); await page.waitForSelector('input[name="preferred"]');
    await page.check('input[name="preferred"] >> nth=1'); await page.click('.start-today');
    let sawError = false; let cardText = '';
    const ok = await autopilot(page, {
      timeoutMs: 400000,
      done: async () => {
        if (await exists(page, '.error-next')) sawError = true;
        if (await exists(page, '.result-card')) cardText = (await page.locator('.result-card').allInnerTexts()).join(' | ');
        return (await exists(page, '.today-summary')) || endOfFlow(page)();
      },
    });
    const recs = await records(page);
    const flow = recs.find((r) => r.kind === 'flow');
    const bad = await validateStored(page);
    record('errors', 'failing activity: skip, (오류 발생) on card, flow continues', ok && /오류 발생/.test(cardText) && flow?.data?.plan?.some((p) => p.status === 'failed') && flow?.data?.plan?.some((p) => p.status === 'completed') && bad.length === 0,
      `error screen ${sawError}; plan ${flow?.data?.plan?.map((p) => p.status)}; card ${cardText.slice(0, 80)}`);
  } catch (e) { record('errors', 'injected failure', false, e.message.slice(0, 160)); await shot(page, 'FAIL-error').catch(() => {}); }
  await page.close();
}

async function counselor(context) {
  const page = await newPage(context, findings, 'counselor');
  try {
    // make some records first (a short test-mode run), then open the counselor screen in the same browser profile
    await enterMode(page, '0000');
    await pickInSettings(page, 'song_word');
    await autopilot(page, { done: endOfFlow(page), timeoutMs: 200000 });
    const before = (await records(page)).length;
    const writes = [];
    await page.exposeFunction('__noteWrite', (m) => writes.push(m));
    await page.evaluate(() => {
      const wrap = (proto, name) => { const o = proto[name]; proto[name] = function wrapped(...a) { window.__noteWrite(name); return o.apply(this, a); }; };
      wrap(IDBObjectStore.prototype, 'put'); wrap(IDBObjectStore.prototype, 'add'); wrap(IDBObjectStore.prototype, 'delete'); wrap(IDBObjectStore.prototype, 'clear');
    });
    await page.click('.counselor-toggle');
    await page.waitForSelector('.toggle-modes');
    await page.check('.toggle-modes');
    await page.waitForSelector('.participants');
    await shot(page, 'counselor-list');
    await page.click('.participant-open >> nth=0');
    await page.waitForSelector('.session-row, .empty');
    await page.click('.period-week').catch(() => {});
    await shot(page, 'counselor-overview');
    if (await exists(page, '.open-record')) { await page.click('.open-record >> nth=0'); await page.waitForSelector('.facts'); await shot(page, 'counselor-detail'); }
    const after = (await records(page)).length;
    const l = await layoutCheck(page);
    record('counselor', 'opens, lists records, read-only (no IndexedDB writes)', before > 0 && after === before && writes.length === 0, `records ${before}->${after}, writes ${writes.length}, covered ${l.covered.length}`);
  } catch (e) { record('counselor', 'screens', false, e.message.slice(0, 160)); await shot(page, 'FAIL-counselor').catch(() => {}); }
  await page.close();
}

async function reloadBack(context) {
  const page = await newPage(context, findings, 'reload-back');
  page.on('dialog', (d) => d.accept());
  try {
    await enterMode(page, '0000');
    await pickInSettings(page, 'instruction_key', { blocks: 1, items: 2 });
    await page.waitForSelector('.begin'); await page.click('.begin'); await page.waitForSelector('.guide-ok'); await page.click('.guide-ok');
    await page.waitForTimeout(1500);
    await page.reload();
    await page.waitForSelector('.start, .mode-toggle', { timeout: 10000 });
    const afterReload = await page.evaluate(() => document.body.innerText.slice(0, 40).replace(/\n/g, ' '));
    const recs = await records(page);
    const flow = recs.find((r) => r.kind === 'flow');
    record('reload/back', 'reload mid-activity does not crash', true, `start screen again ("${afterReload}"); records kept ${recs.length}; flow status ${flow?.data?.status ?? 'none'}`);
    // back button during an activity: asks, does not leave the app
    await enterMode(page, '0000');
    await pickInSettings(page, 'song_word');
    await page.waitForSelector('.begin'); await page.click('.begin'); await page.waitForSelector('.guide-ok');
    const url0 = page.url();
    await page.goBack().catch(() => {});
    await page.waitForTimeout(1000);
    record('reload/back', 'browser Back during an activity stays in the app', page.url().startsWith(BASE) && (await exists(page, '.start, .guide-ok, .begin')), `url ${url0} -> ${page.url()}`);
  } catch (e) { record('reload/back', 'reload / back', false, e.message.slice(0, 160)); }
  await page.close();
}


async function designerScenario(context) {
  // 설계자 모드: open the designer screens, set weights, save with a note, reload, confirm they persisted, run one check-mode session, confirm the score appears
  const page = await newPage(context, findings, 'designer');
  let step = 'start';
  try {
    await page.goto(BASE);
    await page.click('.designer-toggle');
    await page.waitForSelector('.banner-designer');
    const bannerOk = (await page.locator('.banner-designer').innerText()) === '설계자 모드';
    const cell = (row, col) => `input.cell[data-row="${row}"][data-col="${col}"]`;
    for (const [col, v] of [['correct', '1'], ['OMI', '0.2'], ['WRG', '0.1'], ['COM', '0'], ['LAT', '0.3']]) { await page.fill(cell('voice_reaction', col), v); await page.locator(cell('voice_reaction', col)).dispatchEvent('change'); }
    const unsaved = await page.locator('.unsaved').innerText();
    await page.fill('.save-note', 'e2e 시험 가중치');
    await page.click('.save');
    await page.waitForFunction(() => /저장했어요/.test(document.querySelector('.save-status')?.textContent ?? ''));
    await shot(page, 'designer-saved');
    await page.reload();
    await page.waitForSelector('.designer-toggle');
    await page.click('.designer-toggle');
    await page.waitForSelector(cell('voice_reaction', 'correct'));
    const persisted = [await page.inputValue(cell('voice_reaction', 'correct')), await page.inputValue(cell('voice_reaction', 'OMI')), await page.inputValue(cell('voice_reaction', 'LAT'))];
    const top = await page.locator('.designer-top').innerText();
    record('designer', 'open, set weight, save, reload: persisted', bannerOk && /저장하지 않은/.test(unsaved) && persisted.join() === '1,0.2,0.3' && /버전 2/.test(top), `values ${persisted}; ${top.replace(/\s+/g, ' ')}`);
    // one check-mode session of song_word; the result card must show the score computed with the designer weights
    await page.goto(BASE);
    await page.click('.mode-toggle'); await page.fill('#mode-code', '0002'); await page.click('.mode-confirm');
    await page.waitForSelector('input[name="check-activity"]');
    await page.check('input[name="check-activity"][value="voice_reaction"]');
    await page.click('.run-check');
    // play until the first problem has been judged, then stop (中단): the partial record holds that problem's units
    await autopilot(page, { timeoutMs: 100000, done: async () => exists(page, '.judgment-next') });
    step = 'abort'; await page.click('.testbar .abort', { timeout: 10000 });
    step = 'after-abort'; await page.waitForFunction(() => document.body.innerText.includes('중단했어요'), null, { timeout: 15000 });
    await page.click('.go-start'); await page.waitForSelector('.start', { timeout: 10000 });
    // the counselor screen shows the activity score of that session, derived on view from the designer weights
    step = 'counselor'; await page.click('.counselor-toggle', { timeout: 10000 });
    await page.waitForSelector('.toggle-modes'); await page.check('.toggle-modes');
    await page.waitForSelector('.participant-open');
    await page.click('.participant-open[data-user="CHECK"]', { timeout: 10000 });
    await page.waitForSelector('.session-row');
    const row = await page.locator('.session-row').first().innerText();
    const data = await page.evaluate(async () => {
      const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const all = (db, store) => new Promise((res, rej) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const recs = (await all(await open('audhat'), 'records')).filter((r) => r.kind === 'session' && r.activityId === 'voice_reaction' && r.mode === 'check');
      const settings = (await all(await open('audhat-designer'), 'versions')).at(-1);
      if (!recs.length) return { status: 'no-record' };
      const { scoreActivityUnits } = await import('/src/designer/evaluate.js');
      const r = scoreActivityUnits(recs.at(-1).data.units, 'voice_reaction', { designer: settings });
      return { status: r.status, value: r.value, n: r.n, keys: JSON.stringify(recs.at(-1)).match(/"(score|activityScore|rating)"/g) };
    });
    const shown = /점수 (\d+)점/.exec(row)?.[1] ?? /(\d+)점/.exec(row)?.[1];
    record('designer', 'check-mode session: the score shows up, computed from the designer weights (not stored)', data.status === 'ok' && shown !== undefined && Number(shown) === Math.round(data.value) && !data.keys, `row "${row.replace(/\s+/g, ' ').slice(0, 90)}"; expected ${data.status} ${data.value?.toFixed?.(1)} (n ${data.n}); derived keys in the record: ${data.keys}`);
  } catch (e) { record('designer', 'designer mode', false, `${step}: ${e.message.slice(0, 200)}`); await shot(page, 'FAIL-designer').catch(() => {}); }
  await page.close();
}


async function retagScenario(context) {
  // re-tagging: a stored record (synthetic, with raw data), a judgment threshold changed in designer mode -> the counselor score and tags change without running a session
  const page = await newPage(context, findings, 'retag');
  let step = 'setup';
  try {
    await page.goto(BASE);
    await page.evaluate(async () => {
      const { createStorage } = await import('/src/storage/index.js');
      await createStorage().saveRecord({
        userId: 'E2E', activityId: 'song_word', sessionId: 'retag-1', kind: 'session', recordedAt: new Date().toISOString(), mode: 'test', partial: false, completedTrials: 1,
        data: {
          status: 'completed', settings: { windows: { hitEndMs: 1600, lateToleranceMs: 1400, nextTargetMarginMs: 200 } },
          presented: [{ trialId: 's1', role: 'song', index: 0, scheduledMs: 1000, onsetPerfMs: 1000 }],
          raw: [{ type: 'song', trialId: 's1', packId: 'p', targetWord: 'x', targetOnsetsMs: [3000] }, { type: 'press', trialId: 's1', key: 'space', timeStamp: 5000 }],
          units: [{ id: 's1:w0', tags: ['HIT'], measures: { rt_ms: 1000 }, attrs: { trialId: 's1', targetIndex: 0, pressCount: 1, strayPresses: 0, packId: 'p' } }],
        },
      });
    });
    const cell = (row, col) => `input.cell[data-row="${row}"][data-col="${col}"]`;
    const designerOpen = async () => { await page.goto(BASE); await page.click('.designer-toggle'); await page.waitForSelector('.banner-designer'); };
    const counselorRow = async () => {
      await page.goto(BASE); await page.click('.counselor-toggle');
      await page.waitForSelector('.toggle-modes'); await page.check('.toggle-modes'); await page.waitForSelector('.participant-open[data-user="E2E"]');
      await page.click('.participant-open[data-user="E2E"]'); await page.waitForSelector('.session-row');
      return (await page.locator('.session-row').first().innerText()).replace(/\s+/g, ' ');
    };
    step = 'weights'; await designerOpen();
    for (const [col, v] of [['correct', '1'], ['OMI', '0'], ['LAT', '0.5']]) { await page.fill(cell('song_word', col), v); await page.locator(cell('song_word', col)).dispatchEvent('change'); }
    await page.fill('.save-note', 'retag e2e weights'); await page.click('.save');
    await page.waitForFunction(() => /저장했어요/.test(document.querySelector('.save-status')?.textContent ?? ''));
    step = 'before'; const before = await counselorRow();
    step = 'threshold'; await designerOpen(); await page.click('.nav-thresholds'); await page.waitForSelector('.group-judgment');
    const kinds = [await page.locator('.group-judgment h3').innerText(), await page.locator('.group-progress h3').innerText()];
    const tcell = '.group-judgment input.cell[data-row="song_word/windows.hitEndMs"]';
    await page.fill(tcell, '100'); await page.locator(tcell).dispatchEvent('change');
    await page.fill('.save-note', 'retag e2e threshold'); await page.click('.save');
    await page.waitForFunction(() => /버전 2/.test(document.querySelector('.save-status')?.textContent ?? ''));
    step = 'after'; const after = await counselorRow();
    await page.click('.open-record'); await page.waitForSelector('.unit-table');
    const detail = (await page.locator('.unit-table').first().innerText()).replace(/\s+/g, ' ');
    record('retag', 'threshold change re-scores a STORED record (no new session)', /100점/.test(before) && /50점/.test(after) && /기록 당시: HIT/.test(detail), `before "${before.slice(0, 80)}"; after "${after.slice(0, 80)}"; detail "${detail.slice(0, 80)}"`);
    record('retag', 'threshold screen shows the two groups', /판정 기준/.test(kinds[0]) && /진행 설정/.test(kinds[1]), kinds.join(' | '));
  } catch (e) { record('retag', 'retag', false, `${step}: ${e.message.slice(0, 200)}`); await shot(page, 'FAIL-retag').catch(() => {}); }
  await page.close();
}

async function allocationScenario(context) {
  // 개인화 배정: the menu page edits + saves personalization settings; with complete links the regular-mode "오늘의 활동" list follows activitiesPerDay (the hook is wired in the real app)
  const page = await newPage(context, findings, 'allocation');
  let step = 'start';
  try {
    await page.goto(BASE);
    // the shipped example preset is seeded as version 1 on the first run; this scenario starts from an EMPTY document (blank placeholders), so lay one in
    await page.evaluate(async () => {
      const { createDesignerStorage } = await import('/src/storage/index.js');
      const { createEmptySettings } = await import('/src/designer/model.js');
      const store = createDesignerStorage();
      for (let i = 0; i < 50 && !(await store.getActiveDesignerSettings()); i += 1) await new Promise((r) => setTimeout(r, 100));
      await store.saveDesignerSettings({ ...createEmptySettings(), note: 'e2e empty' });
    });
    const designerOpen = async () => { await page.goto(BASE); await page.click('.designer-toggle'); await page.waitForSelector('.banner-designer'); };
    step = 'page'; await designerOpen();
    await page.click('.nav-allocation'); await page.waitForSelector('[data-input="activitiesPerDay"]');
    const placeholders = await page.locator('[data-input^="rankRatios."]').evaluateAll((els) => els.map((e) => e.placeholder));
    await page.fill('[data-input="activitiesPerDay"]', '2'); await page.locator('[data-input="activitiesPerDay"]').dispatchEvent('change');
    await page.fill('[data-input="rankRatios.1"]', '8'); await page.locator('[data-input="rankRatios.1"]').dispatchEvent('change');
    await page.fill('.save-note', 'e2e allocation'); await page.click('.save');
    await page.waitForFunction(() => /저장했어요/.test(document.querySelector('.save-status')?.textContent ?? ''));
    step = 'links check'; await page.click('.nav-links'); await page.waitForSelector('.links-check');
    const cellSel = (row, col) => `input.cell[data-row="${row}"][data-col="${col}"]`;
    await page.fill(cellSel('song_word', 'sustained'), '0.6'); await page.locator(cellSel('song_word', 'sustained')).dispatchEvent('change');
    const sum = await page.locator('tr[data-activity="song_word"] .row-sum').innerText();
    const warn = await page.locator('.links-warnings').innerText();
    await shot(page, 'allocation-links');
    // complete one-hot links for every activity of the stub pool (written through the designer store, like the retag scenario writes records)
    step = 'links'; await designerOpen();
    await page.evaluate(async () => {
      const { createDesignerStorage } = await import('/src/storage/index.js');
      const { personalizationStubActivities } = await import('/src/modes/modes.js');
      const store = createDesignerStorage();
      const doc = await store.getActiveDesignerSettings();
      const elems = ['selective', 'sustained', 'switching', 'inhibition', 'working_memory'];
      const links = {};
      personalizationStubActivities().forEach((a, i) => { links[a] = Object.fromEntries([...elems, 'processing_speed'].map((e) => [e, e === elems[i % 5] ? 1 : 0])); });
      await store.saveDesignerSettings({ ...doc, activityElementLinks: links, note: 'e2e links' });
    });
    step = 'regular'; await page.goto(BASE); await page.fill('#participant-code', 'E2EALLOC'); await page.click('.start');
    await page.waitForSelector('input[name="preferred"]');
    const shown = await page.locator('input[name="preferred"]').count();
    await shot(page, 'allocation-today');
    record('allocation', '개인화 배정 page edits + saves; links check; today list follows activitiesPerDay', placeholders.join() === '6,5,4,3,3' && sum === '0.6' && /합이 0.6/.test(warn) && shown === 2, `placeholders ${placeholders}; sum ${sum}; "${warn.replace(/\s+/g, ' ').slice(0, 80)}"; today list ${shown}`);
    // leave the browser state as it was found: a version without personalization / links
    await page.evaluate(async () => {
      const { createDesignerStorage } = await import('/src/storage/index.js');
      const store = createDesignerStorage();
      const doc = await store.getActiveDesignerSettings();
      const { personalization, activityElementLinks, ...rest } = doc; // eslint-disable-line no-unused-vars
      await store.saveDesignerSettings({ ...rest, activityElementLinks: {}, note: 'e2e cleanup' });
    });
  } catch (e) { record('allocation', 'allocation', false, `${step}: ${e.message.slice(0, 200)}`); await shot(page, 'FAIL-allocation').catch(() => {}); }
  await page.close();
}

const server = await ensureServer();
try {
  for (const vp of [{ name: '1366x768', viewport: { width: 1366, height: 768 } }, { name: '1024x600', viewport: { width: 1024, height: 600 } }]) {
    const { browser, context } = await launch({ viewport: vp.viewport });
    if (vp.name === '1366x768') {
      if (wants('check')) for (const id of ACTIVITIES.filter((a) => !process.env.E2E_ACTS || process.env.E2E_ACTS.split(',').includes(a))) await checkModeRun(context, id, vp.name);
      if (wants('demo')) await modeAll(context, '0001', 'demo', vp.name);
      if (wants('regular')) await regularFlow(context, vp.name);
      if (wants('test')) await modeAll(context, '0000', 'test', vp.name);
      if (wants('controls')) await controls(context);
      if (wants('inputdot')) await inputDot(context);
      if (wants('audio')) { await audioFiles(); await playbackEvents(context); }
      if (wants('errors')) await errorInjection(context);
      if (wants('counselor')) await counselor(context);
      if (wants('reload')) await reloadBack(context);
      if (wants('designer')) await designerScenario(context);
      if (wants('retag')) await retagScenario(context);
      if (wants('allocation')) await allocationScenario(context);
    } else if (wants('test') || wants('layout')) {
      await modeAll(context, '0000', 'test@1024x600', vp.name);
    }
    await browser.close();
  }
  if (wants('speech')) {
    const a = await launch(); const b = await launch({ stubSpeech: true });
    await speech(a.context, b.context);
    await a.browser.close(); await b.browser.close();
  }
} finally { server.stop(); }

// the failures that scenario injects on purpose (HTTP 500 for the voice_reaction manifest) are not findings
findings.list = findings.list.filter((f) => !(f.scenario === 'error-injection' && /voice_reaction|status of 500/.test(f.text)));
const failed = table.filter((r) => !r.pass);
saveReport('report.json', { table, findings: findings.list, layoutIssues });
console.log('\n=== findings (console / page errors / failed requests) ===');
const uniq = new Map(); for (const f of findings.list) uniq.set(`${f.kind}|${f.text}`, f);
for (const f of uniq.values()) console.log(`[${f.scenario}] ${f.kind}: ${f.text}`);
console.log(`\n=== layout issues: ${layoutIssues.length} screens ===`);
for (const l of layoutIssues.slice(0, 20)) console.log(`${l.tag} ${l.viewport} ${l.screen}: covered ${l.covered.length} barOverlap ${l.barOverlaps.length} hscroll ${l.hscroll} clipped ${l.clipped.length} ${l.covered[0] ?? ''} ${l.barOverlaps[0] ?? ''} ${l.clipped[0] ?? ''}`);
console.log(`\n${table.length - failed.length}/${table.length} scenarios passed; findings ${uniq.size}; layout issues ${layoutIssues.length}`);
process.exit(failed.length || uniq.size ? 1 : 0);
void ART; void existsSync; void dumpDb;
