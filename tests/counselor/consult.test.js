// @vitest-environment jsdom
// Counselor redesign: list, Brief Report, Today Memo (autosave, append-only), 날짜 선택 text. Fake server API, fictional names only.
import { afterEach, describe, expect, it } from 'vitest';
import preset from '../../src/config/designerPreset.json';
import { createServerCounselorData } from '../../src/counselor/serverData.js';
import { createCounselorModule } from '../../src/counselor/consult/screens.js';
import { MAIN_ELEMENT_IDS } from '../../src/designer/allocation.js';
import * as M from '../../src/counselor/consult/model.js';
import { h, mount } from '../../src/ui/dom.js';

const NOW = '2026-12-03T03:00:00.000Z'; // 2026-12-03 12:00 KST
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out: ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
const unit = (i, t, rt = 500) => ({ id: `t${i}:1`, tags: [t], measures: t === 'COR' ? { rt_ms: rt } : {}, attrs: { trialId: `t${i}` } });
const sess = (id, at, activityId) => ({ id, userId: 'S-0001', activityId, sessionId: id, kind: 'session', recordedAt: at, mode: 'regular', partial: false, completedTrials: 4, data: { status: 'completed', units: ['COR', 'COR', 'OMI', 'COR'].map((t, i) => unit(i, t, 400 + i * 10)), raw: [], presented: [], settings: {}, flow: { dailySessionId: `F-${id}`, order: 1 } } });
const flow = (s, status, extra = {}) => ({ id: `F-${s.id}`, userId: 'S-0001', activityId: 'daily_flow', sessionId: `F-${s.id}`, kind: 'flow', mode: 'regular', recordedAt: s.recordedAt, data: { status, startedAt: s.recordedAt, endedAt: new Date(Date.parse(s.recordedAt) + 18 * 60000).toISOString(), plan: [{ order: 1, activityId: s.activityId, name: '활동', status: status === 'completed' ? 'completed' : 'aborted', participation: 4 }], dailyEvaluation: { text: '재미있었어요' }, ...extra } });
const A = sess('a', '2026-11-29T01:00:00.000Z', 'cheongbaek_flags'); const B = sess('b', '2026-11-30T01:51:00.000Z', 'voice_reaction');
const RECORDS = [flow(A, 'completed'), A, flow(B, 'interrupted'), B];
const SUBJ = [
  { code: 'S-0001', recordCount: 4, lastRecordAt: B.recordedAt, profile: { name: '가상 참가자 하나', birthDate: '2015-03-05' }, lastConsultDate: '2026-11-29' },
  { code: 'S-0002', recordCount: 0, lastRecordAt: null, profile: null, lastConsultDate: null },
];
const CONSULT = { id: 1, consultDate: '2026-11-29', version: 1, memo: { story: '이야기 예시', opinion: '소견 예시', prescription: '처방 예시' }, savedAt: '2026-11-29T05:00:00.000Z', authorCode: 'C-0001' };

function fakeApi({ consults = [CONSULT], failSave = false } = {}) {
  const calls = []; const state = { failSave };
  const res = (body, status = 200) => ({ status, ok: status < 300, body });
  return { calls, state,
    get: async (path) => {
      calls.push(['GET', path]);
      if (path === '/subjects') return res({ subjects: SUBJ });
      if (path.includes('/raw-records')) return res({ records: RECORDS.map((r) => ({ clientRecordId: r.id, record: r })), nextCursor: null, total: RECORDS.length });
      if (path.includes('/settings')) return res({ active: { ownerType: 'DESIGNER', ownerId: 'D-0001', version: 1 }, used: [], selected: { settingsUsed: { ownerType: 'DESIGNER', ownerId: 'D-0001', version: 1 }, document: preset } });
      if (path.endsWith('/consultations')) return res({ code: 'S-0001', versions: consults, current: consults });
      if (path.endsWith('/notes')) return res({ notes: [], excludedRecordIds: [] });
      return res({}, 404);
    },
    post: async (path, body) => {
      calls.push(['POST', path, body]);
      if (state.failSave) return res({ message: '서버 오류' }, 500);
      return res({ saved: true, id: 9, consultDate: body.consultDate, version: 2, memo: { story: body.story, opinion: body.opinion, prescription: body.prescription }, savedAt: NOW, authorCode: 'C-0001' }, 201);
    } };
}
let root; let mod;
afterEach(() => { mod?.destroy(); mod = null; root?.remove(); root = null; });
function setup(api, extra = {}) {
  root = document.createElement('div'); document.body.append(root);
  mod = createCounselorModule({ frame: (...c) => mount(root, h('main', { class: 'wrap' }, ...c)), data: createServerCounselorData({ api }), now: () => NOW, ...extra });
  return mod;
}

