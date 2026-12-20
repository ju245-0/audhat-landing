// @vitest-environment jsdom
// The participant's first screen "오늘의 활동" in its three states: all done / interrupted (이어서 하기) / normal (unchanged).
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { INTERRUPTED_REASON } from '../../src/flow/flowRecords.js';
import { fakeAudioContext } from '../activities/fakes.js';

const manifests = {};
const manifestOf = (folder) => (manifests[folder] ??= JSON.parse(readFileSync(`public/audio/${folder}/manifest.web.json`, 'utf-8')));
const loader = { loadManifest: async (f) => manifestOf(f), loadClip: async (f, id) => ({ id, buffer: { duration: 1 } }) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn) => { for (const d = Date.now() + 8000; Date.now() < d;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error('timeout'); };
const q = (s) => document.querySelector(s);
const NOW = () => new Date(2026, 11, 10, 12, 0, 0);
const DAY = '2026-12-10';
const TODAYS = ['cheongbaek_flags', 'instruction_key'];
const row = (order, activityId, status, sessionId = null) => ({ order, activityId, name: activityId, status, sessionId, participation: null, plannedBlocks: 1, plannedItemsPerBlock: 1 });
const dayRec = (id, status, plan, data = {}) => ({ id, userId: 'P1', activityId: 'daily_flow', sessionId: id, kind: 'flow', recordedAt: NOW().toISOString(), mode: 'regular',
  data: { status, startedAt: NOW().toISOString(), endedAt: null, mode: 'regular', day: DAY, plan, preference: { todays: TODAYS, chosen: TODAYS[0] }, dailyEvaluation: null, resultsViewedAt: null, ...data } });

describe('오늘의 활동: three states', () => {
  let app = null;
  afterEach(() => { app?.dispose(); app = null; });
  async function open(records = []) {
    const root = document.createElement('div'); document.body.replaceChildren(root);
    const storage = createMemoryStorage();
    for (const r of records) await storage.saveRecord(r);
    const personalization = createPersonalizationStub({ todaysActivities: TODAYS });
    app = createApp({ root, services: { storage, personalization, now: NOW, getAudioContext: () => fakeAudioContext({ state: 'suspended' }), createProvider: (m) => createStimulusProvider({ loader, mode: m }), clock: { now: () => 1 }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true, wait: () => new Promise(() => {}) } });
    app.start();
    const code = q('#participant-code'); code.value = 'P1'; code.dispatchEvent(new Event('input', { bubbles: true })); code.dispatchEvent(new Event('change', { bubbles: true }));
    q('.start').click();
    await until(() => q('.screen h2, .screen .resume-today, .screen .today-done'));
    return storage;
  }

  it('3 (normal): nothing started: the list, the choose-one line and 시작, exactly as before', async () => {
    await open();
    expect(q('h2').textContent).toBe('오늘의 활동');
    expect(document.querySelectorAll('input[name="preferred"]')).toHaveLength(2);
    expect(q('.start-today')).not.toBeNull();
    expect(q('.start-today').disabled).toBe(true);
    expect(q('h2').nextElementSibling.textContent).toBe('오늘 가장 마음에 드는 활동을 골라주세요.'); // directly under the title
    expect(q('.start-today').textContent).toBe('시작');
    expect(q('.tab-home')).toBeNull(); // 홈 now lives in the header, where 처음으로 would sit
    expect(q('.go-start').hidden).toBe(true); expect(q('.go-home').hidden).toBe(false); expect(q('.go-home').textContent).toBe('홈');
    expect(q('.go-start').nextElementSibling).toBe(q('.go-home')); // 홈 takes the place of 처음으로, with the same header button style
    expect(q('.go-home').className).toMatch(/go-home/); expect(getComputedStyle(q('.go-home')).display).not.toBe('none');
    expect(q('.resume-today')).toBeNull();
    expect(document.body.textContent).not.toContain('오늘 수행을 완료하였습니다.');
  });

  it('3 (normal): a deliberate exit earlier today (no interruptedReason) keeps the normal screen', async () => {
    await open([dayRec('F1', 'interrupted', [row(1, TODAYS[0], 'completed', 'S1'), row(2, TODAYS[1], 'aborted', 'S2')], { endedAt: NOW().toISOString() })]);
    expect(q('.start-today')).not.toBeNull();
    expect(q('.resume-today')).toBeNull();
  });

  it('1 (done): only the message; no cards, no choose-and-start, no 시작; 홈 (the way to the 결과 tab) stays', async () => {
    await open([dayRec('F1', 'completed', [row(1, TODAYS[0], 'completed', 'S1'), row(2, TODAYS[1], 'completed', 'S2')], { endedAt: NOW().toISOString() })]);
    expect(q('.today-done').textContent).toBe('오늘 수행을 완료하였습니다.');
    expect(document.querySelectorAll('input[name="preferred"]')).toHaveLength(0);
    expect(document.querySelectorAll('.card')).toHaveLength(0);
    expect(q('.start-today')).toBeNull();
    expect(q('.start-error')).toBeNull();
    expect(q('.resume-today')).toBeNull();
    expect(document.body.textContent).not.toContain('마음에 드는 활동');
    expect([...document.querySelectorAll('.screen button')].map((b) => b.textContent)).toEqual([]);
    expect(q('.go-start').hidden).toBe(true); expect(q('.go-home').hidden).toBe(false); expect(q('.go-back')).not.toBeNull(); expect(q('.logout')).not.toBeNull();
    q('.go-home').click(); // the home screen with its tabs (결과 opens only after the day is complete: that gate is unchanged)
    await until(() => q('.tab-today') && q('.tab-results, .tab-result'));
  });

  it('결과 탭 opens (regression: showResultsTab used foldRecords without importing it)', async () => {
    const errors = []; const onError = (e) => errors.push(e.message ?? String(e)); window.addEventListener('error', onError);
    const r = dayRec('F1', 'completed', [row(1, TODAYS[0], 'completed', 'S1')]); r.data.day = '2026-12-09';
    await open([r]);
    q('.go-home').click(); await until(() => q('.tab-results'));
    q('.tab-results').click(); await until(() => q('.results-screen'));
    window.removeEventListener('error', onError);
    expect(q('.results-screen')).not.toBeNull(); expect(errors).toEqual([]);
  });

  it('1 (done): a completed day of another day does not hide the list', async () => {
    const r = dayRec('F1', 'completed', [row(1, TODAYS[0], 'completed', 'S1')]); r.data.day = '2026-12-09';
    await open([r]);
    expect(q('.start-today')).not.toBeNull();
  });

  it('2 (interrupted): one 이어서 하기 button and the name of the activity; no list, no 시작, nothing else', async () => {
    await open([dayRec('F1', 'interrupted', [row(1, TODAYS[0], 'completed', 'S1'), row(2, TODAYS[1], 'aborted', 'S2')], { endedAt: NOW().toISOString(), interruptedReason: INTERRUPTED_REASON })]);
    expect(q('.resume-today').textContent).toBe('이어서 하기');
    expect([...document.querySelectorAll('.screen button')].map((b) => b.textContent)).toEqual(['이어서 하기']);
    expect(q('.resume-name').textContent).toContain('지시키 누르기');
    expect(document.querySelectorAll('input[name="preferred"]')).toHaveLength(0);
    expect(q('.start-today')).toBeNull();
    expect(q('h2')).toBeNull();
    expect(q('.go-start').hidden).toBe(true); expect(q('.go-home').hidden).toBe(true); // no extra buttons in the header either
    expect(document.body.textContent).not.toContain('마음에 드는 활동');
  });

  it('2 -> running: 이어서 하기 writes a NEW day record that continues the interrupted one, keeps the completed activity, and starts at the interrupted one', async () => {
    const storage = await open([dayRec('F1', 'interrupted', [row(1, TODAYS[0], 'completed', 'S1'), row(2, TODAYS[1], 'aborted', 'S2')], { endedAt: NOW().toISOString(), interruptedReason: INTERRUPTED_REASON })]);
    q('.resume-today').click();
    await until(() => !q('.resume-today') && q('.screen')?.textContent.includes('instruction_key')); // the start screen of the cut-off activity (the first one is not run again)
    const days = await storage.getRecords({ userId: 'P1', mode: 'regular', kind: 'flow' });
    expect(days).toHaveLength(2); // F1 stays as it was; the continued day is a new record
    expect(days.find((d) => d.id === 'F1').data.status).toBe('interrupted');
    const f2 = days.find((d) => d.id !== 'F1');
    expect(f2.data).toMatchObject({ status: 'in_progress', continues: 'F1', rootId: 'F1' });
    expect(f2.data.interruptedReason).toBeUndefined();
    expect(f2.data.plan.map((p) => p.status)).toEqual(['completed', 'pending']);
    expect(f2.data.plan[0].sessionId).toBe('S1');
    expect(f2.data.resumes).toHaveLength(1);
  });

  it('a tab that was closed mid-activity (day still in_progress with a session checkpoint) is recovered on opening the screen and shows 이어서 하기', async () => {
    await open([
      dayRec('F1', 'in_progress', [row(1, TODAYS[0], 'completed', 'S1'), row(2, TODAYS[1], 'pending')], { heartbeatAt: '2026-12-10T00:00:00.000Z' }),
      { id: 'rec-S2', userId: 'P1', activityId: TODAYS[1], sessionId: 'S2', kind: 'session', recordedAt: NOW().toISOString(), mode: 'regular', data: { status: 'in_progress', flow: { dailySessionId: 'F1', order: 2 } } },
    ]);
    expect(q('.resume-today')).not.toBeNull();
    expect(q('.start-today')).toBeNull();
  });
});
