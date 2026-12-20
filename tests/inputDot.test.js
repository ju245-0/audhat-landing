// @vitest-environment jsdom
// Key-press feedback = the legacy gray dot (legacy_python/ui/flow/input_dot.py, activity_host.py, key_gate.py).
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createInputDot } from '../src/activities/framework/index.js';
import dotConfig from '../src/config/inputDot.json';
import { ACTIVITIES } from '../src/activities.js';
import { createApp } from '../src/ui/app.js';
import { createPersonalizationStub } from '../src/modes/personalization.js';
import { createMemoryStorage } from '../src/storage/index.js';
import { createStimulusProvider } from '../src/stimuli/provider.js';
import { fakeAudioContext } from './activities/fakes.js';

const fakeTimers = () => {
  const jobs = new Map(); let id = 0;
  return { set: (fn, ms) => { id += 1; jobs.set(id, { fn, ms }); return id; }, clear: (i) => { jobs.delete(i); }, jobs, run() { for (const [i, j] of [...jobs]) { jobs.delete(i); j.fn(); } } };
};
const key = (type, code, init = {}) => new KeyboardEvent(type, { code, key: init.key ?? code, bubbles: true, cancelable: true, ...init });

function setup({ active = true } = {}) {
  const parent = document.createElement('div');
  document.body.replaceChildren(parent);
  const timers = fakeTimers();
  const state = { active };
  const dot = createInputDot({ target: window, parent, isActive: () => state.active, timers });
  return { dot, timers, state, parent, shown: () => !dot.element.hidden };
}
let current = null;
afterEach(() => { current?.dot.stop(); current = null; });

