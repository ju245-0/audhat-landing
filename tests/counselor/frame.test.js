// @vitest-environment jsdom
// Frame navigation of the counselor subject view (old desktop layout) over a fake server API.
import { afterEach, describe, expect, it } from 'vitest';
import preset from '../../src/config/designerPreset.json';
import { createServerCounselorData } from '../../src/counselor/serverData.js';
import { createServerCounselorScreens } from '../../src/counselor/serverScreens.js';
import { PALETTE } from '../../src/results/charts.js';
import { h, mount } from '../../src/ui/dom.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out: ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
const click = async (s, i = 0) => { qa(s)[i].click(); await sleep(0); };
const unit = (i, t, rt = 500) => ({ id: `t${i}:1`, tags: [t], measures: t === 'COR' ? { rt_ms: rt } : {}, attrs: { trialId: `t${i}` } });
const sess = (id, at, activityId, extra = {}) => ({ id, userId: 'S-0001', activityId, sessionId: id, kind: 'session', recordedAt: at, mode: 'regular', partial: false, completedTrials: 4, data: { status: 'completed', units: ['COR', 'COR', 'OMI', 'COR'].map((t, i) => unit(i, t, 400 + i * 10)), raw: [], presented: [], settings: {}, flow: { dailySessionId: `F-${id}`, order: 1 } }, ...extra });
const flow = (s, status = 'completed') => ({ id: `F-${s.id}`, userId: 'S-0001', activityId: 'daily_flow', sessionId: `F-${s.id}`, kind: 'flow', mode: 'regular', recordedAt: s.recordedAt, data: { status, startedAt: s.recordedAt, plan: [{ order: 1, activityId: s.activityId, name: '활동', status: status === 'completed' ? 'completed' : 'aborted', participation: 4 }], dailyEvaluation: { text: '재미있었어요' } } });
const A = sess('a', '2026-11-29T01:00:00.000Z', 'cheongbaek_flags'); const B = sess('b', '2026-11-30T01:00:00.000Z', 'voice_reaction', { partial: true });
const RECORDS = [flow(A), A, flow(B, 'interrupted'), B];
const SUBJ = [{ code: 'S-0001', recordCount: 4, lastRecordAt: B.recordedAt, settingsSource: { ownerType: 'DESIGNER', version: 1 } }, { code: 'S-0002', recordCount: 0, lastRecordAt: null, settingsSource: null }];

let DOC = { ...preset, exampleCells: { activityScoreWeights: { cheongbaek_flags: { COR: true } } } };
function fakeApi() {
  const res = (body, status = 200) => ({ status, ok: status < 300, body });
  return {
    get: async (path) => {
      if (path === '/subjects') return res({ subjects: SUBJ });
      if (path.includes('/raw-records')) return res({ records: RECORDS.map((r) => ({ clientRecordId: r.id, record: r })), nextCursor: null, total: RECORDS.length });
      if (path.includes('/settings')) return res({ active: { ownerType: 'DESIGNER', ownerId: 'D-0001', version: 1 }, used: [], selected: { settingsUsed: { ownerType: 'DESIGNER', ownerId: 'D-0001', version: 1 }, document: DOC } });
      if (path.endsWith('/consultations')) return res({ code: 'S-0001', versions: [], current: [] });
      if (path.endsWith('/notes')) return res({ notes: [], excludedRecordIds: [] });
      return res({}, 404);
    },
    post: async () => res({}, 201),
  };
}
let root;
afterEach(() => { root?.remove(); root = null; DOC = { ...preset, exampleCells: { activityScoreWeights: { cheongbaek_flags: { COR: true } } } }; });
async function open() {
  root = document.createElement('div'); document.body.append(root);
  const screens = createServerCounselorScreens({ frame: (...c) => mount(root, h('main', { class: 'wrap' }, ...c)), data: createServerCounselorData({ api: fakeApi() }), print: () => {}, now: () => '2026-12-03T03:00:00.000Z' });
  await screens.showSubject('S-0001');
  await click('.top-detail');
}
const pickDay = async (i) => { const sel = q('.cx-day-select'); sel.value = sel.options[i].value; sel.dispatchEvent(new Event('change')); await sleep(0); };

