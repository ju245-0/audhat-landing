// @vitest-environment jsdom
// 처음으로 / 중단 / 기록 must work in test, demo AND check mode, for every ready activity, in every waiting state
// (guide, waiting for a clip / a window / a gap: the Nth wait of the activity is held until the session is aborted), within one second.
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';

const manifests = {};
const manifestOf = (folder) => (manifests[folder] ??= JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8')));
const loader = {
  loadManifest: async (folder) => manifestOf(folder),
  loadClip: async (folder, id) => ({ id, buffer: { duration: (manifestOf(folder).clips.find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }),
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label, limitMs = 1000) => {
  const t0 = Date.now();
  for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > limitMs) throw new Error(`timed out (${limitMs} ms) waiting for ${label}`); await sleep(0); }
};
const q = (sel) => document.querySelector(sel);
const click = (sel) => q(sel).click();
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };

const ACTIVITY_IDS = ['instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'voice_reaction', 'song_word'];
const MODES = { test: '0000', demo: '0001', check: '0002' };
const STATES = ['guide', 'wait1', 'wait2', 'wait3'];

let app = null;
afterEach(() => { app?.dispose(); app = null; });

/** Start `activityId` in `mode` and bring it to `state`. Returns { storage, held }. */
async function reach(mode, activityId, state, extra = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const storage = createMemoryStorage();
  const held = { calls: 0, atTarget: false };
  const target = state === 'guide' ? Infinity : Number(state.slice(4));
  let t = 0;
  app = createApp({
    root,
    services: {
      storage, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
      createProvider: (m) => createStimulusProvider({ loader, mode: m }),
      clock: { now: () => (t += 1) }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true,
      ...extra,
      // the Nth wait never ends by itself: it only ends through the abort signal (a wait WITHOUT a signal never ends at all)
      wait: (ms, signal) => {
        held.calls += 1;
        if (held.calls < target) return Promise.resolve();
        held.atTarget = true;
        return new Promise((resolve, reject) => {
          if (signal?.aborted) reject(signal.reason);
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      },
    },
  });
  app.start();
  q('.mode-toggle').click(); typeInto('#mode-code', MODES[mode]); click('.mode-confirm');
  if (mode === 'check') {
    await until(() => q('input[name="check-activity"]'), 'picker');
    q(`input[name="check-activity"][value="${activityId}"]`).click();
    click('.run-check');
  } else {
    await until(() => q('.settings'), 'settings');
    q(`li[data-activity="${activityId}"] .sel`).click();
    typeInto(`li[data-activity="${activityId}"] .blocks`, '1');
    typeInto(`li[data-activity="${activityId}"] .items`, '1');
    click('.run-plan');
  }
  await until(() => q('.begin'), 'activity start screen', 3000);
  click('.begin');
  await until(() => q('.guide-ok'), 'guide', 3000);
  if (state !== 'guide') {
    // click through the guide / reference / practice screens until the Nth wait is being held
    for (let i = 0; i < 60 && !held.atTarget; i += 1) {
      const next = q('.guide-ok') || q('.start-problem') || q('.practice-ok') || q('.practice-done-ok') || q('.judgment-next');
      if (next) next.click();
      await sleep(0);
    }
    expect(held.atTarget, `${activityId} ${state}: the activity reached the held wait`).toBe(true);
  }
  return { storage, held };
}

const within1s = async (fn, label) => { const t0 = Date.now(); const v = await until(fn, label, 1000); expect(Date.now() - t0).toBeLessThan(1000); return v; };

for (const mode of Object.keys(MODES)) {
  describe(`${mode} mode`, () => {
    for (const id of ACTIVITY_IDS) {
      for (const state of ['song_word', 'cheongbaek_flags', 'shape_direction_switch'].includes(id) ? STATES.slice(0, 3) : STATES) { // (no practice any more: these have fewer waits before the block end)
        it(`${id} / ${state}: 중단 ends the session with a partial record`, async () => {
          const { storage } = await reach(mode, id, state);
          expect(q('.abort').disabled).toBe(false);
          click('.abort');
          await within1s(() => q('.home'), '중단 -> session end screen');
          const [rec] = await storage.getRecords({ kind: 'session' });
          expect(rec.data.status).toBe('aborted');
        });
        it(`${id} / ${state}: 처음으로 asks, then returns to the start screen`, async () => {
          const { storage } = await reach(mode, id, state);
          click('.go-start');
          await within1s(() => q('#participant-code'), '처음으로 -> start screen');
          expect((await storage.getRecords({ kind: 'flow' }))[0].data.status).toBe('aborted');
        });
        it(`${id} / ${state}: 기록 opens the records panel, then 중단 still works`, async () => {
          await reach(mode, id, state);
          expect(q('.records').disabled).toBe(false);
          click('.records');
          await within1s(() => q('.records-overlay:not([hidden]) .records-view') || q('.overlay:not([hidden]) .records-view'), '기록 -> panel');
          click('.abort');
          await within1s(() => q('.home'), '중단 after 기록');
        });
      }
    }
  });
}

describe('the 2-second watchdog: an activity that ignores the abort is forced away', () => {
  // a wait that does NOT listen to the abort signal and never ends (the worst case)
  const stuck = { wait: () => new Promise(() => {}), watchdogMs: 80 };
  for (const mode of Object.keys(MODES)) {
    it(`${mode}: 중단 with a stuck activity -> start screen within the watchdog time, partial record with abortForced, debug line`, async () => {
      const root = document.createElement('div');
      document.body.replaceChildren(root);
      const storage = createMemoryStorage();
      let t = 0;
      app = createApp({ root, services: {
        storage, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
        createProvider: (m) => createStimulusProvider({ loader, mode: m }), clock: { now: () => (t += 1) }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true, ...stuck,
      } });
      app.start();
      q('.mode-toggle').click(); typeInto('#mode-code', MODES[mode]); click('.mode-confirm');
      if (mode === 'check') { await until(() => q('input[name="check-activity"]')); q('input[name="check-activity"][value="cheongbaek_flags"]').click(); click('.run-check'); }
      else { await until(() => q('.settings')); q('li[data-activity="cheongbaek_flags"] .sel').click(); click('.run-plan'); }
      await until(() => q('.begin')); click('.begin');
      await until(() => q('.guide-ok')); click('.guide-ok');
      await sleep(30); // the activity is now inside its stuck wait
      const error = console.error; const logged = []; console.error = (...a) => logged.push(a.join(' '));
      try {
        click('.abort');
        await until(() => q('#participant-code'), 'forced return to the start screen', 1000);
      } finally { console.error = error; }
      expect(logged.join(' | ')).toContain('강제 종료');
      const [rec] = await storage.getRecords({ kind: 'session' });
      expect(rec).toMatchObject({ partial: true });
      expect(rec.data).toMatchObject({ status: 'aborted', abortForced: true });
      expect(q('.debug-line')).toBeNull(); // (the start screen has no bar)
    });
  }
  it('regular mode: 중단 with a stuck activity also gets out; the partial record is now kept (it is continued later)', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const storage = createMemoryStorage();
    let t = 0;
    app = createApp({ root, services: {
      storage, personalization: createPersonalizationStub({ todaysActivities: ['cheongbaek_flags'] }), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
      createProvider: (m) => createStimulusProvider({ loader, mode: m }), clock: { now: () => (t += 1) }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true, ...stuck,
    } });
    app.start();
    typeInto('#participant-code', 'P1'); click('.start');
    await until(() => q('input[name="preferred"]')); q('input[name="preferred"]').click(); click('.start-today');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await sleep(30);
    expect(q('.go-start').hidden).toBe(true); // 처음으로 is hidden while the day runs; 중단 is the way out
    click('.abort-day');
    await until(() => q('#participant-code'), 'start screen', 1000);
    const saved = await storage.getRecords({ kind: 'session' });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ partial: true, data: { status: 'aborted', abortForced: true } });
  });
});
