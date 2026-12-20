// @vitest-environment jsdom
// The bottom bar (건너뛰기 / 기록 / 중단) of test, demo and check mode, the header 처음으로 button and the browser back button.
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
const until = async (fn, label = 'condition') => {
  for (const deadline = Date.now() + 8000; Date.now() < deadline;) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 0)); }
  throw new Error(`timed out waiting for ${label}`);
};
const q = (sel) => document.querySelector(sel);
const click = (sel) => q(sel).click();
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };

let root; let storage; let audioContext; let confirmAnswers; let confirmAsked; let currentApp = null;
function makeApp(over = {}) {
  currentApp?.dispose(); // the previous test's app must not keep listening to popstate
  root = document.createElement('div');
  document.body.replaceChildren(root);
  storage = createMemoryStorage();
  audioContext = fakeAudioContext({ state: 'suspended' });
  confirmAnswers = [];
  confirmAsked = [];
  const app = createApp({
    root,
    services: {
      storage, personalization: createPersonalizationStub({ todaysActivities: ['cheongbaek_flags'] }),
      getAudioContext: () => audioContext, createProvider: (mode) => createStimulusProvider({ loader, mode }),
      clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, wait: async () => {},
      confirm: (message) => { confirmAsked.push(message); return confirmAnswers.length ? confirmAnswers.shift() : true; }, ...over,
    },
  });
  app.start();
  currentApp = app;
  return app;
}
const enterCode = (code) => { click('.mode-toggle'); typeInto('#mode-code', code); click('.mode-confirm'); };
/** { skip, records, abort } = 'on' | 'off' (disabled) for the bar on the screen now, or null when there is no bar */
const bar = () => {
  const el = q('.testbar');
  if (!el || el.hidden || !el.querySelector('button')) return null;
  const st = (sel) => (el.querySelector(sel) ? (el.querySelector(sel).disabled ? 'off' : 'on') : 'missing');
  return { skip: st('.skip'), records: st('.records'), abort: st('.abort') };
};
const ALL_ON = { skip: 'on', records: 'on', abort: 'on' };
const NO_SKIP = { skip: 'off', records: 'on', abort: 'on' };

beforeEach(() => { vi.restoreAllMocks(); });

async function startCheongbaek(mode) {
  makeApp();
  enterCode({ test: '0000', demo: '0001' }[mode]);
  await until(() => q('.settings'), 'settings');
  q('li[data-activity="cheongbaek_flags"] .sel').click();
  typeInto('li[data-activity="cheongbaek_flags"] .blocks', '1');
  typeInto('li[data-activity="cheongbaek_flags"] .items', '3');
}