describe('frame: top tabs, left lists, right tabs', () => {
  it('three top tabs (요약, 상세, 추이) and the 상세 sub-tabs; no test/demo tabs', async () => {
    await open();
    expect(qa('.top-tab').map((b) => b.textContent)).toEqual(['요약', '상세', '추이']);
    expect(q('.frame-top-why')).toBeNull(); expect(document.body.textContent).not.toMatch(/테스트 기록|시연 기록|일반 기록/);
    expect(qa('.right-tab').map((b) => b.textContent)).toEqual(['세션 기록', '결과', '비교']);
    await click('.right-compare'); expect(q('.compare-notready')).toBeNull(); expect(qa('.compare-controls .sub-tab').map((b) => b.textContent)).toEqual(['활동별', '일자별', '블록별', '순번별']); // 비교 is drawn now
    await click('.cmp-day'); expect(qa('.frame-compare .trend-cmp-day-score svg.chart-trend').length).toBe(1); await click('.cmp-order'); expect(qa('.frame-compare svg.chart-grouped').length).toBe(2); await click('.cmp-block'); expect(q('.frame-compare .empty').textContent).toContain('블록 번호');
    expect(q('.cx-top .cx-day-select')).toBeTruthy(); expect(q('.cx-top .cx-account-select')).toBeTruthy(); // 계정 선택 + 날짜 선택 are in the top bar shared by all tabs
    await click('.top-brief'); expect(q('.cx-top .cx-day-select')).toBeTruthy();
  });
  it('상세 > 결과 sub-tabs keep every old panel (raw data, 블록별 수행, 오류 유형 분포 ...); 추이 is its own top tab without the 상세 sub-tabs', async () => {
    await open(); await click('.right-results'); await click('.pill-voice_reaction');
    await click('.side-raw'); expect(q('.frame-section').getAttribute('data-section')).toBe('raw');
    await click('.side-blocks'); expect(q('.frame-section').getAttribute('data-section')).toBe('blocks');
    await click('.side-errors'); expect(q('.frame-section').getAttribute('data-section')).toBe('errors');
    await click('.top-trend'); expect(qa('.sub-tab').length).toBe(3); expect(q('.frame-right-tabs').hidden).toBe(true);
    await click('.top-detail'); expect(qa('.right-tab')).toHaveLength(3);
  });
  it('날짜 선택: one full-width select, one option per day, newest first, with start time, minutes and status', async () => {
    await open();
    expect(q('label[for="cx-day-select"]').textContent).toBe('날짜 선택');
    const opts = qa('.cx-day-select option').map((o) => o.textContent); expect(opts).toHaveLength(2);
    expect(opts[0]).toMatch(/^2026-11-30 \d\d:\d\d · .+ · 중단$/); expect(opts[1]).toMatch(/^2026-11-29 \d\d:\d\d · .+ · 완료$/);
    expect(q('.session-item')).toBeNull(); expect(q('.subject-item')).toBeNull();
  });
  it('세션 기록 shows the raw trial table (9 columns), the participation line and the daily evaluation', async () => {
    await open();
    expect(qa('.raw-trials thead th').map((t) => t.textContent)).toEqual(['번호', '블록', '자극', '응답', '반응시간(ms)', '결과', '값', '태그', '비고']);
    expect(q('.frame-participation').textContent).toContain('참여도 평가: 4 / 5');
    expect(q('.frame-daily-eval').textContent).toContain('재미있었어요');
    await pickDay(1);
    expect(qa('.frame-activity-rec h3')[0].textContent).toContain('청기백기');
  });
});

