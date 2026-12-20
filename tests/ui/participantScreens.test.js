// @vitest-environment jsdom
// The participant screens after the 2026-12 text round: home (weekday names), 참여 이력, 기록 확인 (더보기 calendar, tooltip, checkbox), the activity start screen (입력 버튼).
import { beforeEach, describe, expect, it } from 'vitest';
import { createFlowScreens } from '../../src/flow/flowScreens.js';
import { inputButtonsOf } from '../../src/flow/inputButtons.js';
import { keyImage } from '../../src/ui/keyImages.js';
import { homeSummary } from '../../src/flow/flowRecords.js';
import { createResultsScreens, weekDaysOf } from '../../src/results/screens.js';
import { createAuthScreens } from '../../src/auth/screens.js';
import inputButtons from '../../src/config/inputButtons.json';
import { ACTIVITIES } from '../../src/activities.js';
import designerPreset from '../../src/config/designerPreset.json';
import { loadPreset } from '../../src/designer/seed.js';
import { getVisibleResults, getVisibleTrend, completedDays } from '../../src/results/visibleResults.js';

const frame = (...nodes) => { document.body.replaceChildren(...nodes.flat(Infinity).filter(Boolean)); };
const q = (s) => document.querySelector(s); const qa = (s) => [...document.querySelectorAll(s)];
beforeEach(() => { document.body.innerHTML = ''; });

describe('home screen', () => {
  const rec = (day) => ({ id: day, data: { day, status: 'completed', startedAt: `${day}T09:00:00.000Z`, plan: [{ status: 'completed' }] } });
  it('title 홈 화면, no account code, week heading + seven circles + 월 화 수 목 금 토 일 as one group, buttons renamed', () => {
    const summary = homeSummary([rec('2026-11-17'), rec('2026-11-19')], '2026-11-19');
    createFlowScreens({ frame }).home({ userId: 'S-0001', summary, hasRecords: true }, { onToday() {}, onRecords() {}, onResults() {}, onExport: null });
    expect(q('h2').textContent).toBe('홈 화면'); expect(document.body.textContent).not.toContain('S-0001');
    expect(q('.today-summary').textContent).toBe('오늘의 기록: 완료 활동 1개'); expect(q('.streak').textContent).toBe('연속 참여 1일째');
    const group = q('.week-group'); expect(group.querySelector('.week-title').textContent).toBe('이번 주 참여기록');
    expect([...group.children].map((c) => c.className.split(' ')[0])).toEqual(['note', 'week']); // heading, then circles with their names: one group
    expect(qa('.week-day .week-name').map((e) => e.textContent)).toEqual(['월', '화', '수', '목', '금', '토', '일']);
    expect(qa('.week-day .week-dot').map((e) => e.textContent)).toEqual(['○', '●', '○', '●', '○', '○', '○']); // 11-17 (Tue) and 11-19 (Thu)
    expect(qa('.week-day').every((li) => li.querySelectorAll('.week-name').length === 1)).toBe(true); // one label under each circle
    expect([q('.tab-today'), q('.tab-records'), q('.tab-results')].map((b) => b.textContent)).toEqual(['오늘의 활동', '참여 이력', '기록 확인']);
    expect(q('.export')).toBeNull();
  });
  it('참여 이력 screen: new title, no account code', () => {
    createFlowScreens({ frame }).records({ list: [{ day: '2026-11-19', status: 'completed', completed: 2 }] }, { onHome() {} });
    expect(q('h2').textContent).toBe('참여 이력'); expect(document.body.textContent).not.toMatch(/S-\d{4}/);
  });
});