describe('the bar is on every screen after the start screen in test and demo mode', () => {
  for (const mode of ['test', 'demo']) {
    it(`${mode}: settings -> activity start -> guide -> block end -> rating -> daily -> results ready -> result card; skip works as "next step"`, async () => {
      makeApp();
      expect(bar()).toBeNull(); // start screen: no bar and no header
      expect(q('.app-header').hidden).toBe(true);
      enterCode({ test: '0000', demo: '0001' }[mode]);
      await until(() => q('.settings'));
      expect(bar()).toEqual(NO_SKIP); // settings: nothing to skip
      expect(q('.app-header').hidden).toBe(false);
      q('li[data-activity="cheongbaek_flags"] .sel').click();
      typeInto('li[data-activity="cheongbaek_flags"] .blocks', '1');
      typeInto('li[data-activity="cheongbaek_flags"] .items', '3');
      expect(bar()).toEqual(NO_SKIP);
      click('.run-plan');
      await until(() => q('.begin'));
      expect(bar()).toEqual(ALL_ON); // activity start
      click('.begin');
      await until(() => q('.guide-ok'));
      expect(bar()).toEqual(ALL_ON); // guide
      click('.skip'); // skip = advance the guide
      await until(() => q('.block-continue'));
      expect(bar()).toEqual(ALL_ON); // block end
      click('.skip');
      await until(() => q('.face'));
      expect(bar()).toEqual(ALL_ON); // participation rating
      click('.skip'); // skipped: no answer is stored
      await until(() => q('.daily-text'));
      expect(bar()).toEqual(ALL_ON); // daily evaluation
      click('.skip');
      await until(() => q('.results-open'));
      expect(bar()).toEqual(ALL_ON); // all done
      click('.skip');
      await until(() => q('.result-card'));
      expect(bar()).toEqual(NO_SKIP); // result card: skip disabled, records and abort stay
      const [rec] = await storage.getRecords({ kind: 'session' });
      expect(rec.data.evaluation).toBeUndefined();
      expect(rec.data.status).toBe('completed');
      click('.result-next');
      await until(() => q('.start'));
      expect(bar()).toBeNull(); // back at the start screen
    });
  }

  it('기록 opens the panel on any screen and 중단 saves a partial record', async () => {
    await startCheongbaek('test');
    click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    for (let i = 0; i < 12 && !q('.block-continue'); i += 1) { const el = q('.practice-ok') || q('.practice-done-ok'); if (el) el.click(); await new Promise((r) => setTimeout(r, 0)); }
    await until(() => q('.block-continue'));
    click('.records');
    await until(() => q('.records-overlay:not([hidden]) .records-view'), 'records panel');
    click('.records-close');
    expect(q('.records-overlay').hidden).toBe(true);
    click('.abort');
    await until(() => q('.home'), 'session end');
    const [rec] = await storage.getRecords({ kind: 'session' });
    expect(rec).toMatchObject({ partial: true });
    expect((await storage.getRecords({ kind: 'flow' }))[0].data.status).toBe('aborted');
  });

  it('the failure screen has the bar too (and shows a collapsible stack in test mode)', async () => {
    await startCheongbaek('test');
    audioContext.resume = async () => { throw new Error('no sound'); };
    click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.error-next'), 'failure screen');
    expect(bar()).toEqual(ALL_ON);
    expect(q('.error-detail')).not.toBeNull();
  });
});

describe('check mode: the same bar as test and demo (step 5 part 7: skip and 기록 are on in check mode too)', () => {
  it('중단 and 기록 are on on every screen; skip is on where there is something to skip', async () => {
    makeApp();
    enterCode('0002');
    await until(() => q('input[name="check-activity"]'));
    expect(bar()).toEqual(NO_SKIP); // picker: nothing to skip
    q('input[name="check-activity"][value="cheongbaek_flags"]').click();
    click('.run-check');
    await until(() => q('.begin'));
    expect(bar()).toEqual(ALL_ON);
    click('.begin');
    await until(() => q('.guide-ok'));
    expect(bar()).toEqual(ALL_ON);
    click('.abort');
    await until(() => q('.home')); // an abort never waits for the note step
  });
});

describe('regular mode never shows the bar', () => {
  it('no bar buttons on any regular screen; the 처음으로 header is there after the start screen', async () => {
    makeApp();
    typeInto('#participant-code', 'P1'); click('.start');
    await until(() => q('input[name="preferred"]'));
    expect(q('.skip')).toBeNull();
    expect(q('.records')).toBeNull();
    expect(q('.abort')).toBeNull();
    expect(q('.testbar').hidden).toBe(true);
    expect(q('.app-header').hidden).toBe(false);
    q('input[name="preferred"]').click(); click('.start-today');
    await until(() => q('.begin'));
    expect(q('.testbar').querySelector('button')).toBeNull();
    click('.begin');
    await until(() => q('.guide-ok'));
    expect(q('.testbar').querySelector('button')).toBeNull();
    expect(root.classList.contains('has-testbar')).toBe(false);
  });
});

describe('bar buttons do not steal the keyboard', () => {
  it('tabindex -1, and a mouse press does not move focus (mousedown is cancelled)', async () => {
    await startCheongbaek('test');
    for (const sel of ['.skip', '.records', '.abort']) {
      const b = q(sel);
      expect(b.getAttribute('tabindex')).toBe('-1');
      const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      b.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
    }
    expect(q('.go-start').getAttribute('tabindex')).toBe('-1');
  });
});