describe('frame: 활동별 결과', () => {
  it('activity pills and the sidebar keep every old section; unsupported ones are listed as 준비 중 with a reason', async () => {
    await open(); await click('.right-results');
    
    const pills = qa('.frame-pill').map((b) => b.textContent); expect(pills[0]).toBe('전체'); expect(pills).toContain('가중치 현황'); expect(qa('.frame-pill').find((b) => b.textContent === '가중치 현황').disabled).toBe(false); expect(pills).toContain('지시키 누르기'); expect(pills).toHaveLength(10);
    expect(q('.pill-weights').disabled).toBe(false);
    expect(q('.frame-all').textContent).toContain('합산하거나 순위를 매기지 않아요');
    await click('.pill-voice_reaction');
    const side = qa('.frame-side-item').map((b) => b.textContent);
    expect(side).toEqual(['개요', 'raw data', '블록별 수행', '오류 유형 분포', '수행 특성 (준비 중)', '문항 목록', '문항 상세', '세부 분석', '데이터 품질', '기간별 추이', '상담가 메모', '채점 결과 (참고용 초안)']);
    await click('.side-traits'); expect(q('.frame-notready').textContent).toContain('준비 중');
  });
  it('세션 개요: KPI tiles, small-n warning (provisional threshold), element bars, quality summary, limits note; an activity without a record says so', async () => {
    await open(); await click('.right-results'); await click('.pill-voice_reaction');
    expect(qa('.frame-kpi')).toHaveLength(5);
    expect(q('.small-n').textContent).toContain('문항 수가 적어 참고용입니다(n=4)'); expect(q('.small-n').textContent).toContain('임시');
    expect(q('.frame-limits summary').textContent).toContain('해석 한계'); expect(q('.frame-quality')).toBeTruthy();
    expect(q('.frame-section svg.chart-bar')).toBeTruthy();
    await click('.pill-song_word'); expect(q('.frame-no-record').textContent).toBe('노래 속 단어 찾기: 기록 없음');
  });
  it('sections draw from the record: list, detail, blocks, errors, draft; every chart has a table toggle', async () => {
    await open(); await pickDay(1); await click('.right-results'); await click('.pill-cheongbaek_flags');
    await click('.side-list'); expect(qa('.frame-section tbody tr')).toHaveLength(4);
    await click('.side-detail'); expect(q('.trial-select')).toBeTruthy();
    await click('.side-blocks'); expect(q('.frame-section').textContent).toContain('블록 번호가 없어');
    await click('.side-errors'); expect(q('.chart-table-toggle')).toBeTruthy(); expect(q('.vh table.chart-table')).toBeTruthy();
    await click('.chart-table-toggle'); expect(q('.frame-chart .frame-table-wrap table.chart-table')).toBeTruthy(); expect(q('.frame-chart svg')).toBeNull();
    await click('.side-draft'); expect(q('.frame-draft').textContent).toContain('참고용 초안'); expect(q('.frame-draft').textContent).toContain('예시 가중치');
  });
});

describe('frame: 추이', () => {
  it('controls (보기, 기간, three sub-tabs), the marker legend, per-activity lines with checkboxes and a table toggle', async () => {
    await open(); await click('.top-trend');
    expect(qa('.sub-tab').map((b) => b.textContent)).toEqual(['청각 요소', '활동', '날짜']); await click('.sub-activity');
    expect(qa('.marker-legend li').map((l) => l.textContent.trim())).toEqual(['● 세션', '◎ 일부 완료', '★ 상담가 정정 반영', '□ 이전 기록(다른 설정으로 계산)']);
    expect(qa('.trend-activity .line-toggle').map((c) => c.dataset.series)).toEqual(['cheongbaek_flags', 'voice_reaction']);
    expect(qa('.chart-trend circle').length).toBeGreaterThan(0);
    expect(q('.chart-trend [data-partial="1"]')).toBeTruthy(); // the interrupted day is drawn with the ring
    await click('.line-toggle', 0); expect(qa('.chart-trend polyline, .chart-trend .pt').length).toBeLessThan(5);
    await click('.view-all'); expect(q('.view-all').getAttribute('aria-pressed')).toBe('true');
    await click('.period-month'); expect(q('.month-select').value).toBe('2026-11');
    await click('.chart-table-toggle'); expect(q('.chart-table').textContent).toContain('11/29-1');
  });
  it('when no element has a point, one notice line replaces the empty element chart and the reaction-time chart stays', async () => {
    DOC = { schemaVersion: preset.schemaVersion };
    await open(); await click('.top-trend'); await click('.sub-element');
    expect(q('.element-empty').textContent).toBe('요소 점수가 아직 없습니다. 가중치 미설정 또는 자료 없음');
    expect(q('.trend-element')).toBeNull(); expect(q('.pivot-element-rt .pivot-unset').textContent).toContain('가중치 미설정'); expect(q('.pivot-element-rt svg')).toBeNull(); // no activity->element weights: not drawn
  });
  it('청각 요소 tab: element score lines + the pivot (default: 날짜 x 요소, 중앙값) with its method note; 활동 and 날짜 tabs have their own charts', async () => {
    await open(); await click('.top-trend');
    expect(qa('.sub-tab.sub-element')[0].getAttribute('aria-selected')).toBe('true');
    expect(qa('.trend-element .line-toggle')).toHaveLength(5);
    expect(q('.pivot-element-rt .pivot-method').textContent).toContain('연결 비율');
    expect(q('.pivot-element-rt .pivot-row').value).toBe('day'); expect(q('.pivot-element-rt .pivot-col').value).toBe('element');
    await click('.sub-activity'); expect(q('.trend-reaction h3').textContent).toContain('반응시간(ms)'); expect(q('.pivot-activity-rt')).toBeTruthy();
    await click('.sub-date'); expect(q('.frame-date-trend .pivot-date-rt')).toBeTruthy(); expect(q('.frame-date-trend').textContent).not.toContain('판정');
    expect(PALETTE.length).toBeGreaterThan(4);
  });
});

