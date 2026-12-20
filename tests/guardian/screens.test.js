// @vitest-environment jsdom
// 보호자 screen: draws ONLY the /guardian/results payload; one request, GET only; 요약 / 상세 (세션 기록 only) / 추이; plain outcome words; no tag column, no 가중치 wording, no memo.
import { afterEach, describe, expect, it } from 'vitest';
import { createGuardianScreens, dayStates } from '../../src/guardian/screens.js';
import { h, mount } from '../../src/ui/dom.js';
import { ACTIVITY_NAMES } from '../../src/designer/dictionary.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out: ${label}`); };
const q = (s) => document.querySelector(s); const qa = (s) => [...document.querySelectorAll(s)];
const click = async (s, i = 0) => { qa(s)[i].click(); await sleep(0); };
const EL = ['selective', 'sustained', 'switching', 'inhibition', 'working_memory'];
const day = (id, d, extra = {}) => ({ id, day: d, state: 'done', plan: [{ order: 1, activityId: 'recall_answer', done: true, resumed: false, participation: 4 }], evaluationText: '재미있었어요',
  scores: { recall_answer: 80 }, rt: { recall_answer: 1200 }, elements: Object.fromEntries(EL.map((e) => [e, null])),
  activities: [{ activityId: 'recall_answer', order: 1, completed: true, score: 80, elements: {}, rtMedianMs: 1200, counts: { right: 1, wrong: 1, late: 0, none: 1 },
    trials: [{ n: 1, group: 'S03', input: '태오', expected: '태오', outcome: 'right', rtMs: 1000 }, { n: 2, group: 'S03', input: '민수', expected: '태오', outcome: 'wrong', rtMs: 900 }, { n: 3, group: 'S03', input: '-', expected: '태오', outcome: 'none', rtMs: null }] }], ...extra });
let root; const calls = [];
const api = (body, ok = true) => ({ get: async (p) => { calls.push(`GET ${p}`); return { status: ok ? 200 : 500, ok, body }; }, post: async (p) => { calls.push(`POST ${p}`); return { status: 403, ok: false, body: {} }; } });
afterEach(() => { root?.remove(); root = null; calls.length = 0; });
async function open(a) {
  root = document.createElement('div'); document.body.append(root);
  await createGuardianScreens({ frame: (...c) => mount(root, h('main', { class: 'wrap' }, ...c)), api: a, now: () => '2026-12-03T03:00:00.000Z' }).show();
}
const DATA = { subject: { code: 'C-0001' }, activityIds: Object.keys(ACTIVITY_NAMES), days: [day('a', '2026-12-01'), day('b', '2026-12-02', { state: 'resumed' })] };

describe('guardian screen', () => {
  it('요약: participation bar, counts, final scores, 반응시간, 하루 평가; tabs 요약 / 상세 / 추이; a 날짜 선택; no account select, memo or back button', async () => {
    await open(api(DATA));
    expect(qa('.top-tab').map((b) => b.textContent)).toEqual(['요약', '상세', '추이']); expect(q('.cx-day-select')).toBeTruthy(); expect(q('.cx-account-select')).toBeNull(); expect(q('.back')).toBeNull();
    expect(q('.cx-seg[data-day="2026-12-02"]').getAttribute('data-status')).toBe('resumed'); expect(q('.cx-seg[data-day="2026-12-03"]').getAttribute('data-status')).toBe('none');
    expect(q('.cx-scores').textContent).toContain('80점'); expect(q('.cx-elements').textContent).toContain('기록 없음'); expect(q('.cx-ms').textContent).toContain('1200 ms'); expect(q('.cx-answers').textContent).toContain('재미있었어요');
  });
  it('상세: 세션 기록 only: outcome shape + word per trial, no tag column, no 결과 / 비교 tabs, no exclusion control or memo', async () => {
    await open(api(DATA)); await click('.top-detail');
    expect(qa('.right-tab, .frame-right-tabs').length).toBe(0);
    expect(qa('table.raw-trials thead th').map((t) => t.textContent)).toEqual(['번호', '내가 한 것', '맞는 답', '결과', '반응시간(ms)']);
    expect(qa('[data-outcome]').map((b) => b.getAttribute('data-outcome'))).toEqual(['right', 'wrong', 'none']); expect(q('[data-outcome="right"]').textContent).toBe('● 맞음'); expect(q('[data-outcome="none"]').textContent).toBe('□ 없음');
    expect(qa('.marker-legend li').length).toBe(4); expect(q('.drawing-summary').textContent).toContain('● 맞음 1');
    expect(document.body.textContent).not.toMatch(/상담가 메모|제외|판정|가중치|COR|OMI/);
    q('.cx-day-select').value = 'a'; q('.cx-day-select').dispatchEvent(new Event('change')); await sleep(0); expect(q('.frame-session-head').textContent).toContain('2026-12-01');
  });
  it('추이: score, element and reaction-time charts with 표로 보기; neutral 기록 없음; no method note, no 가중치 wording', async () => {
    await open(api(DATA)); await click('.top-trend');
    expect(qa('.frame-trend-block h3').map((t) => t.textContent)).toEqual(['활동별 점수', '청각 요소별 점수', '반응시간(ms) · 활동마다 그날의 중앙값']);
    expect(qa('svg.chart-trend').length).toBe(2); expect(q('.frame-trend-block:nth-child(2) .empty').textContent).toBe('기록 없음'); expect(qa('.chart-table-toggle').length).toBe(2);
    expect(document.body.textContent).not.toMatch(/가중치|가중평균|연결 비율|판정/);
  });
  it('only ONE request (GET /guardian/results), no POST; an error shows a message with a retry; nothing linked / no records say so', async () => {
    await open(api(DATA)); await click('.top-trend'); await click('.top-detail'); expect(calls).toEqual(['GET /guardian/results']);
    root.remove(); await open(api({ message: 'x' }, false)); expect(q('.error-fact')).toBeTruthy(); expect(q('.retry')).toBeTruthy();
    root.remove(); await open(api({ subject: null, activityIds: [], days: [] })); expect(q('.empty').textContent).toContain('아직 볼 수 없어요');
    root.remove(); await open(api({ subject: { code: 'C-0001' }, activityIds: [], days: [] })); expect(q('.empty').textContent).toContain('아직 기록된 활동이 없어요');
  });
  it('dayStates: any finished record makes the day finished; an unfinished one besides makes it 중단 후 완료', () => {
    expect([...dayStates([{ day: 'd', state: 'aborted' }, { day: 'e', state: 'done' }, { day: 'e', state: 'aborted' }, { day: 'f', state: 'aborted' }])]).toEqual([['d', 'aborted'], ['e', 'resumed'], ['f', 'aborted']]);
  });
});
