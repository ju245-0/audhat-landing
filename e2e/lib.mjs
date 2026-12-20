// E2E helpers (Playwright library, no test runner): server, browser, instrumentation, findings, and an "autopilot" that plays like a participant.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

export const ART = 'e2e-artifacts';
export const BASE = 'http://localhost:5173/?legacy-start'; // dev-only flag: the old start screen without a login (see src/main.js)
mkdirSync(ART, { recursive: true });

export async function ensureServer() {
  const up = async () => { try { return (await fetch(BASE)).ok; } catch { return false; } };
  if (await up()) return { stop() {} };
  const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', '--port', '5173', '--strictPort'], { stdio: 'ignore', shell: true });
  for (let i = 0; i < 100 && !(await up()); i += 1) await new Promise((r) => setTimeout(r, 200));
  if (!(await up())) throw new Error('vite did not start');
  return { stop() { child.kill(); try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: true }); } catch { /* ignore */ } } };
}

/** Runs in the page before any script: records audio starts, getUserMedia / MediaRecorder use, rejections. */
const INIT = () => {
  const w = window;
  w.__e2e = { audioStarts: [], audioEnds: 0, gum: 0, recorder: 0, rejections: [], recognitions: [], clipsStarted: [] };
  const origStart = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function start(...a) {
    w.__e2e.audioStarts.push({ dur: this.buffer ? this.buffer.duration : null, at: performance.now() });
    this.addEventListener('ended', () => { w.__e2e.audioEnds += 1; });
    return origStart.apply(this, a);
  };
  const origOsc = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function start(...a) { w.__e2e.audioStarts.push({ dur: null, osc: true, at: performance.now() }); return origOsc.apply(this, a); };
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => { w.__e2e.gum += 1; return Promise.reject(new Error('getUserMedia is forbidden in this app')); };
  w.MediaRecorder = function MediaRecorder() { w.__e2e.recorder += 1; throw new Error('MediaRecorder is forbidden in this app'); };
  w.addEventListener('unhandledrejection', (e) => w.__e2e.rejections.push(String(e.reason && e.reason.stack ? e.reason.stack : e.reason)));
  if (w.__stubSpeechFlag || localStorage.getItem('__stubSpeech') === '1') {
    class FakeRec {
      constructor() { this.processLocally = undefined; w.__e2e.recognitions.push(this); this.events = []; }
      start() { this.started = true; this.processLocallyAtStart = this.processLocally; this.lang0 = this.lang; setTimeout(() => this.onstart && this.onstart(), 5); setTimeout(() => this.emit(false), 20); setTimeout(() => this.emit(true), 60); }
      emit(final) {
        const text = w.__speechText || '노란 나비가 날아간다';
        const alt = Object.assign([{ transcript: text, confidence: 0.88 }], { isFinal: final });
        this.onresult && this.onresult({ results: [alt] });
      }
      stop() { this.stopped = true; this.emit(true); setTimeout(() => this.onend && this.onend(), 10); } // a real recognizer gives its final result when it is stopped
      abort() { this.aborted = true; setTimeout(() => this.onend && this.onend(), 10); }
    }
    FakeRec.available = async (o) => { w.__e2e.availableArgs = o; return 'available'; };
    FakeRec.install = async () => true;
    w.SpeechRecognition = FakeRec;
    w.webkitSpeechRecognition = FakeRec;
  }
};

export class Findings {
  constructor() { this.list = []; }
  add(scenario, kind, text) { this.list.push({ scenario, kind, text: String(text).slice(0, 600) }); }
}

export async function launch({ viewport = { width: 1366, height: 768 }, stubSpeech = false } = {}) {
  const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || 'chromium', args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
  const context = await browser.newContext({ viewport });
  if (stubSpeech) await context.addInitScript(() => { localStorage.setItem('__stubSpeech', '1'); });
  await context.addInitScript(INIT);
  return { browser, context };
}