describe('model: dates, search, status', () => {
  const cur = [{ consultDate: '2026-11-29' }, { consultDate: '2026-12-03' }, { consultDate: '2026-12-10' }];
  it('last consult = latest on or before today; reference = strictly before today; the period starts the day after', () => {
    expect(M.lastConsultOnOrBefore(cur, '2026-12-03')).toBe('2026-12-03'); expect(M.referenceDate(cur, '2026-12-03')).toBe('2026-11-29');
    expect(M.referenceDate([], '2026-12-03')).toBeNull();
    expect(M.summaryPeriod({ reference: '2026-11-29', today: '2026-12-03', firstDay: '2026-11-01' })).toMatchObject({ from: '2026-11-30', to: '2026-12-02' });
    expect(M.summaryPeriod({ reference: null, today: '2026-12-03', firstDay: '2026-12-01' }).days).toEqual(['2026-12-01', '2026-12-02']);
    expect(M.summaryPeriod({ reference: '2026-12-02', today: '2026-12-03', firstDay: null }).days).toEqual([]); // N = 0
  });
  it('search: name, birth date with or without hyphens, partial code in any case', () => {
    const s = SUBJ[0];
    for (const t of ['가상', '2015-03-05', '20150305', '201503', 's-00', 'S-0001', '0001']) expect(M.matchesQuery(s, t), t).toBe(true);
    for (const t of ['없는이름', '2016', 'S-0002']) expect(M.matchesQuery(s, t), t).toBe(false);
    expect(M.matchesQuery(SUBJ[1], '가상')).toBe(false); expect(M.listRow(SUBJ[1])).toMatchObject({ name: '-', birthDate: '-', lastConsult: '-', userNumber: 'S-0002' });
  });
  it('a resumed day is ONE day: status 중단 후 완료, active time excludes the pause', () => {
    const r1 = { id: 'F-x', kind: 'flow', mode: 'regular', recordedAt: '2026-12-01T00:00:00.000Z', data: { status: 'interrupted', startedAt: '2026-12-01T00:00:00.000Z', endedAt: '2026-12-01T00:10:00.000Z' } };
    const r2 = { id: 'F-y', kind: 'flow', mode: 'regular', recordedAt: '2026-12-01T03:00:00.000Z', data: { status: 'completed', startedAt: '2026-12-01T03:00:00.000Z', endedAt: '2026-12-01T03:08:00.000Z', continues: 'F-x', rootId: 'F-x' } };
    expect(M.activeMs([r1, r2], { id: 'F-x' })).toBe(18 * 60000);
    expect(M.minutesText(18 * 60000)).toBe('18분'); expect(M.minutesText(null)).toBe('-');
  });
  it('element change: five elements always, ▲ ▼ 0 and 「-」', () => {
    const st = new Map([[MAIN_ELEMENT_IDS[0], new Map([['2026-11-29', { status: 'ok', value: 50 }], ['2026-12-02', { status: 'ok', value: 70 }]])], [MAIN_ELEMENT_IDS[1], new Map([['2026-11-29', { status: 'ok', value: 60 }], ['2026-12-01', { status: 'ok', value: 40 }]])]]);
    const rows = M.elementChanges(st, { reference: '2026-11-29', from: '2026-11-30', to: '2026-12-02' });
    expect(rows).toHaveLength(5); const by = Object.fromEntries(rows.map((r) => [r.id, r.mark])); expect(by[MAIN_ELEMENT_IDS[0]]).toBe('▲'); expect(by[MAIN_ELEMENT_IDS[1]]).toBe('▼');
    expect(rows.filter((r) => r.mark === '-')).toHaveLength(3);
  });
});

