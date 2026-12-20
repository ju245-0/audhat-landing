// @vitest-environment jsdom
// Focus loss (window blur / hidden tab): policy from src/config/focusLossBehavior.json, applied in ONE place (the runner).
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import focusConfig from '../src/config/focusLossBehavior.json';
import { focusLossPolicy } from '../src/activities/framework/runner.js';
import { ACTIVITIES } from '../src/activities.js';
import { createApp } from '../src/ui/app.js';
import { createPersonalizationStub } from '../src/modes/personalization.js';
import { createMemoryStorage } from '../src/storage/index.js';
import { createStimulusProvider } from '../src/stimuli/provider.js';
import { fakeAudioContext } from './activities/fakes.js';

describe('policy (config)', () => {
  it('defaults: regular restarts a running problem; test, demo and check only record; no other screen reacts in any mode', () => {
    expect(focusConfig.runningActivityProblem).toEqual({ regular: 'restart', test: 'record', demo: 'record', check: 'record' });
    expect(focusConfig.otherScreens).toBe('ignore');
    for (const [mode, expected] of [['regular', 'restart'], ['test', 'record'], ['demo', 'record'], ['check', 'record']]) {
      expect(focusLossPolicy(mode, true)).toBe(expected);
      expect(focusLossPolicy(mode, false)).toBe('ignore');
    }
    expect(focusLossPolicy('nope', true)).toBe('ignore'); // an unknown value is safe
    expect(focusLossPolicy('regular', true, { runningActivityProblem: { regular: 'weird' } })).toBe('ignore');
  });
});