/** A page whose problems go to `findings` under `scenario`. */
export async function newPage(context, findings, scenario) {
  const page = await context.newPage();
  page.on('console', (m) => {
    const t = m.type();
    if ((t === 'error' || t === 'warning') && !/\[AUDHAT\] .*(skip|건너뛰기)/.test(m.text())) findings.add(scenario, `console.${t}`, m.text());
  });
  page.on('pageerror', (e) => findings.add(scenario, 'pageerror', e.stack ?? e.message));
  page.on('requestfailed', (r) => !/ERR_ABORTED/.test(r.failure()?.errorText ?? '') && findings.add(scenario, 'requestfailed', `${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400) findings.add(scenario, 'http', `${r.status()} ${r.url()}`); });
  return page;
}

export const q = (page, sel) => page.locator(sel).first();
export const exists = async (page, sel) => (await page.locator(sel).count()) > 0;
export async function shot(page, name) { await page.screenshot({ path: join(ART, `${name}.png`) }); }

export async function dumpDb(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.databases ? indexedDB.databases() : Promise.resolve([]);
    open.then((dbs) => {
      const name = (dbs[0] && dbs[0].name) || 'audhat';
      const req = indexedDB.open(name);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const stores = [...db.objectStoreNames];
        const out = { name, stores: {} };
        let left = stores.length;
        if (!left) resolve(out);
        for (const s of stores) {
          const r = db.transaction(s).objectStore(s).getAll();
          r.onsuccess = () => { out.stores[s] = r.result; left -= 1; if (left === 0) { db.close(); resolve(out); } };
          r.onerror = () => reject(r.error);
        }
      };
    });
  }));
}

export const records = async (page) => {
  const d = await dumpDb(page);
  return Object.values(d.stores).flat().filter((r) => r && r.userId && r.activityId);
};

export async function enterMode(page, code) {
  await page.goto(BASE);
  await page.waitForSelector('.mode-toggle');
  await page.click('.mode-toggle');
  await page.fill('#mode-code', code);
  await page.click('.mode-confirm');
}

/** Test / demo settings screen: choose one activity with the smallest volume. */
export async function pickInSettings(page, id, { blocks = 1, items = 1 } = {}) {
  await page.waitForSelector('.settings');
  const row = `li[data-activity="${id}"]`;
  await page.check(`${row} .sel`);
  await page.fill(`${row} .blocks`, String(blocks));
  await page.fill(`${row} .items`, String(items));
  await page.click('.run-plan');
}

const KEY_PLAN = ['Digit5', 'Digit2', 'Space', 'Digit4', 'Digit1', 'Digit6', 'Digit3'];

/**
 * Plays like a participant until `done()` is true or the time is up. Clicks the next button of whatever screen shows, types answers in the
 * answer box, and presses keys while an activity runs. mode 'good' presses the first plausible key; 'mixed' varies (wrong, double, none).
 */
export async function autopilot(page, { done, timeoutMs = 240000, keyStyle = 'mixed', seen = new Set(), onScreen, answers = ['사과', '모름', '택배', '노란 나비가 날아간다'] }) {
  const t0 = Date.now();
  let k = 0; let a = 0; let lastKey = 0;
  const clickables = ['.begin', '.guide-ok', '.practice-ok', '.practice-done-ok', '.judgment-next', '.start-problem', '.block-continue:not([disabled])', '.participation-next:not([disabled])', '.check-done', '.resume', '.error-next', '.results-open', '.result-next', '.close'];
  while (Date.now() - t0 < timeoutMs) {
    if (await done()) return true;
    let acted = false;
    // screens (for screenshots): the first time a class is seen
    for (const cls of ['.begin', '.guide-ok', '.practice-ok', '.practice-done-ok', '.judgment-next', '.block-continue', '.face', '.check-done', '.answer-input', '.answer-interim', '.daily-text', '.results-open', '.result-card', '.settings']) {
      if (!seen.has(cls) && (await exists(page, cls))) { seen.add(cls); await onScreen?.(cls); }
    }
    if (await exists(page, '.face')) { await page.click('.face[data-value="4"]'); await page.click('.participation-next:not([disabled])'); acted = true; }
    else if (await exists(page, '.daily-text')) { await page.fill('.daily-text', '자동 시험: 괜찮았어요'); await page.click('.daily-submit'); acted = true; }
    else if (await exists(page, '.check-notes') && await exists(page, '.check-done')) { await page.fill('.check-notes', '자동 시험 메모'); await page.click('.check-done'); acted = true; }
    else if (await exists(page, '.answer-input')) {
      const input = page.locator('.answer-input');
      if ((await input.inputValue()) === '') {
        await input.click();
        await input.dispatchEvent('compositionstart');
        const text = answers[a % answers.length]; a += 1;
        await page.keyboard.insertText(text);
        await input.dispatchEvent('compositionend');
        await page.keyboard.press('Enter');
        acted = true;
      }
    } else if (await exists(page, '.answer-interim')) { await page.keyboard.press('Enter'); acted = true; }
    else {
      for (const sel of clickables) {
        if (await exists(page, sel)) { await page.click(sel, { timeout: 3000 }).catch(() => {}); acted = true; break; }
      }
    }
    if (!acted && (await exists(page, '.status')) && Date.now() - lastKey > 700) {
      lastKey = Date.now();
      const code = KEY_PLAN[k % KEY_PLAN.length]; k += 1;
      await page.keyboard.press(code);
      if (keyStyle === 'mixed' && k % 4 === 0) await page.keyboard.press(code); // double press
      if (k % 5 === 0) await page.keyboard.press('Enter');
    }
    await page.waitForTimeout(120);
  }
  return false;
}

export function saveReport(name, data) { writeFileSync(join(ART, name), JSON.stringify(data, null, 2)); }

/** Layout facts of the current screen: interactive elements covered by something else (the bottom bar), horizontal scroll, clipped text. */
export async function layoutCheck(page) {
  return page.evaluate(() => {
    const out = { covered: [], hscroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, clipped: [], bar: null, barOverlaps: [] };
    const bar = document.querySelector('.testbar');
    const barRect = bar && !bar.hidden ? bar.getBoundingClientRect() : null;
    out.bar = barRect ? { top: Math.round(barRect.top), height: Math.round(barRect.height) } : null;
    const vh = window.innerHeight;
    for (const el of document.querySelectorAll('button, input, select, textarea, a, [role=button]')) {
      if (el.closest('.testbar') || el.hidden || el.closest('[hidden]')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
      if (cy < 0 || cy > vh) continue;
      const top = document.elementFromPoint(cx, cy);
      if (top && top !== el && !el.contains(top) && !top.contains(el) && !(top.closest('.overlay') && !el.closest('.overlay'))) out.covered.push(`${el.tagName.toLowerCase()}.${el.className}|${(el.textContent || '').trim().slice(0, 20)} <- ${top.tagName.toLowerCase()}.${top.className}`);
      if (barRect && r.bottom > barRect.top + 1 && r.top < barRect.bottom) out.barOverlaps.push(`${el.tagName.toLowerCase()}.${el.className}`);
      if (r.right > window.innerWidth + 1 || r.left < -1) out.clipped.push(`${el.tagName.toLowerCase()}.${el.className} offscreen-x`);
    }
    for (const el of document.querySelectorAll('p, h1, h2, h3, h4, li, td, th, label, span, div')) {
      if (el.closest('.testbar')) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflow === 'hidden' || cs.textOverflow === 'ellipsis') && !el.closest('.vh') && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) out.clipped.push(`${el.tagName.toLowerCase()}.${el.className} text-clipped`);
    }
    window.scrollTo(0, 0);
    return out;
  });
}

/** Validate every stored record with the app's own validateRecord (run inside the page). Returns problem strings. */
export async function validateStored(page) {
  const recs = await records(page);
  return page.evaluate(async (list) => {
    const { validateRecord } = await import('/src/storage/interface.js');
    const bad = [];
    for (const r of list) {
      try { validateRecord(r); } catch (e) { bad.push(`${r.activityId}/${r.id}: ${e.message}`); }
      const walk = (v, path) => {
        if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (/^(score|activityScore|elementScore|indicatorScore|points|grade|rating)$/i.test(k)) bad.push(`${r.activityId}: derived key ${path}.${k}`); walk(x, `${path}.${k}`); }
      };
      walk(r.data, 'data');
      if (r.kind === 'session') {
        if (!['completed', 'aborted', 'failed'].includes(r.data?.status)) bad.push(`${r.activityId}: status ${r.data?.status}`);
        if (r.data?.status === 'failed' && !(r.data.errorOccurred && r.data.error)) bad.push(`${r.activityId}: failed without error fields`);
        if (!['regular', 'test', 'demo', 'check'].includes(r.mode)) bad.push(`${r.activityId}: mode ${r.mode}`);
      }
    }
    return bad;
  }, recs);
}