describe('activity start screen', () => {
  it('two lines (블록 / 예상 시간), 입력 버튼, the sentence, and 다음으로 right under it; the old lines are gone', async () => {
    const screens = createFlowScreens({ frame });
    const done = screens.activityStart({ name: '목소리 반응하기', blocks: 3, minutes: 5, activityId: 'voice_reaction' }, () => {});
    expect(q('.overview-blocks').textContent).toBe('오늘의 블록 : 3개'); expect(q('.overview-minutes').textContent).toBe('예상 시간 : 5분');
    expect(q('.input-buttons').textContent).toBe('입력 버튼 : '); expect(qa('.input-buttons-text svg.key-image').map((e) => e.getAttribute('aria-label'))).toEqual(['O', 'X']);
    expect(q('.ready-line').textContent).toBe('준비되면 다음으로 버튼을 누르세요.'); expect(q('.ready-line').nextElementSibling).toBe(q('.begin')); expect(q('.begin').textContent).toBe('다음으로');
    for (const gone of ['입력 장치', '소리가 나오는 활동이에요', '(web)', '시작하기', '예상 시간 약']) expect(document.body.textContent).not.toContain(gone);
    q('.begin').click(); await done;
  });
  it('every one of the 8 activities has an input line: the key images of the activity itself, speech as 음성 (normally), 키보드 자판 only when the regular method is the keyboard', async () => {
    const ids = ACTIVITIES.filter((a) => a.status === 'ready').map((a) => a.id);
    expect(Object.keys(inputButtons.activities).sort()).toEqual([...ids].sort());
    expect(ids).toHaveLength(8);
    expect(Object.fromEntries(ids.map((id) => [id, inputButtonsOf(id).keys.join(' ') || inputButtonsOf(id).text]))).toEqual({
      voice_reaction: 'o x', instruction_key: 't s space enter', cheongbaek_flags: 'bu bd wu wd', shape_direction_switch: 't s wu wd', song_word: 'space',
      dictation: '음성', recall_answer: '키보드 자판', listening_in_noise: '키보드 자판',
    });
    expect(inputButtonsOf('dictation', { method: 'keyboard' }).text).toBe('키보드 자판'); expect(inputButtonsOf('voice_reaction', { method: 'keyboard' }).keys).toEqual(['o', 'x']);
    expect(inputButtonsOf('unknown')).toEqual({ keys: [], text: '' });
  });
  it('the keys equal the GUIDE_KEYS of each activity, and the start screen draws the very same markup as the activity (keyImage), never emoji', async () => {
    const mods = { voice_reaction: '../../src/activities/voiceReaction/activity.js', instruction_key: '../../src/activities/instructionKey/activity.js', cheongbaek_flags: '../../src/activities/cheongbaekFlags/activity.js',
      shape_direction_switch: '../../src/activities/shapeDirectionSwitch/activity.js', song_word: '../../src/activities/songWord/activity.js' };
    const screens = createFlowScreens({ frame });
    for (const [id, path] of Object.entries(mods)) {
      const { GUIDE_KEYS } = await import(/* @vite-ignore */ path);
      expect(inputButtonsOf(id).keys).toEqual(GUIDE_KEYS);
      const done = screens.activityStart({ name: id, blocks: 1, minutes: 1, activityId: id }, () => {});
      expect(qa('.input-buttons-text svg').map((e) => e.outerHTML)).toEqual(GUIDE_KEYS.map((k) => keyImage(k, { size: 24 }).outerHTML));
      q('.begin').click(); await done;
    }
    const speech = createFlowScreens({ frame }).activityStart({ name: 'd', blocks: 1, minutes: 1, activityId: 'dictation' }, () => {});
    expect(q('.input-buttons').textContent).toBe('입력 버튼 : 음성'); expect(qa('.input-buttons svg')).toHaveLength(0);
    q('.begin').click(); await speech;
  });
  it('no emoji anywhere in the input-button config', () => {
    expect(JSON.stringify(inputButtons)).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe('sync notice text (syncLine)', () => {
  const auth = createAuthScreens({ frame, session: {}, onLoggedIn() {}, download() {} });
  const base = { pending: 0, conflict: 0, invalid: 0, paused: false, offline: false, message: '', settings: null };
  it('nothing (null) when all is fine, also while a record is just on its way or settings come from the server', () => {
    expect(auth.syncLine(base)).toBeNull(); expect(auth.syncLine({ ...base, pending: 2 })).toBeNull(); expect(auth.syncLine({ ...base, settings: 'server' })).toBeNull(); expect(auth.syncLine(null)).toBeNull();
  });
  it('a notice only for the problem states, with their texts', () => {
    const text = (o) => auth.syncLine({ ...base, ...o }).textContent;
    expect(text({ paused: true, pending: 1 })).toBe('로그인이 필요해요. 기록 전송이 멈춰 있어요. · 보낼 기록 1개');
    expect(text({ offline: true, pending: 2 })).toBe('서버에 연결되지 않아 기록을 이 기기에 보관 중이에요. · 보낼 기록 2개');
    expect(text({ pending: 3, message: '서버가 바빠요. 잠시 뒤 다시 보내요.' })).toBe('보낼 기록 3개');
    expect(text({ conflict: 1 })).toContain('보내지 못한 기록 1개'); expect(text({ invalid: 2 })).toContain('받지 않은 기록 2개');
    expect(text({ settings: 'cache' })).toContain('저장된 설정'); expect(text({ settings: 'builtin' })).toContain('기본 설정');
    expect(auth.syncLine({ ...base, conflict: 1 }).className).toContain('sync-warn');
  });
});

describe('기록 확인 screen', () => {
  const preset = loadPreset(designerPreset).settings;
  const ALL = { ...preset, resultVisibility: { activityScores: true, elementScores: true, processingSpeedMs: true, trend: true } };
  const unit = (id, tags, rt) => ({ id, tags, measures: { rt_ms: rt }, attrs: { trialId: id.split(':')[0] } });
  const plan = (id) => [{ order: 1, activityId: 'cheongbaek_flags', name: '청기백기', status: 'completed', sessionId: `${id}-s1` }];
  const recs = (date, id) => [
    { id, userId: 'S-0001', activityId: 'daily_flow', kind: 'flow', mode: 'regular', recordedAt: `${date}T00:30:00.000Z`, data: { status: 'completed', startedAt: `${date}T00:30:00.000Z`, day: date, plan: plan(id), mode: 'regular' } },
    { id: `${id}-1`, userId: 'S-0001', activityId: 'cheongbaek_flags', sessionId: `${id}-s1`, kind: 'session', mode: 'regular', recordedAt: `${date}T00:10:00.000Z`, data: { status: 'completed', flow: { dailySessionId: id, order: 1 }, units: [unit('a:1', ['COR'], 500), unit('a:2', ['COR'], 600)], raw: [], presented: [], settings: {} } },
  ];
  const open = (records, extra = {}) => {
    const screens = createResultsScreens({ frame });
    screens.showResults({ days: completedDays(records), unfinishedToday: false, getDay: (id) => getVisibleResults({ dayRecord: records.find((r) => r.id === id), records, settings: ALL }),
      trend: getVisibleTrend({ records, settings: ALL }), trendEnabled: true, back() {}, today: '2026-11-20', ...extra });
    return screens;
  };
  const chosen = (e, v) => { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); };

  it('title 기록 확인; the 날짜별 / 추이 tabs stay; the "finish all activities" sentence is gone', () => {
    open(recs('2026-11-20', 'D1'));
    expect(q('h2').textContent).toBe('기록 확인'); expect(qa('.rtab').map((b) => b.textContent)).toEqual(['날짜별', '추이']);
    expect(document.body.textContent).not.toContain('오늘 활동을 모두 마치면 볼 수 있어요');
  });
  it('weekDaysOf: Monday to Sunday of the week of a day', () => {
    expect(weekDaysOf('2026-11-20')).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22']);
    expect(weekDaysOf('2026-11-22')[0]).toBe('2026-11-16'); expect(weekDaysOf('2026-11-16')[6]).toBe('2026-11-22');
  });
  it('only this week\'s dates with a record are boxes; a date outside the week is not (more box instead)', () => {
    open([...recs('2026-11-20', 'D1'), ...recs('2026-11-10', 'D0')]);
    expect(qa('.results-day:not(.results-more)').map((b) => b.dataset.day)).toEqual(['2026-11-20']);
    expect(q('.results-more').textContent).toBe('더보기');
  });
  it('더보기 opens a calendar (date box): a date with a record shows its scores, a date without says 활동에 참여하지 않았습니다.', () => {
    open([...recs('2026-11-20', 'D1'), ...recs('2026-11-10', 'D0')]);
    expect(q('.results-date-input').hidden).toBe(true);
    q('.results-more').click();
    const input = q('.results-date-input'); expect(input.hidden).toBe(false); expect(input.type).toBe('date');
    chosen(input, '2026-11-12'); // no record
    expect(q('.results-no-participation').textContent).toBe('활동에 참여하지 않았습니다.'); expect(q('.results-day-body')).toBeNull();
    chosen(q('.results-date-input'), '2026-11-10'); // a record from before this week: same scores as the box would show
    expect(q('.results-no-participation')).toBeNull(); expect(q('.results-day-body').dataset.day).toBe('2026-11-10');
    expect(q('.results-day[aria-pressed="true"]').dataset.day).toBe('2026-11-10'); // shown as a box while selected
    chosen(q('.results-date-input'), '2026-11-20'); expect(q('.results-day-body').dataset.day).toBe('2026-11-20');
  });
  it('추이: 활동 점수 (not 활동 점수 변화), the label 활동 종류 above the list, a small checkbox per activity, a bigger drawing', () => {
    open([...recs('2026-11-19', 'D1'), ...recs('2026-11-20', 'D2')]); q('.rtab-trend').click();
    expect(q('.trend-activityScores h3').textContent).toBe('활동 점수');
    expect(q('.trend-activityScores .legend-title').textContent).toBe('활동 종류');
    expect(q('.trend-activityScores .legend-title').nextElementSibling).toBe(q('.trend-activityScores .chart-legend'));
    expect(q('.trend-activityScores .line-toggle').type).toBe('checkbox'); expect(q('.trend-activityScores .line-toggle').checked).toBe(true);
    const svg = q('.trend-activityScores svg.chart-large'); expect(svg).not.toBeNull(); expect(svg.querySelector('title')).toBeNull(); // no chart-name pop-up
    const xs = [...svg.querySelectorAll('text')].filter((t) => t.textContent === '날짜' || /^\d\d-\d\d$/.test(t.textContent));
    expect(xs.length).toBeGreaterThan(1); expect(xs.every((t) => Number(t.getAttribute('font-size')) <= 10)).toBe(true); // the date numbers and the label 날짜 are small
  });
  it('the point tooltip says that day\'s score ("12/05 · 78점" form), on hover and on keyboard focus; the old chart-name text is nowhere', () => {
    open([...recs('2026-11-19', 'D1'), ...recs('2026-11-20', 'D2')]); q('.rtab-trend').click();
    const points = qa('.trend-activityScores .chart-point'); expect(points.length).toBe(2);
    expect(points.every((p) => p.getAttribute('tabindex') === '0')).toBe(true); // reachable by keyboard
    const tip = q('.trend-activityScores .chart-tip'); expect(tip.hidden).toBe(true);
    points[0].dispatchEvent(new Event('mouseover', { bubbles: true }));
    expect(tip.hidden).toBe(false); expect(tip.textContent).toMatch(/^11\/19 · \d+점$/);
    points[0].dispatchEvent(new Event('mouseout', { bubbles: true })); expect(tip.hidden).toBe(true);
    points[1].dispatchEvent(new Event('focusin', { bubbles: true })); expect(tip.textContent).toMatch(/^11\/20 · \d+점$/);
    points[1].dispatchEvent(new Event('focusout', { bubbles: true })); expect(tip.hidden).toBe(true);
    expect(document.body.textContent + qa('[aria-label]').map((e) => e.getAttribute('aria-label')).join('')).not.toContain('활동점수변화');
  });
});