describe('list', () => {
  it('Results, four columns, 열기, search filters as you type, 「-」 for missing, no account code sentence', async () => {
    setup(fakeApi()).showList(); await until(() => q('.cx-list'), 'list');
    expect(q('h2').textContent).toBe('Results'); expect(document.body.textContent).not.toMatch(/읽기만 할 수|C-0001/);
    expect(qa('.cx-list thead th').map((t) => t.textContent).slice(0, 4)).toEqual(['이름', '생년월일', '사용자번호', '지난 상담 일자']);
    expect(qa('.cx-list tbody tr')).toHaveLength(2); expect(qa('.participant-open').map((b) => b.textContent)).toEqual(['열기', '열기']);
    const second = qa('.cx-list tbody tr')[1]; expect([...second.children].slice(0, 4).map((c) => c.textContent)).toEqual(['-', '-', 'S-0002', '-']);
    const box = q('.cx-search'); box.value = '20150305'; box.dispatchEvent(new Event('input'));
    expect(qa('.cx-list tbody tr')).toHaveLength(1); expect(q('.c-name').textContent).toBe('가상 참가자 하나');
    box.value = 'zzz'; box.dispatchEvent(new Event('input')); expect(qa('.cx-list tbody tr')).toHaveLength(0); expect(q('.cx-empty').textContent).toContain('없어요');
  });
});

describe('Brief Report', () => {
  it('opens first with the right sections, participation bar and M/N, last consultation memo, five elements, default period and quick buttons', async () => {
    const m = setup(fakeApi()); await m.showSubject('S-0001');
    expect(qa('.top-tab').map((b) => b.textContent)).toEqual(['Brief Report', '상세 기록']); expect(q('.top-brief').getAttribute('aria-selected')).toBe('true');
    expect(q('.cx-name').textContent).toBe('가상 참가자 하나');
    expect(q('.f-code').textContent).toBe('S-0001'); expect(q('.f-last').textContent).toBe('2026-11-29'); expect(q('.f-period').textContent).toBe('2026-11-30 ~ 2026-12-02');
    expect(q('.read-story').textContent).toBe('이야기 예시'); expect(q('.read-prescription').textContent).toBe('처방 예시');
    expect(qa('.cx-seg').map((s) => s.dataset.status)).toEqual(['aborted', 'none', 'none']); expect(qa('.cx-seg-status').map((s) => s.textContent)).toEqual(['중단', '미참여', '미참여']);
    expect(q('.cx-m-of-n').textContent).toBe('1/3');
    expect(qa('.cx-change-table tbody tr')).toHaveLength(5);
    expect(qa('.inner-tab').map((b) => b.textContent)).toEqual(['활동별', '요소별']);
    expect(q('.quick-since').getAttribute('aria-pressed')).toBe('true'); expect(q('.range-from').value).toBe('2026-11-30'); expect(q('.range-to').value).toBe('2026-12-02');
    expect(q('.legend-title').textContent).toBe('활동 종류');
    expect(q('.cx-chart svg')).toBeTruthy(); expect(q('.cx-chart').textContent).toContain('12-01'); // an empty day is on the x axis
    expect(qa('.cx-score-table thead th').map((t) => t.textContent)).toEqual(['활동', '11/30', '12/1', '12/2']);
    q('.quick-week').click(); await sleep(0);
    expect(q('.range-from').value).toBe('2026-11-26'); expect(q('.range-to').value).toBe('2026-12-02'); expect(qa('.cx-score-table thead th')).toHaveLength(8);
    q('.inner-element').click(); await sleep(0);
    expect(q('.legend-title').textContent).toBe('요소 종류'); expect(qa('.cx-score-table tbody tr')).toHaveLength(5);
    expect(qa('.cx-counts-table tbody tr').length).toBeGreaterThan(0); expect(q('.cx-answers').textContent).toContain('재미있었어요');
    expect(document.body.textContent).not.toMatch(/판정|점수 계산에 쓸 설정|정정 \d+건/);
  });
  it('without a past consultation: 「지난 상담 기록이 없습니다.」 and the period starts on the first participation day', async () => {
    const m = setup(fakeApi({ consults: [] })); await m.showSubject('S-0001');
    expect(q('.cx-last-memo').textContent).toContain('지난 상담 기록이 없습니다.'); expect(q('.f-last').textContent).toBe('-');
    expect(q('.f-period').textContent).toBe('2026-11-29 ~ 2026-12-02'); expect(q('.cx-m-of-n').textContent).toBe('2/4');
  });
});