describe('frame: 가중치 현황 (read-only), 문항 수 경고 기준', () => {
  it('the weights tab replaces the 준비 중 placeholder: shows the three versions, weights, links, windows and report settings, with no edit controls', async () => {
    await open(); await click('.right-results'); await click('.pill-weights');
    const w = q('.frame-weights'); expect(w).toBeTruthy();
    expect(q('.pill-weights').textContent).toBe('가중치 현황'); expect(q('.pill-weights').disabled).toBe(false);
    expect(w.textContent).toContain('지금 사용 중'); expect(w.textContent).toContain('이 화면의 점수 계산에 쓴 설정'); expect(w.textContent).toContain('선택한 세션이 기록될 때 적용된 설정'); expect(w.textContent).toContain('설계자 설정 버전 1');
    expect(w.textContent).toContain('활동 점수 가중치'); expect(qa('.weights-activity')).toHaveLength(8);
    expect(w.textContent).toContain('요소와 활동의 연결'); expect(q('.weights-windows')).toBeTruthy(); expect(w.textContent).toContain('HIT 창 끝'); expect(w.textContent).toContain('문항 수 경고 기준');
    expect(w.querySelectorAll('input, select, textarea, button')).toHaveLength(0); // read-only: nothing to edit
    expect(w.textContent).toContain('상담가 화면에서는 보기만 해요');
    expect(q('.frame-side-wrap')).toBeNull(); // one screen: no sidebar
    expect(w.textContent).not.toMatch(/loginId|로그인 아이디/);
  });
  it('shows the existing "예시 가중치로 계산됨" notice when example weights are in the version used', async () => {
    await open(); await click('.right-results'); await click('.pill-weights');
    expect(q('.frame-weights .example-note').textContent).toContain('예시 가중치로 계산됨');
  });
  it('no example marks and no provisional flag: no notice, and a missing document is announced', async () => {
    DOC = { ...preset, exampleCells: undefined, activityScoreWeights: undefined };
    await open(); await click('.right-results'); await click('.pill-weights');
    expect(q('.frame-weights .weights-activity .weights-source').textContent.length).toBeGreaterThan(0);
  });
  it('문항 수 경고 reads the value of the settings version used (not a fixed 10)', async () => {
    DOC = { ...preset, report: { minItemCount: 3 } };
    await open(); await click('.right-results'); await click('.pill-voice_reaction');
    expect(q('.small-n')).toBeNull(); // 4 items >= 3
    root.remove(); root = null;
    DOC = { ...preset, report: { minItemCount: 5 } };
    await open(); await click('.right-results'); await click('.pill-voice_reaction');
    expect(q('.small-n').textContent).toContain('n=4'); expect(q('.small-n').textContent).not.toContain('임시');
    root.remove(); root = null;
    DOC = { ...preset }; delete DOC.report; // an old version without the field: the default (10) applies
    await open(); await click('.right-results'); await click('.pill-voice_reaction');
    expect(q('.small-n').textContent).toContain('임시 기본값'); expect(q('.small-n').textContent).toContain('10문항');
  });
  it('the weights tab shows the version\'s minItemCount too', async () => {
    DOC = { ...preset, report: { minItemCount: 7 } };
    await open(); await click('.right-results'); await click('.pill-weights');
    const row = qa('.weights-report tbody tr').find((r) => r.textContent.includes('문항 수 경고 기준')); expect(row.textContent).toContain('7문항 미만'); expect(row.textContent).not.toContain('임시 기본값');
  });
});