describe('처음으로 (header) and the browser back button', () => {
  it('without a running flow it goes straight to the start screen', async () => {
    makeApp();
    typeInto('#participant-code', 'P1'); click('.start');
    await until(() => q('input[name="preferred"]'));
    click('.go-start');
    await until(() => q('#participant-code'));
    expect(confirmAsked).toEqual([]);
  });

  it('while an activity runs it asks first; "no" stays; "yes" ends the session and returns to the start screen', async () => {
    await startCheongbaek('test');
    click('.run-plan');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok'));
    confirmAnswers.push(false);
    click('.go-start');
    await Promise.resolve();
    expect(confirmAsked).toHaveLength(1);
    expect(q('.guide-ok')).not.toBeNull(); // still there
    confirmAnswers.push(true);
    click('.go-start');
    await until(() => q('#participant-code'), 'start screen');
    expect(bar()).toBeNull();
    const [rec] = await storage.getRecords({ kind: 'session' });
    expect(rec).toMatchObject({ partial: true }); // a mode that allows aborting keeps the partial record
    expect((await storage.getRecords({ kind: 'flow' }))[0].data.status).toBe('aborted');
  });

  it('regular mode: 중단 ends the day, KEEPS the partial activity record, and the 오늘의 활동 screen then offers 이어서 하기', async () => {
    makeApp();
    typeInto('#participant-code', 'P1'); click('.start');
    await until(() => q('input[name="preferred"]'));
    q('input[name="preferred"]').click(); click('.start-today');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok'));
    expect(q('.go-start').hidden).toBe(true); expect(q('.abort-day').hidden).toBe(false);
    click('.abort-day');
    await until(() => q('.resume-today'), '이어서 하기');
    const sessions = await storage.getRecords({ kind: 'session' });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ partial: true, data: { status: 'aborted' } });
    expect(sessions[0].data.resumeState).toMatchObject({ version: 1, currentBlock: 0 }); // cut off in the guide: nothing but the guide had happened
    expect((await storage.getRecords({ kind: 'flow' }))[0].data).toMatchObject({ status: 'aborted', interruptedReason: 'user_abort', abortedBy: 'user' });
    expect(q('.abort-day').hidden).toBe(true); // not a day running any more
  });

  it('regular mode: 중단 asks first; "no" changes nothing', async () => {
    makeApp();
    typeInto('#participant-code', 'P1'); click('.start');
    await until(() => q('input[name="preferred"]'));
    q('input[name="preferred"]').click(); click('.start-today');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok'));
    confirmAnswers.push(false);
    click('.abort-day');
    await new Promise((r) => setTimeout(r, 20));
    expect(confirmAsked).toHaveLength(1);
    expect(q('.guide-ok')).not.toBeNull();
    expect(await storage.getRecords({ kind: 'session' })).toHaveLength(1); // only the checkpoint saved after the load, still in progress
    expect((await storage.getRecords({ kind: 'session' }))[0].data.status).toBe('in_progress');
  });

  it('browser back: an entry is pushed when the start screen is left; while the day runs back does NOTHING (no question, the entry is put back)', async () => {
    const pushed = vi.spyOn(window.history, 'pushState');
    makeApp();
    typeInto('#participant-code', 'P1'); click('.start');
    await until(() => q('input[name="preferred"]'));
    expect(pushed).toHaveBeenCalledTimes(1);
    q('input[name="preferred"]').click(); click('.start-today');
    await until(() => q('.begin')); click('.begin');
    await until(() => q('.guide-ok'));
    window.dispatchEvent(new PopStateEvent('popstate'));
    await Promise.resolve();
    expect(pushed).toHaveBeenCalledTimes(2); // the entry is back, so the next back is caught too
    expect(confirmAsked).toHaveLength(0);
    expect(q('.guide-ok')).not.toBeNull();
    window.dispatchEvent(new PopStateEvent('popstate'));
    await Promise.resolve();
    expect(pushed).toHaveBeenCalledTimes(3);
    expect(q('.guide-ok')).not.toBeNull();
  });
});
