// @vitest-environment jsdom
// "Start" on the 오늘의 활동 screen never does nothing: if the choice is refused, one Korean line says so and the participant can choose again.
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
const loader = { loadManifest: async (f) => manifestOf(f), loadClip: async (f, id) => ({ id, buffer: { duration: 1 } }) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn) => { for (const d = Date.now() + 8000; Date.now() < d;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error('timeout'); };
const q = (s) => document.querySelector(s);

describe('start on the 오늘의 활동 screen', () => {
  let app = null;
  afterEach(() => { app?.dispose(); app = null; });
  it('a refused choice shows a Korean line instead of silently doing nothing', async () => {
    const root = document.createElement('div'); document.body.replaceChildren(root);
    const stub = createPersonalizationStub({ todaysActivities: ['cheongbaek_flags'] });
    const personalization = { ...stub, async onPreferenceSelected() { throw new RangeError('"song_word" is not one of today\'s activities'); } };
    app = createApp({ root, services: { storage: createMemoryStorage(), personalization, getAudioContext: () => fakeAudioContext({ state: 'suspended' }), createProvider: (m) => createStimulusProvider({ loader, mode: m }), clock: { now: () => 1 }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true, wait: () => new Promise(() => {}) } });
    app.start();
    const code = q('#participant-code'); code.value = 'P1'; code.dispatchEvent(new Event('input', { bubbles: true })); code.dispatchEvent(new Event('change', { bubbles: true }));
    q('.start').click();
    await until(() => q('input[name="preferred"]')); q('input[name="preferred"]').click(); q('.start-today').click();
    await until(() => q('.start-error')?.textContent);
    expect(q('.start-error').textContent).toMatch(/다시 골라/);
    expect(q('.start-error').textContent).not.toMatch(/RangeError|song_word/);
    expect(q('.start-today')).not.toBeNull(); // still on the same screen
  });
});

// every activity on the list can be chosen and started (a participant like dev.kid2 with no history, one like dev.kid1 with past days)
import preset from '../../src/config/designerPreset.json';
import { createAllocatingPersonalization } from '../../src/modes/personalization.js';
import { flow } from '../counselor/data.test.js';

const NOW = () => new Date(2026, 11, 10, 12, 0, 0);
const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('every listed activity starts', () => {
  let app = null;
  afterEach(() => { app?.dispose(); app = null; });
  async function open(pastDays) {
    const root = document.createElement('div'); document.body.replaceChildren(root);
    const storage = createMemoryStorage();
    for (let back = pastDays; back >= 1; back -= 1) {
      const d = new Date(NOW().getTime() - back * 86400000);
      await storage.saveRecord(flow({ id: `F${back}`, recordedAt: d.toISOString(), data: { status: 'completed', day: dayOf(d), plan: [{ activityId: 'song_word', status: 'completed' }] } }));
    }
    const designer = { ...preset, settingsVersion: 1 };
    const personalization = createAllocatingPersonalization({ storage, getDesigner: () => designer, now: NOW });
    app = createApp({ root, services: { storage, personalization, now: NOW, getAudioContext: () => fakeAudioContext({ state: 'suspended' }), createProvider: (m) => createStimulusProvider({ loader, mode: m }), clock: { now: () => 1 }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true, wait: () => new Promise(() => {}) } });
    app.start();
    const code = q('#participant-code'); code.value = 'P1'; code.dispatchEvent(new Event('input', { bubbles: true })); code.dispatchEvent(new Event('change', { bubbles: true }));
    q('.start').click();
    await until(() => q('input[name="preferred"]'));
  }
  for (const pastDays of [0, 5]) {
    it(`${pastDays === 0 ? 'no history' : `${pastDays} past days`}: choosing each item of the list moves on, no error line`, async () => {
      await open(pastDays);
      const ids = [...document.querySelectorAll('input[name="preferred"]')].map((el) => el.value);
      expect(ids.length).toBeGreaterThan(0);
      app.dispose(); app = null;
      for (const id of ids) {
        await open(pastDays);
        q(`input[name="preferred"][value="${id}"]`).click(); q('.start-today').click();
        await until(() => !q('.start-today'));
        expect(q('.start-error')).toBeNull();
        app.dispose(); app = null;
      }
    });
  }
});