describe('Today Memo', () => {
  const timers = () => { const q2 = []; return { q2, set: (f) => { q2.push(f); return q2.length; }, clear: () => {} }; };
  it('on both tabs; autosaves a NEW version only when changed; the status text; failure keeps the text and retries', async () => {
    const api = fakeApi(); const t = timers(); const m = setup(api, { timers: t });
    await m.showSubject('S-0001');
    expect(q('.cx-memo h3').textContent).toBe('Today Memo'); expect(q('.memo-date').value).toBe('2026-12-03'); expect(qa('.cx-memo label').map((l) => l.textContent)).toEqual(['상담일', '보호자·참가자 이야기', '상담가 소견', '이번 주 처방']);
    const box = q('.memo-story'); box.value = '오늘 이야기'; box.dispatchEvent(new Event('input'));
    expect(api.calls.some((c) => c[0] === 'POST')).toBe(false); // waits for the delay
    t.q2.at(-1)(); await until(() => q('.memo-status').textContent === '저장됨', 'saved');
    expect(api.calls.filter((c) => c[0] === 'POST')).toHaveLength(1); expect(api.calls.find((c) => c[0] === 'POST')[2]).toEqual({ consultDate: '2026-12-03', story: '오늘 이야기', opinion: '', prescription: '' });
    q('.top-detail').click(); await sleep(0); expect(q('.cx-memo')).toBeTruthy(); expect(q('.memo-story').value).toBe('오늘 이야기'); // still there, nothing lost
    expect(api.calls.filter((c) => c[0] === 'POST')).toHaveLength(1); // no change = no new version
    const op = q('.memo-opinion'); op.value = '소견'; op.dispatchEvent(new Event('input')); op.dispatchEvent(new Event('blur')); // blur saves at once
    await until(() => api.calls.filter((c) => c[0] === 'POST').length === 2, 'second version'); await until(() => q('.memo-status').textContent === '저장됨', 'saved 2');
    api.state.failSave = true; op.value = '소견 고침'; op.dispatchEvent(new Event('input')); op.dispatchEvent(new Event('blur'));
    await until(() => q('.memo-status').textContent === '저장 실패', 'failed'); expect(q('.memo-opinion').value).toBe('소견 고침'); expect(q('.cx-memo button')).toBeNull(); // no delete button
    api.state.failSave = false; t.q2.at(-1)(); await until(() => q('.memo-status').textContent === '저장됨', 'retried');
    expect(api.calls.filter((c) => c[0] === 'POST')).toHaveLength(4);
  });
});

describe('날짜 선택 on the 상세 기록 tab', () => {
  it('one option per day: date, start time, active minutes, status', async () => {
    const m = setup(fakeApi()); await m.showSubject('S-0001'); q('.top-detail').click(); await sleep(0);
    expect(qa('.cx-day-select option').map((o) => o.textContent)).toEqual(['2026-11-30 10:51 · 18분 · 중단', '2026-11-29 10:00 · 18분 · 완료']);
    expect(q('label[for="cx-day-select"]').textContent).toBe('날짜 선택'); expect(document.body.textContent).not.toContain('세션 (날짜순)');
  });
});