describe('the gray dot (legacy copy)', () => {
  it('looks like the legacy dot: gray #B8B8B8, 28 px, centered, 36 px above the bottom, 200 ms (from src/config/inputDot.json)', () => {
    expect(dotConfig).toMatchObject({ durationMs: 200, diameterPx: 28, color: '#B8B8B8', bottomPx: 36 });
    current = setup();
    const s = current.dot.element.style;
    expect([s.width, s.height]).toEqual(['28px', '28px']);
    expect(s.background).toMatch(/#b8b8b8|rgb\(184, 184, 184\)/i);
    expect(s.getPropertyValue('--dot-bottom')).toBe('36px');
    expect(current.dot.element.className).toBe('input-dot');
  });

  it('appears on keydown of every pad key (top row and numeric keypad), Space and any other key', () => {
    current = setup();
    const codes = ['Digit4', 'Digit1', 'Digit5', 'Digit2', 'Digit6', 'Digit3', 'Numpad4', 'Numpad1', 'Numpad5', 'Numpad2', 'Numpad6', 'Numpad3', 'Space', 'KeyA', 'KeyF'];
    for (const code of codes) {
      expect(current.shown(), `before ${code}`).toBe(false);
      window.dispatchEvent(key('keydown', code));
      expect(current.shown(), code).toBe(true);
      current.timers.run(); // the 200 ms are over
      expect(current.shown()).toBe(false);
      window.dispatchEvent(key('keyup', code));
    }
    expect(current.dot.flashes).toBe(codes.length);
  });

  it('stays 200 ms; a second key while it is visible starts the 200 ms again (one timer only)', () => {
    current = setup();
    window.dispatchEvent(key('keydown', 'Digit5'));
    expect([...current.timers.jobs.values()].map((j) => j.ms)).toEqual([200]);
    window.dispatchEvent(key('keydown', 'Digit2'));
    expect(current.timers.jobs.size).toBe(1);
    expect(current.shown()).toBe(true);
    current.timers.run();
    expect(current.shown()).toBe(false);
  });

  it('not for Enter, not for modifier keys, not for auto-repeat, not for a key that is still held', () => {
    current = setup();
    for (const e of [key('keydown', 'Enter', { key: 'Enter' }), key('keydown', 'NumpadEnter', { key: 'Enter' }), key('keydown', 'ShiftLeft', { key: 'Shift' }),
      key('keydown', 'ControlLeft', { key: 'Control' }), key('keydown', 'AltLeft', { key: 'Alt' }), key('keydown', 'CapsLock', { key: 'CapsLock' }), key('keydown', 'NumLock', { key: 'NumLock' })]) {
      window.dispatchEvent(e);
      expect(current.shown(), e.code).toBe(false);
    }
    window.dispatchEvent(key('keydown', 'Digit5')); // flashes once
    current.timers.run();
    window.dispatchEvent(key('keydown', 'Digit5', { repeat: true }));
    window.dispatchEvent(key('keydown', 'Digit5')); // still held (no keyup yet)
    expect(current.shown()).toBe(false);
    window.dispatchEvent(key('keyup', 'Digit5'));
    window.dispatchEvent(key('keydown', 'Digit5'));
    expect(current.shown()).toBe(true);
    expect(current.dot.flashes).toBe(2);
  });

  it('a lost window focus clears the held keys (legacy: the gate is reset when the window is deactivated)', () => {
    current = setup();
    window.dispatchEvent(key('keydown', 'Digit5')); current.timers.run();
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(key('keydown', 'Digit5'));
    expect(current.shown()).toBe(true);
  });

  it('the same dot for everything: it never changes color or shape, and never reveals right from wrong', () => {
    current = setup();
    const before = current.dot.element.outerHTML;
    window.dispatchEvent(key('keydown', 'Digit5'));
    expect(current.dot.element.outerHTML.replace(' hidden=""', '')).toBe(before.replace(' hidden=""', ''));
  });

  it('is purely visual: it never cancels the key event', () => {
    current = setup();
    const e = key('keydown', 'Space');
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });

  it('absent where legacy showed nothing: not while no activity is running (start screen, guide, block end, rating)', () => {
    current = setup({ active: false });
    window.dispatchEvent(key('keydown', 'Digit5'));
    expect(current.shown()).toBe(false);
    expect(current.dot.flashes).toBe(0);
  });

  it('stop() removes the listeners and the element', () => {
    current = setup();
    const { dot, parent } = current;
    dot.stop();
    window.dispatchEvent(key('keydown', 'Digit5'));
    expect(parent.querySelector('.input-dot')).toBeNull();
    current = null;
  });
});

// ---------------------------------------------------------------- in the app (with the bottom bar and the check-mode judgment panel)
const manifests = {};
const manifestOf = (folder) => (manifests[folder] ??= JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8')));
const loader = {
  loadManifest: async (folder) => manifestOf(folder),
  loadClip: async (folder, id) => ({ id, buffer: { duration: (manifestOf(folder).clips.find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }),
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const deadline = Date.now() + 8000; Date.now() < deadline;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out waiting for ${label}`); };
const q = (sel) => document.querySelector(sel);
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };

describe('the dot inside the app', () => {
  let app = null;
  afterEach(() => { app?.dispose(); app = null; });
  async function run(mode) {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    let t = 0;
    app = createApp({ root, services: {
      storage: createMemoryStorage(), personalization: createPersonalizationStub({ todaysActivities: ['cheongbaek_flags'] }),
      getAudioContext: () => fakeAudioContext({ state: 'suspended' }), createProvider: (m) => createStimulusProvider({ loader, mode: m }),
      clock: { now: () => (t += 1) }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true,
      wait: (ms, signal) => new Promise((resolve, reject) => { signal?.addEventListener('abort', () => reject(signal.reason), { once: true }); }), // the problem waits forever
    } });
    app.start();
    if (mode === 'regular') {
      typeInto('#participant-code', 'P1'); q('.start').click();
      await until(() => q('input[name="preferred"]')); q('input[name="preferred"]').click(); q('.start-today').click();
    } else {
      q('.mode-toggle').click(); typeInto('#mode-code', { test: '0000', demo: '0001', check: '0002' }[mode]); q('.mode-confirm').click();
      if (mode === 'check') { await until(() => q('input[name="check-activity"]')); q('input[name="check-activity"][value="cheongbaek_flags"]').click(); q('.run-check').click(); }
      else { await until(() => q('.settings')); q('li[data-activity="cheongbaek_flags"] .sel').click(); q('.run-plan').click(); }
    }
    await until(() => q('.begin')); q('.begin').click();
    await until(() => q('.guide-ok'));
    return root;
  }
  const dotShown = () => { const d = q('.input-dot'); return Boolean(d) && !d.hidden; };

  for (const mode of ['regular', 'test', 'demo', 'check']) {
    it(`${mode}: no dot during the guide; the dot appears for a key press once the activity runs (next to the bar in test modes)`, async () => {
      await run(mode);
      window.dispatchEvent(key('keydown', 'Digit5')); window.dispatchEvent(key('keyup', 'Digit5'));
      expect(dotShown()).toBe(false); // guide screen: legacy showed the dot only in the activity phase
      q('.guide-ok').click();
      await until(() => q('.practice-ok') || q('.start-problem') || q('.status')); // activity running (its waits never end)
      await sleep(10);
      window.dispatchEvent(key('keydown', 'Digit2'));
      expect(dotShown()).toBe(true);
      await sleep(260); // the real 200 ms
      expect(dotShown()).toBe(false);
      expect(document.querySelector('.testbar button') !== null).toBe(mode !== 'regular'); // the bar is there in the test modes and the dot does not remove it
    });
  }
});
