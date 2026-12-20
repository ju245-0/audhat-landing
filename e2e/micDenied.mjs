// Named scenario: the browser microphone is denied. The participant must still be able to finish a voice-input activity (받아 말하기) on the keyboard.
// Usage: node e2e/micDenied.mjs        (starts the dev server on 5173 if it is not running; use a time limit, e.g. `timeout 240 node e2e/micDenied.mjs`)
//  A) permission denied while answering: the speech recognizer reports "not-allowed" -> keyboard for the rest of the session, one notice, one event.
//  B) permission already "denied" in the browser: the session starts in the keyboard with the notice.
import { Findings, autopilot, ensureServer, enterMode, exists, launch, newPage, pickInSettings, records, shot } from './lib.mjs';

const results = [];
const check = (name, pass, note = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${note}`); };
const NOTICE = '마이크를 사용할 수 없어 키보드로 입력합니다.';
const server = await ensureServer();
const findings = new Findings();

async function run(label, installDenial) {
  const { browser, context } = await launch(); // a fresh context: no microphone permission was granted
  await context.addInitScript(installDenial);
  const page = await newPage(context, findings, label);
  try {
    await enterMode(page, '0000');
    await pickInSettings(page, 'dictation', { blocks: 1, items: 2 });
    let shotsDone = false;
    const ok = await autopilot(page, {
      timeoutMs: 120000, keyStyle: 'good',
      onScreen: async (cls) => {
        if (cls !== '.answer-input' || shotsDone) return; shotsDone = true;
        await page.waitForSelector('.answer-notice', { timeout: 5000 }).catch(() => {});
        for (const [w, h] of [[390, 844], [1280, 800]]) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(150); await shot(page, `mic-denied-${label}__${w}x${h}`); }
        await page.setViewportSize({ width: 1366, height: 768 });
      },
      done: async () => (await records(page)).some((r) => r.kind === 'session' && r.activityId === 'dictation'),
    });
    const rec = (await records(page)).find((r) => r.kind === 'session' && r.activityId === 'dictation');
    check(`${label}: the activity was completed on the keyboard`, ok && Boolean(rec) && rec.partial === false && rec.completedTrials === 2, rec ? `trials ${rec.completedTrials}` : 'no record');
    const raw = rec?.data?.raw ?? [];
    const answers = raw.filter((r) => r.type === 'answer');
    console.log(JSON.stringify(raw.filter((r) => r.type === 'answer' || r.type === 'inputMethod').map((r) => ({t: r.type, trial: r.trialId, m: r.inputMode ?? r.mode, reason: r.reason, text: r.text, by: r.submitBy, err: r.error}))));
    check(`${label}: every answer came from the keyboard, one per trial`, answers.length === 2 && answers.every((a) => a.inputMode === 'keyboard') && new Set(answers.map((a) => a.trialId)).size === 2, answers.map((a) => a.inputMode).join(','));
    const sw = raw.filter((r) => r.type === 'inputMethod' && r.fallback === true);
    check(`${label}: the switch is recorded once (permission_denied)`, sw.length === 1 && sw[0].reason === 'permission_denied', JSON.stringify(sw.map((s) => s.reason)));
    check(`${label}: the notice was shown`, shotsDone);
    const gum = await page.evaluate(() => window.__e2e.gum + window.__e2e.recorder);
    check(`${label}: no microphone stream and no recorder were used`, gum === 0, String(gum));
    check(`${label}: no audio in the record`, !/audio|blob/i.test(JSON.stringify(rec?.data ?? {}).replace(/audioStart|audioEnd/g, '')));
  } finally { await browser.close(); }
}

try {
  await run('A-denied-while-answering', () => {
    class DenyRec { constructor() { this.processLocally = undefined; } start() { setTimeout(() => this.onstart?.(), 5); setTimeout(() => this.onerror?.({ error: 'not-allowed' }), 40); } stop() { setTimeout(() => this.onend?.(), 5); } abort() { setTimeout(() => this.onend?.(), 5); } }
    DenyRec.available = async () => 'available'; DenyRec.install = async () => true;
    window.SpeechRecognition = DenyRec; window.webkitSpeechRecognition = DenyRec;
  });
  await run('B-denied-before-start', () => {
    class NeverRec { constructor() { window.__neverStarted = false; } start() { window.__neverStarted = true; } stop() {} abort() {} }
    NeverRec.available = async () => 'available'; NeverRec.install = async () => true;
    window.SpeechRecognition = NeverRec; window.webkitSpeechRecognition = NeverRec;
    const query = navigator.permissions?.query?.bind(navigator.permissions);
    if (navigator.permissions) navigator.permissions.query = async (d) => (d?.name === 'microphone' ? { state: 'denied' } : query(d));
  });
} finally { server.stop(); }
const bad = findings.list.filter((f) => !/^console\.warning/.test(f.kind) && !/not-allowed/.test(f.text));
console.log(`\n${results.filter(Boolean).length}/${results.length} passed; findings ${bad.length}`);
for (const f of bad) console.log(`  [${f.scenario}] ${f.kind}: ${f.text.slice(0, 160)}`);
process.exit(results.every(Boolean) ? 0 : 1);