const manifests = {};
const manifestOf = (folder) => (manifests[folder] ??= JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8')));
const loader = {
  loadManifest: async (folder) => manifestOf(folder),
  loadClip: async (folder, id) => ({ id, buffer: { duration: (manifestOf(folder).clips.find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }),
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const deadline = Date.now() + 8000; Date.now() < deadline;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out waiting for ${label}`); };
const q = (sel) => document.querySelector(sel);
const click = (sel) => q(sel).click();
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
const MODE_CODE = { test: '0000', demo: '0001', check: '0002' };


/** Practice screens: a result screen after each practice problem, then "연습이 끝났습니다". Stops at the block-end screen (or a rating). */
const passPractice = async (until, q) => {
  for (let i = 0; i < 12; i += 1) {
    const el = await until(() => q('.practice-ok') || q('.practice-done-ok') || q('.block-continue') || q('.face') || q('.judgment-next'), 'practice screens');
    if (el.classList.contains('block-continue') || el.classList.contains('face') || el.classList.contains('judgment-next')) return;
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  }
};

let app = null;
afterEach(() => { app?.dispose(); app = null; Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); });

/** Both kinds of focus loss. */
function loseFocus() {
  window.dispatchEvent(new Event('blur'));
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
}
const noInterruptionUi = () => !q('.resume') && !q('.overlay:not([hidden])');

function makeApp({ hold = false, instant = !hold, audioFails = false } = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const storage = createMemoryStorage();
  const ac = fakeAudioContext({ state: 'suspended' });
  if (audioFails) ac.resume = async () => { throw new Error('no sound'); };
  let t = 0;
  app = createApp({ root, services: {
    storage, personalization: createPersonalizationStub({ todaysActivities: ['cheongbaek_flags'] }), getAudioContext: () => ac,
    createProvider: (m) => createStimulusProvider({ loader, mode: m }), clock: { now: () => (t += 1) }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true,
    wait: instant ? async () => {} : (ms, signal) => new Promise((resolve, reject) => { signal?.addEventListener('abort', () => reject(signal.reason), { once: true }); }),
  } });
  app.start();
  return { storage };
}
async function open(mode) {
  if (mode === 'regular') {
    typeInto('#participant-code', 'P1'); click('.start');
    await until(() => q('input[name="preferred"]'), 'today');
    return;
  }
  q('.mode-toggle').click(); typeInto('#mode-code', MODE_CODE[mode]); q('.mode-confirm').click();
  if (mode === 'check') { await until(() => q('input[name="check-activity"]')); return; }
  await until(() => q('.settings'), 'settings');
}
async function startActivity(mode) {
  if (mode === 'regular') { q('input[name="preferred"]').click(); click('.start-today'); }
  else if (mode === 'check') { q('input[name="check-activity"][value="cheongbaek_flags"]').click(); click('.run-check'); }
  else {
    q('li[data-activity="cheongbaek_flags"] .sel').click();
    typeInto('li[data-activity="cheongbaek_flags"] .blocks', '1'); typeInto('li[data-activity="cheongbaek_flags"] .items', '2');
    click('.run-plan');
  }
}

for (const mode of ['regular', 'test', 'demo', 'check']) {
  describe(`${mode} mode: focus loss on every screen that is not a running problem does nothing`, () => {
    it('start, settings / picker, activity start, guide, block end, rating, daily evaluation, all done, result card', async () => {
      makeApp();
      expect(q('#participant-code')).not.toBeNull();
      loseFocus(); // start screen
      expect(q('#participant-code')).not.toBeNull();
      await open(mode);
      const here = q('input[name="preferred"]') ?? q('.settings') ?? q('input[name="check-activity"]');
      loseFocus(); // today / settings / picker
      expect(here.isConnected).toBe(true);
      await startActivity(mode);
      const waits = [['.begin', null], ['.guide-ok', '.guide-ok'], ['.block-continue', '.block-continue'], ['.face', null], ['.daily-text', null], ['.results-open', '.results-open'], ['.result-card', null]];
      await until(() => q('.begin'), 'activity start screen');
      loseFocus();
      expect(q('.begin')).not.toBeNull();
      click('.begin');
      await until(() => q('.guide-ok'), 'guide');
      loseFocus();
      expect(q('.guide-ok')).not.toBeNull(); expect(noInterruptionUi()).toBe(true);
      click('.guide-ok');
      for (let guard = 0; guard < 12 && !q('.face'); guard += 1) { // every block ends with a block-end screen (the default volumes have several blocks)
        await until(() => (q('.block-continue') && !q('.block-continue').disabled) || q('.face') || q('.judgment-next'), 'block end');
        if (q('.face')) break;
        if (q('.judgment-next')) { loseFocus(); expect(q('.judgment-next')).not.toBeNull(); click('.judgment-next'); continue; } // check mode: the judgment panel
        loseFocus();
        expect(q('.block-continue')).not.toBeNull(); expect(noInterruptionUi()).toBe(true);
        click('.block-continue');
      }
      await until(() => q('.face'), 'rating');
      loseFocus();
      expect(q('.face')).not.toBeNull(); expect(noInterruptionUi()).toBe(true);
      q('.face[data-value="3"]').click(); click('.participation-next');
      if (mode === 'check') { await until(() => q('.check-done'), 'check note step'); loseFocus(); expect(q('.check-done')).not.toBeNull(); expect(noInterruptionUi()).toBe(true); click('.check-done'); }
      await until(() => q('.daily-text'), 'daily evaluation');
      loseFocus();
      expect(q('.daily-text')).not.toBeNull(); expect(noInterruptionUi()).toBe(true);
      click('.daily-submit');
      await until(() => q('.results-open'), 'all done');
      loseFocus();
      expect(q('.results-open')).not.toBeNull();
      click('.results-open');
      await until(() => q('.result-card'), 'result card');
      loseFocus();
      expect(q('.result-card')).not.toBeNull(); expect(noInterruptionUi()).toBe(true);
      expect(waits.length).toBe(7);
      click('.result-next');
      await until(() => q('.today-summary') || q('#participant-code'), 'home or start');
      loseFocus(); // home (regular) / start screen
      expect(q('.today-summary') ?? q('#participant-code')).not.toBeNull();
    });

    it('the failure screen', async () => {
      makeApp({ audioFails: true });
      await open(mode);
      await startActivity(mode);
      await until(() => q('.begin')); click('.begin');
      await until(() => q('.error-next'), 'failure screen');
      loseFocus();
      expect(q('.error-next')).not.toBeNull(); expect(noInterruptionUi()).toBe(true);
    });
  });
}

describe('during a running activity problem', () => {
  async function toRunningProblem(mode) {
    const ctx = makeApp({ hold: true });
    await open(mode);
    await startActivity(mode);
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await sleep(30); // inside the first problem's (held) wait
    return ctx;
  }

  it('regular mode keeps the old behavior: the problem is cut short, marked as an interruption, and a click is asked for', async () => {
    await toRunningProblem('regular');
    loseFocus();
    await until(() => q('.resume'), 'the "restart" panel');
    expect(q('.overlay:not([hidden])').textContent).toMatch(/처음부터 다시 시작/);
  });

  for (const mode of ['test', 'demo', 'check']) {
    it(`${mode}: nothing is interrupted; a raw focusLoss event is written (no restart mark)`, async () => {
      const { storage } = await toRunningProblem(mode);
      const before = q('.status')?.textContent;
      loseFocus(); loseFocus();
      await sleep(20);
      expect(noInterruptionUi()).toBe(true);
      expect(q('.status')?.textContent).toBe(before); // the same problem goes on
      click('.abort'); // (end the held wait) the partial record shows what was written
      await until(() => q('.home'), 'session end');
      const [rec] = await storage.getRecords({ kind: 'session' });
      const lost = rec.data.raw.filter((r) => r.type === 'focusLoss');
      expect(lost).toHaveLength(4); // blur + hidden, twice
      expect(lost.map((r) => r.reason).sort()).toEqual(['blur', 'blur', 'hidden', 'hidden']);
      for (const r of lost) expect(r).toMatchObject({ mode, trialId: expect.any(String) });
      expect(typeof lost[0].atMs).toBe('number');
      expect(rec.data.raw.filter((r) => r.type === 'interruption')).toEqual([]); // not marked as restarted
    });
  }
});
