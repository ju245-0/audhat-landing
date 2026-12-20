// @vitest-environment jsdom
// M5 of the resume bundle, through the screens (regular mode, fake audio, instant waits): the 중단 button is the way out of every screen of the day,
// it keeps what was recorded, and 이어서 하기 continues from the interrupted block with the same items.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { foldDays, supersededSessionIds } from '../../src/flow/resume.js';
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

let app = null; let storage; let asked;
afterEach(() => { app?.dispose(); app = null; vi.restoreAllMocks(); });
function makeApp(activity = 'cheongbaek_flags') {
  const root = document.createElement('div'); document.body.replaceChildren(root);
  storage = createMemoryStorage(); asked = [];
  app = createApp({ root, services: {
    storage, designerPreset: null, personalization: createPersonalizationStub({ todaysActivities: [activity] }), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
    createProvider: (mode) => createStimulusProvider({ loader, mode }), clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, wait: async () => {}, confirm: (m) => { asked.push(m); return true; },
  } });
  app.start();
}
const sessions = () => storage.getRecords({ kind: 'session' });
const days = () => storage.getRecords({ kind: 'flow' });
const blockEnd = async (n) => { await until(() => q('.block-continue') && !q('.block-continue').disabled && q('.block-count').textContent === `${n} / 4`, `block ${n} end`); };
const passPractice = async () => {
  for (let i = 0; i < 12; i += 1) {
    const el = await until(() => q('.practice-ok') || q('.practice-done-ok') || q('.block-continue') || q('.face'), 'practice screens');
    if (el.classList.contains('block-continue') || el.classList.contains('face')) return;
    el.click(); await new Promise((r) => setTimeout(r, 0));
  }
};
const startDay = async () => {
  typeInto('#participant-code', 'P1'); click('.start');
  await until(() => q('input[name="preferred"]')); q('input[name="preferred"]').click(); click('.start-today');
  await until(() => q('.begin'), 'activity start');
};
/** the way out must be there and enabled on this screen, and 처음으로 must not be */
const exitIsThere = (log, name) => {
  expect(q('.abort-day'), name).not.toBeNull();
  expect(q('.abort-day').hidden, name).toBe(false); expect(q('.abort-day').disabled, name).toBe(false);
  expect(q('.go-start').hidden, name).toBe(true);
  log.push(name);
};

