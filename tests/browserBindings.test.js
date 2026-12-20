// @vitest-environment jsdom
// The production DEFAULT dependencies (no injected fakes) must work the way a real browser calls them: browser APIs are "bound" to their
// owner, so calling them with another `this` throws TypeError("Illegal invocation"). Here the globals are replaced by strict versions.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { abortableWait, createClock } from '../src/activities/framework/clock.js';
import { measureTimerResolution } from '../src/activities/framework/recorder.js';
import { createAudioPlayback, createKeyCapture, watchInterruptions } from '../src/activities/framework/index.js';
import { createAudioLoader } from '../src/audio/index.js';
import { downloadJson } from '../src/storage/index.js';
import { ACTIVITIES } from '../src/activities.js';
import { createApp } from '../src/ui/app.js';
import { createPersonalizationStub } from '../src/modes/personalization.js';
import { createMemoryStorage } from '../src/storage/index.js';
import { createStimulusProvider } from '../src/stimuli/provider.js';
import { fakeAudioContext, strict, strictGlobalFn, strictPerformance } from './activities/fakes.js';

afterEach(() => { vi.unstubAllGlobals(); });

const strictTimers = () => {
  const live = new Map();
  let next = 1;
  vi.stubGlobal('setTimeout', strictGlobalFn((fn, ms) => { const id = next++; live.set(id, globalThis.setImmediate(() => { live.delete(id); fn(); })); return id; }));
  vi.stubGlobal('clearTimeout', strictGlobalFn((id) => { clearImmediate(live.get(id)); live.delete(id); }));
  return live;
};

describe('strict fakes behave like the browser', () => {
  it('a strict global function refuses a foreign this; a strict method refuses to be detached', () => {
    const t = strictGlobalFn(() => 1);
    expect(t()).toBe(1);
    expect(() => ({ t }).t()).toThrow(/Illegal invocation/);
    const owner = {}; owner.m = strict(owner, () => 2);
    expect(owner.m()).toBe(2);
    const { m } = owner;
    expect(() => m()).toThrow(/Illegal invocation/);
    expect(() => strictPerformance().now.call({})).toThrow(/Illegal invocation/);
  });
});

describe('default dependencies are bound correctly', () => {
  it('abortableWait with its DEFAULT timers (the Chrome bug: { set: setTimeout } called as timers.set)', async () => {
    const live = strictTimers();
    await expect(abortableWait(5)).resolves.toBeUndefined();
    const ac = new AbortController();
    const waiting = abortableWait(60000, ac.signal);
    ac.abort(new Error('stop'));
    await expect(waiting).rejects.toThrow('stop');
    expect(live.size).toBe(0); // the timer was cleared through clearTimeout, bound correctly
  });

  it('createClock() and measureTimerResolution() defaults read performance.now bound to performance', () => {
    let t = 0;
    vi.stubGlobal('performance', strictPerformance(() => (t += 0.1)));
    const clock = createClock();
    expect(clock.now()).toBeCloseTo(0.1);
    const { now } = clock; // detaching the clock's function is safe because it is an arrow
    expect(now()).toBeCloseTo(0.2);
    expect(measureTimerResolution(undefined, 50)).toBeGreaterThan(0);
  });

  it('createAudioLoader() default fetch is bound to globalThis', async () => {
    const calls = [];
    vi.stubGlobal('fetch', strictGlobalFn(async (url) => { calls.push(String(url)); return { ok: true, status: 200, json: async () => ({ manifestVersion: 1, stimulusSetVersion: 'x', provisional: true, activityId: 'voice_reaction', clips: [] }), arrayBuffer: async () => new ArrayBuffer(0) }; }));
    const loader = createAudioLoader({ audioContext: fakeAudioContext() });
    await loader.loadManifest('voice_reaction');
    expect(calls[0]).toMatch(/voice_reaction\/manifest\.web\.json$/);
  });

  it('createAudioPlayback with a strict AudioContext: unlock, schedule, stop, env', async () => {
    const ctx = fakeAudioContext({ state: 'suspended' });
    const audio = createAudioPlayback({ audioContext: ctx });
    await audio.unlock();
    audio.playAt({ duration: 1 }, audio.now() + 0.1);
    audio.beepAt(audio.now() + 0.1);
    expect(audio.ctxToPerfMs(10.5)).toBe(5500);
    expect(audio.env().contextState).toBe('running');
    audio.stopAll();
  });

  it('keyboard capture and interruption watching use the real jsdom window / document (jsdom also throws on detached calls)', () => {
    const keys = [];
    const cap = createKeyCapture({ onKey: (k) => keys.push(k.key) });
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit5' }));
    cap.stop();
    expect(keys).toEqual(['t']);
    const seen = [];
    const w = watchInterruptions({ onInterrupt: (r) => seen.push(r) });
    window.dispatchEvent(new Event('blur'));
    w.stop();
    expect(seen).toEqual(['blur']);
  });

  it('downloadJson default setTimeout / URL work through the globals', async () => {
    strictTimers();
    const urlApi = { revokeObjectURL: () => {} };
    urlApi.createObjectURL = strict(urlApi, () => 'blob:x');
    expect(downloadJson('{}', 'a.json', { URL: urlApi, document })).toBe('a.json');
  });
});

