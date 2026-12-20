// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ACTIVITIES } from '../../src/activities.js';
import { createApp } from '../../src/ui/app.js';
import { createPersonalizationStub } from '../../src/modes/personalization.js';
import { createMemoryStorage } from '../../src/storage/index.js';
import { createStimulusProvider } from '../../src/stimuli/provider.js';
import { fakeAudioContext } from '../activities/fakes.js';
import { flow, session } from '../counselor/data.test.js';
import flags from '../../src/config/activityScoreFlags.json';

const PROVISIONAL = flags.useProvisionalActivityScoreWeights; // the user's switch: the screens honor it like the result card does
const SCORE = PROVISIONAL ? /점수 \d+점/ : /점수 가중치 미설정/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const deadline = Date.now() + 8000; Date.now() < deadline;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out waiting for ${label}`); };
const q = (sel) => document.querySelector(sel);
const qa = (sel) => [...document.querySelectorAll(sel)];
const click = (sel) => q(sel).click();
const typeInto = (sel, value) => { const el = q(sel); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };

let app = null;
afterEach(() => { app?.dispose(); app = null; });

/** A storage whose WRITE methods are spied: the counselor screens must never call them. */
async function seeded() {
  const real = createMemoryStorage();
  const records = [
    session({ id: 'a', data: { evaluation: { participation: 5 }, flow: { dailySessionId: 'F1', order: 1 },
      raw: [{ type: 'press', trialId: 'b1', key: 'bu', timeStamp: 1500 }, { type: 'focusLoss', trialId: 'b1', reason: 'blur', atMs: 1200, mode: 'regular' }],
      presented: [{ trialId: 'b1', role: 'instruction', index: 0, scheduledMs: 1000 }], units: [{ id: 'b1:i0', tags: ['COR'], measures: { rt_ms: 500 }, attrs: { trialId: 'b1', pressed: 'bu', correctKey: 'bu' } }] } }),
    flow(),
    session({ id: 'b', userId: 'P002', activityId: 'song_word', recordedAt: '2026-11-17T10:00:00.000Z', completedTrials: 1 }),
    session({ id: 'chk', userId: 'CHECK', mode: 'check', recordedAt: '2026-11-18T11:00:00.000Z', data: { checkNotes: '키 안내가 헷갈렸다' } }),
    session({ id: 'tst', userId: 'TEST', mode: 'test', recordedAt: '2026-11-18T12:00:00.000Z' }),
    session({ id: 'fail', recordedAt: '2026-11-18T09:30:00.000Z', partial: true, data: { status: 'failed', errorOccurred: true, error: 'Error: boom\n    at x (y.js:1:1)' } }),
  ];
  for (const r of records) await real.saveRecord(r);
  const writes = [];
  const spy = new Proxy(real, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { if (['saveRecord', 'deleteRecord'].includes(k)) writes.push(k); return t[k](...a); } : t[k]) });
  return { storage: spy, writes };
}

async function open(extra = {}) {
  const { storage, writes } = await seeded();
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const downloads = []; const copied = [];
  app = createApp({ root, services: {
    designerPreset: null,
    storage, personalization: createPersonalizationStub(), getAudioContext: () => fakeAudioContext({ state: 'suspended' }),
    createProvider: (m) => createStimulusProvider({ loader: { loadManifest: async () => { throw new Error('none'); }, loadClip: async () => ({}) }, mode: m }),
    clock: { now: () => 1e9 }, win: window, doc: document, activities: ACTIVITIES, confirm: () => true,
    download: (t) => downloads.push(t), copyText: async (t) => { copied.push(t); }, now: () => new Date('2026-11-18T12:30:00.000Z'), ...extra,
  } });
  app.start();
  return { writes, downloads, copied };
}
const enter = async () => { click('.counselor-toggle'); };

describe('entry', () => {
  it('a small 상담가 화면 button opens the list directly (no client code since Phase B1)', async () => {
    await open();
    expect(q('.counselor-toggle').textContent).toBe('상담가 화면');
    expect(q('.counselor-box')).toBeNull();
    expect(q('#counselor-code')).toBeNull();
    click('.counselor-toggle');
    await until(() => q('.participants'), 'participant list');
    expect(q('h2').textContent).toBe('상담가 화면');
    expect(q('.app-header').hidden).toBe(false); // the header 처음으로 is there
  });
  it('the counselor button is not part of the participant flow: no counselor text on the start or today screens', async () => {
    await open();
    typeInto('#participant-code', 'P009'); click('.start');
    await until(() => q('input[name="preferred"]'));
    expect(document.body.textContent).not.toContain('상담가');
  });
});

describe('participant list and the mode toggle', () => {
  it('regular records only by default; the toggle adds TEST / CHECK with mode labels', async () => {
    await open(); await enter();
    await until(() => q('.participants'));
    expect(qa('.participant strong').map((e) => e.textContent).sort()).toEqual(['P001', 'P002']);
    expect(q('.mode-label')).toBeNull();
    q('.toggle-modes').click(); q('.toggle-modes').dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => qa('.participant strong').length === 4);
    expect(qa('.participant strong').map((e) => e.textContent).sort()).toEqual(['CHECK', 'P001', 'P002', 'TEST']);
    expect(qa('.mode-label').some((e) => e.textContent === '[점검]')).toBe(true);
    expect(qa('.mode-label').some((e) => e.textContent === '[테스트]')).toBe(true);
  });
});

describe('overview, detail, memos, export (read-only)', () => {
  it('overview: period buttons, sessions per day with status / trials / participation / score, the daily evaluation, tag counts, placeholders', async () => {
    const { writes } = await open(); await enter();
    await until(() => q('.participant-open[data-user="P001"]'));
    click('.participant-open[data-user="P001"]');
    await until(() => q('.session-row'), 'overview');
    expect(q('.period-week').getAttribute('aria-pressed')).toBe('true');
    const rows = qa('.session-row').map((r) => r.textContent);
    expect(rows.some((t) => t.includes('청기백기') && t.includes('완료') && t.includes('시행 3개') && t.includes('5 / 5 (매우 적극적으로 참여했어요)') && SCORE.test(t))).toBe(true);
    expect(rows.some((t) => t.includes('오류'))).toBe(true); // the failed session
    expect(q('.daily-eval').textContent).toBe('오늘의 활동 평가: 조금 어려웠어요');
    expect(q('.flow-plan').textContent).toContain('청기백기(완료) → 노래 속 단어 찾기(오류)');
    expect(q('.summary-streak').textContent).toMatch(/연속 참여 1일째/);
    expect(q('.tag-table').textContent).toContain('COR');
    expect(q('.daily-table').textContent).toContain('2026-11-18');
    expect(q('.placeholders').textContent).toContain('가중치 미설정');
    expect(document.body.textContent).not.toContain('CHECK'); // other modes never leak into a regular participant's view
    // period: one day / custom range outside the data
    click('.period-day');
    await until(() => q('.period-day').getAttribute('aria-pressed') === 'true');
    expect(qa('.session-row').length).toBeGreaterThan(0);
    q('.custom-from').value = '2026-01-01'; q('.custom-to').value = '2026-01-02';
    click('.period-custom');
    await until(() => q('.empty'));
    expect(q('.empty').textContent).toBe('이 기간에는 기록이 없어요.');
    expect(writes).toEqual([]);
  });

  it('detail: facts, tag counts, key names with times, window values, the error text; back returns to the overview', async () => {
    const { writes } = await open(); await enter();
    await until(() => q('.participant-open[data-user="P001"]'));
    click('.participant-open[data-user="P001"]');
    await until(() => q('.session-row[data-id="a"]'));
    q('.session-row[data-id="a"] .open-record').click();
    await until(() => q('.facts'), 'detail');
    const facts = q('.facts').textContent;
    expect(facts).toContain('참가자: P001'); expect(facts).toContain('완료'); expect(facts).toContain('참여도 평가: 5 / 5');
    expect(q('.score').textContent).toMatch(PROVISIONAL ? /^활동 점수: \d+점$/ : /^활동 점수: 가중치 미설정$/);
    expect(q('.trial .presses').textContent).toContain('파랑 위 500ms'); // key names, not raw codes; time from the first sound
    expect(q('.trial .events').textContent).toContain('창 포커스 잃음');
    expect(q('.unit-table').textContent).toContain('COR');
    expect(q('.unit-table').textContent).toContain('pressed: 파랑 위');
    expect(q('.settings').textContent).toContain('hitEndMs');
    click('.back');
    await until(() => q('.session-row'));
    q('.session-row[data-id="fail"] .open-record').click();
    await until(() => q('.error-box'));
    expect(q('.error-box pre').textContent).toContain('Error: boom');
    expect(writes).toEqual([]);
  });

  it('memo list: check-mode records only, newest first, with a copy-all button', async () => {
    const { copied, writes } = await open(); await enter();
    await until(() => q('.memo-list-open'));
    click('.memo-list-open');
    await until(() => q('.memos'), 'memos');
    expect(qa('.memo-row').length).toBe(1);
    expect(q('.memo-text').textContent).toBe('키 안내가 헷갈렸다');
    click('.copy-all');
    await until(() => copied.length === 1);
    expect(copied[0]).toContain('키 안내가 헷갈렸다');
    expect(q('.copy-status').textContent).toBe('복사했어요.');
    q('.memo-row .open-record').click();
    await until(() => q('.memo'), 'detail of the check record');
    expect(q('.memo-text').textContent).toBe('키 안내가 헷갈렸다');
    expect(writes).toEqual([]);
  });

  it('export: one participant and everything; the files hold regular records only unless the toggle is on', async () => {
    const { downloads, writes } = await open(); await enter();
    await until(() => q('.export-all'));
    click('.export-all');
    await until(() => downloads.length === 1);
    expect(JSON.parse(downloads[0]).records.every((r) => r.mode === 'regular')).toBe(true);
    click('.participant-open[data-user="P002"]');
    await until(() => q('.export-one'));
    click('.export-one');
    await until(() => downloads.length === 2);
    expect(JSON.parse(downloads[1]).records.map((r) => r.userId)).toEqual(['P002']);
    expect(writes).toEqual([]);
  });

  it('no screen of the counselor part offers to edit or delete anything', async () => {
    await open(); await enter();
    await until(() => q('.participant-open[data-user="P001"]'));
    click('.participant-open[data-user="P001"]');
    await until(() => q('.session-row'));
    const text = document.body.textContent;
    for (const word of ['삭제', '수정', '정정', '저장하기']) expect(text).not.toContain(word);
  });
});

describe('report (Phase R1)', () => {
  it('the participant overview opens the report: summary, the fixed notice, every section title, read-only, and the custom range re-draws it', async () => {
    const { writes } = await open();
    click('.counselor-toggle'); await until(() => q('.participant-open[data-user="P001"]'), 'list'); click('.participant-open[data-user="P001"]');
    await until(() => q('.open-report'), 'overview'); click('.open-report');
    await until(() => q('.report-summary'), 'report');
    expect(document.body.textContent).toContain('이 리포트는 전문가 판단을 돕는 자료이며 진단 자체가 아닙니다.');
    for (const t of ['한눈에 보기', '시간에 따른 변화', '자료 품질', '반응 시간(처리 속도)', '오류 유형 분포', '활동 배정 기록', '계산 근거', '활동별 특이사항', '짝 활동 비교']) expect(qa('.report-section h3').map((x) => x.textContent)).toContain(t);
    expect(q('.report-pair, .pair')).not.toBeNull();
    expect(q('.report-allocation .empty').textContent).toBe('자료 없음');
    expect(document.body.textContent).not.toMatch(/loginId/);
    q('.report-from').value = '2026-01-01'; q('.report-to').value = '2026-01-02'; click('.report-apply');
    await until(() => q('.window-custom'), 'custom window'); expect(q('.window-custom .empty').textContent).toBe('자료 없음');
    click('.back'); await until(() => q('.open-report'), 'back to overview');
    expect(writes).toEqual([]);
  });
});