describe('중단 and 이어서 하기 through the screens', () => {
  it('cut off at the end of block 2: the partial record is kept, 이어서 하기 skips the practice and blocks 1-2, runs blocks 3-4 with the same seed, and the day ends completed', async () => {
    makeApp();
    await startDay();
    click('.begin'); await until(() => q('.guide-ok')); click('.guide-ok');
    await passPractice();
    await blockEnd(1); click('.block-continue');
    await blockEnd(2);
    click('.abort-day'); // 활동 중단 on the block-end screen of block 2
    await until(() => q('.resume-today'), '이어서 하기');
    expect(asked).toHaveLength(1);
    const cutSessions = await sessions();
    expect(cutSessions).toHaveLength(1);
    const s1 = cutSessions[0];
    expect(s1).toMatchObject({ partial: true, data: { status: 'aborted' } });
    expect(s1.data.resumeState).toMatchObject({ blocksCompleted: 2, blockCount: 4, currentBlock: 0 });
    expect(s1.data.volume).toMatchObject({ blocks: 4 });
    const f1 = (await days())[0];
    expect(f1.data).toMatchObject({ status: 'aborted', interruptedReason: 'user_abort' });
    expect(q('.resume-name').textContent).toContain('청기백기');

    click('.resume-today');
    await until(() => q('.begin'), 'start screen of the continued activity'); click('.begin');
    await until(() => q('.guide-ok')); click('.guide-ok');
    await blockEnd(3); // straight to block 3: no practice screens, blocks 1-2 are not played again
    expect(q('.practice-ok')).toBeNull();
    click('.block-continue');
    await until(() => q('.block-continue') && q('.block-count').textContent === '4 / 4' && !q('.block-continue').disabled, 'last block end'); click('.block-continue');
    await until(() => q('.face')); q('.face[data-value="4"]').click(); click('.participation-next');
    await until(() => q('.daily-text')); typeInto('.daily-text', 'ok'); click('.daily-submit');
    await until(() => q('.results-open') || q('.today-summary'), 'end'); if (q('.results-open')) { click('.results-open'); await until(() => q('.result-next')); click('.result-next'); }
    await until(() => q('.today-summary'), 'home screen');

    const all = await sessions();
    expect(all).toHaveLength(2);
    const s2 = all.find((r) => r.sessionId !== s1.sessionId);
    expect(s2.data.status).toBe('completed');
    expect(s2.data.resume).toMatchObject({ of: s1.sessionId, fromBlock: 3, reason: 'user_abort' });
    expect(s2.data.resume.fallback).toBeUndefined();
    expect(s2.data.sessionSeed).toBe(s1.data.sessionSeed); // the same items
    const trials = s2.data.raw.filter((r) => r.type === 'trial').map((r) => r.trialId);
    expect(new Set(trials).size).toBe(trials.length); // no problem twice
    expect(s2.data.presented.slice(0, s1.data.presented.length).map((p) => p.clipId)).toEqual(s1.data.presented.map((p) => p.clipId)); // blocks 1-2 + practice are the copy of S1
    expect(s2.data.units.slice(0, s1.data.units.length)).toEqual(s1.data.units);
    expect([...supersededSessionIds(all)]).toEqual([s1.sessionId]);
    const dayRecords = await days();
    expect(dayRecords).toHaveLength(2);
    expect(dayRecords.find((d) => d.id === f1.id).data.status).toBe('aborted'); // F1 stays as it was
    const f2 = dayRecords.find((d) => d.id !== f1.id);
    expect(f2.data).toMatchObject({ status: 'completed', continues: f1.id, rootId: f1.id });
    expect(s2.data.flow.dailySessionId).toBe(f1.id); // the sessions of the whole day point at the first day record
    const folded = foldDays(dayRecords);
    expect(folded).toHaveLength(1); expect(folded[0].data.status).toBe('completed');
  });

  it('a way out on EVERY screen from the first activity start screen to the end of the day: 중단 is there and enabled, 처음으로 is not (no dead end)', async () => {
    makeApp();
    await startDay();
    const log = [];
    exitIsThere(log, 'activity start screen');
    click('.begin'); await until(() => q('.guide-ok'));
    exitIsThere(log, 'guide screen');
    click('.guide-ok');
    const practice = await until(() => q('.practice-ok') || q('.practice-done-ok') || q('.start-problem') || q('.block-continue') || q('.face'), 'first practice screen');
    if (practice) exitIsThere(log, 'practice screen');
    await passPractice();
    for (let n = 1; n <= 4; n += 1) {
      await blockEnd(n);
      exitIsThere(log, `block ${n} end screen`);
      click('.block-continue');
    }
    await until(() => q('.face'), 'participation');
    exitIsThere(log, 'participation question');
    q('.face[data-value="3"]').click(); click('.participation-next');
    await until(() => q('.daily-text'), 'daily evaluation');
    exitIsThere(log, 'daily evaluation');
    typeInto('.daily-text', 'x'); click('.daily-submit');
    await until(() => q('.results-open') || q('.today-summary'), 'results ready');
    if (q('.results-open')) {
      exitIsThere(log, 'results ready screen');
      click('.results-open'); await until(() => q('.result-next'), 'results');
      exitIsThere(log, 'result cards screen');
      click('.result-next');
    }
    await until(() => q('.today-summary'), 'home screen');
    expect(log.length).toBeGreaterThanOrEqual(9);
    expect(q('.abort-day')?.hidden ?? true).toBe(true); // the day is over
  });

  it('cut off at the participation question: every block is kept; 이어서 하기 runs no block and asks the question again, then the day goes on', async () => {
    makeApp();
    await startDay();
    click('.begin'); await until(() => q('.guide-ok')); click('.guide-ok');
    await passPractice();
    for (let n = 1; n <= 4; n += 1) { await blockEnd(n); click('.block-continue'); }
    await until(() => q('.face'), 'participation');
    click('.abort-day');
    await until(() => q('.resume-today'), '이어서 하기');
    const [s1] = await sessions();
    expect(s1.data.status).toBe('aborted');
    expect(s1.data.resumeState).toMatchObject({ blocksCompleted: 4, blockCount: 4 });
    click('.resume-today');
    await until(() => q('.begin')); click('.begin'); await until(() => q('.guide-ok')); click('.guide-ok');
    await until(() => q('.face'), 'participation again');
    expect(q('.block-continue')).toBeNull();
    q('.face[data-value="5"]').click(); click('.participation-next');
    await until(() => q('.daily-text'), 'daily evaluation');
    const all = await sessions();
    expect(all).toHaveLength(2);
    expect(all.find((r) => r.sessionId !== s1.sessionId).data.resume).toMatchObject({ of: s1.sessionId, fromBlock: 5 });
  });

  it('cut off at the daily evaluation: every activity is done, 이어서 하기 goes straight to the evaluation (no activity runs again) and completes the day', async () => {
    makeApp();
    await startDay();
    click('.begin'); await until(() => q('.guide-ok')); click('.guide-ok');
    await passPractice();
    for (let n = 1; n <= 4; n += 1) { await blockEnd(n); click('.block-continue'); }
    await until(() => q('.face')); q('.face[data-value="2"]').click(); click('.participation-next');
    await until(() => q('.daily-text'), 'daily evaluation');
    click('.abort-day');
    await until(() => q('.resume-today'), '이어서 하기');
    expect(q('.resume-name').textContent).toBe('하루를 마무리해요.');
    expect((await days())[0].data.status).toBe('interrupted');
    click('.resume-today');
    await until(() => q('.daily-text'), 'daily evaluation again');
    expect(q('.begin')).toBeNull(); // no activity start screen
    typeInto('.daily-text', 'fertig'); click('.daily-submit');
    await until(() => q('.results-open') || q('.today-summary'), 'end');
    const dayRecords = await days();
    expect(dayRecords.find((d) => d.data.continues).data).toMatchObject({ status: 'completed', dailyEvaluation: { text: 'fertig' } });
    expect(await sessions()).toHaveLength(1); // no new session
  });

  it('an exit on the result screens keeps the day completed (it is not turned into an interrupted one)', async () => {
    makeApp();
    await startDay();
    click('.begin'); await until(() => q('.guide-ok')); click('.guide-ok');
    await passPractice();
    for (let n = 1; n <= 4; n += 1) { await blockEnd(n); click('.block-continue'); }
    await until(() => q('.face')); q('.face[data-value="2"]').click(); click('.participation-next');
    await until(() => q('.daily-text')); typeInto('.daily-text', 'x'); click('.daily-submit');
    await until(() => q('.results-open') || q('.today-summary'), 'results ready');
    expect(q('.results-open')).not.toBeNull();
    click('.abort-day');
    await until(() => q('.today-summary') || q('.tab-today'), 'left');
    expect((await days())[0].data.status).toBe('completed');
  });

  it('an old cut-off record that cannot be continued (no resumeState): the activity starts over as a NEW record, without any practice, and the cut-off one is replaced as a whole', async () => {
    makeApp();
    await startDay();
    click('.begin'); await until(() => q('.guide-ok')); click('.guide-ok');
    await passPractice();
    await blockEnd(1);
    click('.abort-day');
    await until(() => q('.resume-today'), '이어서 하기');
    const [s1] = await sessions();
    const { resumeState, ...rest } = s1.data; void resumeState;
    await storage.saveRecord({ ...s1, data: rest }); // as if it were recorded before this rule existed
    click('.resume-today');
    await until(() => q('.begin')); click('.begin'); await until(() => q('.guide-ok')); click('.guide-ok');
    await passPractice();
    for (let n = 1; n <= 4; n += 1) { await blockEnd(n); click('.block-continue'); }
    await until(() => q('.face')); q('.face[data-value="3"]').click(); click('.participation-next');
    await until(() => q('.daily-text'), 'daily evaluation');
    const all = await sessions();
    const s2 = all.find((r) => r.sessionId !== s1.sessionId);
    expect(s2.data.resume).toMatchObject({ of: s1.sessionId, fallback: 'no_resume_state', fromBlock: 1 });
    expect(s2.data.units.filter((u) => !u.practice).length).toBeGreaterThan(s1.data.units.filter((u) => !u.practice).length);
    expect([...supersededSessionIds(all)]).toEqual([s1.sessionId]);
  });

  it('the top row during the day: ← 이전 화면 (disabled), 로그아웃, and 「활동 중단」 right next to 로그아웃; the old 「중단」 is gone; same look as 로그아웃', async () => {
    makeApp();
    await startDay();
    const header = q('.app-header');
    const shown = [...header.querySelectorAll('button')].filter((b) => !b.hidden);
    // (this test app starts without a login, so 로그아웃 is hidden here; the order in the row is fixed by the DOM)
    expect(shown.map((b) => b.textContent)).toEqual(['← 이전 화면', '활동 중단']);
    expect([...header.querySelectorAll('button')].map((b) => b.textContent).slice(-2)).toEqual(['로그아웃', '활동 중단']);
    expect(q('.logout').nextElementSibling).toBe(q('.abort-day'));
    expect(q('.abort-day').textContent).toBe('활동 중단');
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === '중단' && !b.closest('.testbar'))).toBe(false);
    expect(q('.go-back').disabled).toBe(true); // ← 이전 화면 cannot be used to leave the day
    expect(q('.go-start').hidden).toBe(true);
    expect(q('.abort-day').className).toBe('abort-day'); // no extra class: no new colour, emphasis or icon; the CSS gives it the look of 로그아웃
    expect(q('.abort-day').querySelector('svg, img')).toBeNull();
    click('.abort-day');
    expect(asked[0]).toContain('활동 중단');
  });

  for (const [activity, label] of [['instruction_key', '지시키 누르기'], ['song_word', '노래 속 단어 찾기']]) {
    it(`keyboard safety (${label}): Space / Enter never press 활동 중단 during the activity, and it never has the focus by itself`, async () => {
      makeApp(activity);
      await startDay();
      // between screens (nothing runs yet) an explicit keyboard activation is allowed
      const free = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }); q('.abort-day').dispatchEvent(free);
      expect(free.defaultPrevented).toBe(false);
      click('.begin'); await until(() => q('.guide-ok'), 'guide');
      expect(document.activeElement).not.toBe(q('.abort-day'));
      click('.guide-ok');
      await new Promise((r) => setTimeout(r, 30)); // the first trial / practice is running
      expect(document.activeElement).not.toBe(q('.abort-day'));
      const press = (target, type, key, code) => { const e = new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true }); target.dispatchEvent(e); return e; };
      for (const [key, code] of [[' ', 'Space'], ['Enter', 'Enter'], ['Enter', 'NumpadEnter']]) {
        press(window, 'keydown', key, code); press(window, 'keyup', key, code); // the participant answers
        q('.abort-day').focus(); // even if the focus were there (a deliberate Tab), a response key must not press it
        expect(press(q('.abort-day'), 'keydown', key, code).defaultPrevented, `${code} keydown`).toBe(true);
        expect(press(q('.abort-day'), 'keyup', key, code).defaultPrevented, `${code} keyup`).toBe(true);
        q('.abort-day').blur();
      }
      await new Promise((r) => setTimeout(r, 20));
      expect(asked).toHaveLength(0); // no confirmation was opened
      expect(q('.resume-today')).toBeNull();
      expect(q('.abort-day').hidden).toBe(false); // the day still runs
      // a new activity screen drops a focus that is left on the button
      q('.abort-day').focus(); expect(document.activeElement).toBe(q('.abort-day'));
    });
  }
});