describe('the whole app with the PRODUCTION defaults (no injected wait / clock) on strict globals', () => {
  it('cheongbaek in test mode starts the first block after the guide (no practice): nothing fails with "Illegal invocation"', async () => {
    strictTimers();
    let t = 1000;
    vi.stubGlobal('performance', strictPerformance(() => (t += 40)));
    const { readFileSync } = await import('node:fs');
    const manifest = (folder) => JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8'));
    const loader = { loadManifest: async (f) => manifest(f), loadClip: async (f, id) => ({ id, buffer: { duration: (manifest(f).clips.find((c) => c.id === id).duration_ms ?? 1000) / 1000 } }) };
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const storage = createMemoryStorage();
    const audioContext = fakeAudioContext({ state: 'suspended' });
    const app = createApp({
      root,
      services: {
        storage, personalization: createPersonalizationStub(), getAudioContext: () => audioContext,
        createProvider: (mode) => createStimulusProvider({ loader, mode }), clock: createClock(), win: window, doc: document, activities: ACTIVITIES, confirm: () => true,
      },
    });
    app.start();
    const q = (sel) => document.querySelector(sel);
    const until = async (fn, label) => { for (const deadline = Date.now() + 8000; Date.now() < deadline;) { const v = fn(); if (v) return v; await new Promise((r) => setImmediate(r)); } throw new Error(`timed out waiting for ${label}`); };
    q('.mode-toggle').click();
    q('#mode-code').value = '0000'; q('.mode-confirm').click();
    await until(() => q('.settings'), 'settings');
    q('li[data-activity="cheongbaek_flags"] .sel').click();
    const blocks = q('li[data-activity="cheongbaek_flags"] .blocks'); blocks.value = '1'; blocks.dispatchEvent(new Event('change', { bubbles: true }));
    const items = q('li[data-activity="cheongbaek_flags"] .items'); items.value = '2'; items.dispatchEvent(new Event('change', { bubbles: true }));
    q('.run-plan').click();
    await until(() => q('.begin'), 'start screen');
    q('.begin').click();
    await until(() => q('.guide-ok') || q('.error-next'), 'guide');
    expect(q('.error-next'), q('.error-detail')?.textContent).toBeNull();
    q('.guide-ok').click();
    await until(() => audioContext.started.length > 0 || q('.error-next'), 'first block sound');
    expect(q('.error-next'), q('.error-detail')?.textContent).toBeNull();
    expect(audioContext.started.length).toBeGreaterThan(0); // sounds were scheduled through the strict AudioContext
    app.dispose();
  });
});
