// @vitest-environment jsdom
// 설계자 모드 ①→②·②→요소: 연결 행렬(토글), 가중치 줄, 결과 줄. 저장 방식(새 버전, 사용 지정 따로)은 그대로.
import { afterEach, describe, expect, it } from 'vitest';
import { createDesignerScreens } from '../../src/designer/screens.js';
import { addRow, applyTable, createEmptySettings } from '../../src/designer/model.js';
import { tagsOf } from '../../src/designer/dictionary.js';
import { LINK, WEIGHT_RULE_TEXT, disconnectUnset, setLink } from '../../src/designer/matrix.js';
import { createMemoryDesignerStore, createMemoryStorage } from '../../src/storage/index.js';
import { h, mount } from '../../src/ui/dom.js';

const ACT = 'cheongbaek_flags'; const [T1, T2] = tagsOf(ACT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (const end = Date.now() + 4000; Date.now() < end;) { const v = fn(); if (v) return v; await sleep(0); } throw new Error(`timed out: ${label}`); };
const q = (s) => document.querySelector(s);
const qa = (s) => [...document.querySelectorAll(s)];
const tog = (row, col, part = 'num') => q(`.mx-toggle[data-row="${row}"][data-col="${col}"][data-part="${part}"]`);
const click = async (el, init = {}) => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init })); await sleep(0); };
const typeIn = async (el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); await sleep(0); };

let root; let screens; let calls;
afterEach(() => { root?.remove(); root = null; });
async function open(doc, page = 'values') {
  const base = createMemoryDesignerStore({ now: () => new Date('2026-12-09T00:00:00.000Z') });
  calls = [];
  const store = new Proxy(base, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { calls.push(k); return t[k](...a); } : t[k]) });
  if (doc) await base.saveDesignerSettings({ ...doc, note: '시작' }, { activate: true });
  root = document.createElement('div'); document.body.append(root);
  screens = createDesignerScreens({ frame: (...c) => mount(root, h('main', { class: 'wrap' }, ...c)), store, recordsStorage: createMemoryStorage(), download: () => {}, readFile: async () => '', now: () => new Date('2026-12-09T00:00:00.000Z') });
  q('.activity-select'); await screens.showHome(page);
  const sel = q('.activity-select'); sel.value = ACT; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(5);
  return store;
}
const baseDoc = () => addRow(createEmptySettings(), 'calcValueMaps', ACT, 'hit');

describe('①→② matrix', () => {
  it('derives toggles from the cells, writes back to the cells and the folded tables follow; weight lines only for connected cells', async () => {
    await open(baseDoc());
    expect(q('.activity-select')).toBeTruthy(); expect(q('.picker')).toBeTruthy(); // the activity picker comes first, as before
    expect(tog('hit', T1).dataset.state).toBe('unset'); expect(tog('hit', T1).textContent).toBe('◌');
    expect(q('.wline-empty')).toBeTruthy(); expect(qa('.wline')).toHaveLength(0);
    await click(tog('hit', T1)); // 미정 -> ●
    expect(tog('hit', T1).dataset.state).toBe('on'); expect(q(`table[data-table="calcValueMaps/${ACT}/num"] input.cell[data-row="hit"][data-col="${T1}"]`).value).toBe('1'); // the old table shows the same cell
    expect(qa('.wline')).toHaveLength(1);
    await click(tog('hit', T1)); expect(tog('hit', T1).dataset.state).toBe('off'); expect(tog('hit', T1).textContent).toBe('○');
    expect(qa('.wline')).toHaveLength(0); // ○ is not connected: no weight line
    await click(tog('hit', T1)); await click(tog('hit', T1), { shiftKey: true }); expect(tog('hit', T1).dataset.state).toBe('unset'); // Shift+click = 미정
    expect(screens.draft.calcValueMaps[ACT].hit.num).toEqual({});
  });
  it('the weight-lines text, numerator and denominator on separate lines, and a single connection without an input', async () => {
    await open(baseDoc());
    expect(q('.weight-rule').textContent).toContain(WEIGHT_RULE_TEXT); expect(WEIGHT_RULE_TEXT).toBe('분모가 있으면 분자와 분모의 가중치는 각각 합 1로 환산돼요.');
    await click(tog('hit', T1));
    expect(q('.wline-pass').textContent).toContain(`${T1} 하나뿐이라 그대로 사용 (입력란 없음)`); expect(qa('.wline .wt-input')).toHaveLength(0); // single connection: no input
    await click(tog('hit', T2));
    expect(qa('.wline .wt-input').map((i) => i.dataset.col)).toEqual([T1, T2]); expect(q('.wline .wnum').textContent).toMatch(/^분자: .*× \[.*\] \+ .*× \[.*\]/);
    await click(tog('hit', 'trial_count', 'den'));
    expect(q('.wline .wden').textContent).toMatch(/^분모: trial_count × \[/); expect(q('.wline .wnum')).not.toBe(q('.wline .wden'));
  });
  it('the result line recomputes after a toggle and after a typed weight; 미정 stays 가중치 미설정, never 0', async () => {
    await open(baseDoc());
    await click(tog('hit', T1)); expect(q('.wline .wresult').textContent).toBe('결과: 가중치 미설정');
    await click(q('.mx-fill-off[data-row="hit"]')); expect(q('.wline .wresult').textContent).not.toBe('결과: 가중치 미설정');
    const before = q('.wline .wresult').textContent;
    await click(tog('hit', T2)); // two items now, no denominator: weights as typed
    const w1 = q('.wt-input[data-col="' + T1 + '"]'); await typeIn(w1, '5');
    const mid = q('.wline .wresult').textContent; expect(mid).not.toBe(before);
    await typeIn(q('.wt-input[data-col="' + T1 + '"]'), '0'); // 0 disconnects: the weight input goes away, the toggle shows ○
    expect(tog('hit', T1).dataset.state).toBe('off'); expect(qa('.wline .wt-input').length).toBeLessThan(2);
    expect(q('.validation')).toBeTruthy();
  });
  it('saving writes a NEW version with the same document shape; the version in use does not change', async () => {
    const store = await open(baseDoc());
    const activeBefore = (await store.getActiveDesignerSettings()).settingsVersion;
    await click(tog('hit', T1)); q('.save-note').value = '행렬로 연결'; q('.save').click();
    await until(() => /저장했어요/.test(q('.save-status').textContent), 'saved');
    const list = await store.listDesignerSettings(); expect(list).toHaveLength(2);
    expect((await store.getActiveDesignerSettings()).settingsVersion).toBe(activeBefore);
    const saved = await store.getDesignerSettings(2); expect(saved.calcValueMaps[ACT].hit.num).toEqual({ [T1]: 1 });
    expect(Object.keys(saved).filter((k) => !['settingsVersion', 'savedAt', 'note'].includes(k)).sort()).toEqual(Object.keys(baseDoc()).filter((k) => !['settingsVersion', 'savedAt', 'note'].includes(k)).sort());
    expect(calls.filter((c) => !['getActiveDesignerSettings', 'listDesignerSettings', 'getDesignerSettings', 'saveDesignerSettings', 'describe', 'impact'].includes(c))).toEqual([]); // only the designer store paths (permissions stay server-side)
  });
  it('a cell typed in the folded table updates the matrix', async () => {
    await open(baseDoc());
    const input = q(`table[data-table="calcValueMaps/${ACT}/num"] input.cell[data-row="hit"][data-col="${T1}"]`); await typeIn(input, '2');
    expect(tog('hit', T1).dataset.state).toBe('on'); expect(q('.mx-fold').tagName).toBe('DETAILS');
  });
});

describe('②→요소 matrix', () => {
  const doc = () => {
    let s = baseDoc();
    s = applyTable(s, `calcValueMaps/${ACT}/num`, { cells: { hit: { [T1]: 1, [T2]: 0 } } });
    s = disconnectUnset(s, 'calcValueMaps', ACT, 'hit'); // ① row complete, so ②→요소 can calculate
    s = applyTable(s, 'activityElementLinks', { cells: { [ACT]: { sustained: 0.5 } } });
    return s;
  };
  it('rows are the six elements, columns the activity values; connected cells get a line with a result; an element without a link says so', async () => {
    await open(doc(), 'elements');
    expect(qa('.matrix-table tbody tr')).toHaveLength(6);
    await click(tog('sustained', 'hit')); expect(qa('.wline[data-row="sustained"]')).toHaveLength(1); expect(q('.wline[data-row="sustained"]').textContent).toContain('하나뿐이라 그대로 사용');
    expect(q('.wline[data-row="sustained"] .wresult').textContent).toMatch(/^결과: [\d.]+$/); // the only ② value is connected: calculated at once
    await click(tog('inhibition', 'hit')); await click(q('.mx-fill-off[data-row="inhibition"]'));
    expect(q('.wline[data-row="inhibition"] .wresult').textContent).toBe('결과: 가중치 미설정'); // no 활동–요소 연결 for 억제 -> gate (the existing rule)
    expect(q('.weight-rule').textContent).toContain(WEIGHT_RULE_TEXT);
  });
  it('the activity score stage has no matrix and no 1/0 toggles (0 means maximum deduction there)', async () => {
    await open(doc(), 'score'); expect(q('.matrix-section')).toBeNull(); expect(q('.mx-toggle')).toBeNull();
  });
});

describe('활동 먼저, 단계 탭', () => {
  it('the activity picker is first, then the four stage tabs; switching a stage keeps the activity; 활동–요소 연결 stays a separate menu', async () => {
    await open(baseDoc(), 'values');
    expect(q('.designer-page h2').textContent).toBe('활동별 가중치·연결');
    const order = [...q('.designer-page').children[0].parentElement.querySelectorAll('.picker, .designer-stages')].map((e) => e.className.split(' ')[0]); expect(order).toEqual(['picker', 'frame-right-tabs']);
    expect(qa('.designer-stage').map((b) => b.textContent)).toEqual(['① → ② 계산값', '② → 지표', '② → 요소', '활동 점수']);
    expect(q('.stage-values').getAttribute('aria-selected')).toBe('true'); expect(q('.activity-select').value).toBe(ACT);
    q('.stage-indicators').click(); await sleep(5); expect(q('.stage-indicators').getAttribute('aria-selected')).toBe('true'); expect(q('.activity-select').value).toBe(ACT);
    expect(q('.nav-links')).toBeTruthy(); expect(q('.mx-fold summary').textContent).toContain('표로 보기');
  });
});

describe('②→지표 matrix', () => {
  const doc = () => {
    let s = setLink(baseDoc(), 'calcValueMaps', ACT, 'hit', 'num', T1, LINK.ON); s = disconnectUnset(s, 'calcValueMaps', ACT, 'hit');
    s = setLink(addRow(s, 'calcValueMaps', ACT, 'miss'), 'calcValueMaps', ACT, 'miss', 'num', T2, LINK.ON); s = disconnectUnset(s, 'calcValueMaps', ACT, 'miss');
    return addRow(s, 'indicatorMaps', ACT, 'ind1');
  };
  it('rows = indicators, columns = values; toggle derived from the cells; single connection as is; result line; direction select; fold follows', async () => {
    await open(doc(), 'indicators');
    expect(q('.matrix-section[data-kind="indicatorMaps"]')).toBeTruthy(); expect(q('.matrix-table thead th').textContent).toBe('지표');
    expect(tog('ind1', 'hit').dataset.state).toBe('unset'); expect(qa('.wline')).toHaveLength(0);
    await click(tog('ind1', 'hit')); expect(tog('ind1', 'hit').dataset.state).toBe('on');
    expect(q(`table[data-table="indicatorMaps/${ACT}/num"] input.cell[data-row="ind1"][data-col="hit"]`).value).toBe('1'); // the folded table shows the same cell
    expect(q('.wline-pass').textContent).toContain('hit 하나뿐이라 그대로 사용 (입력란 없음)'); expect(qa('.wline .wt-input')).toHaveLength(0);
    expect(q('.wline .wresult').textContent).toBe('결과: 가중치 미설정'); // 'miss' is still 미정
    await click(q('.mx-fill-off[data-row="ind1"]')); expect(q('.wline .wresult').textContent).toMatch(/^결과: [\d.]+$/);
    const direct = Number(q('.wline .wresult').textContent.replace('결과: ', ''));
    const sel = q('.row-dir[data-row="ind1"]'); sel.value = 'lower'; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(0);
    expect(screens.draft.indicatorMaps[ACT].ind1.direction).toBe('lower'); expect(Number(q('.wline .wresult').textContent.replace('결과: ', ''))).toBeCloseTo(1 - direct, 6);
    await click(tog('ind1', 'miss')); expect(qa('.wline .wt-input').map((i) => i.dataset.col)).toEqual(['hit', 'miss']);
    expect(q('.weight-rule').textContent).toContain(WEIGHT_RULE_TEXT);
  });
  it('an old document (no direction key on the row) opens with 높을수록 좋음 and the saving format has no new keys', async () => {
    const d = doc(); delete d.indicatorMaps[ACT].ind1.direction;
    await open(d, 'indicators'); await click(tog('ind1', 'hit'));
    expect(q('.row-dir').value).toBe('higher'); expect(Object.keys(screens.draft).sort()).toEqual(Object.keys(createEmptySettings()).sort());
  });
});

describe('활동 점수 stage', () => {
  it('groups with number inputs (no 1/0 toggles), a zero says 감점 최대, the combination list and the example score follow the inputs, the table stays folded below', async () => {
    await open(createEmptySettings(), 'score');
    expect(q('.mx-toggle')).toBeNull(); expect(q('.group-correct')).toBeTruthy(); expect(q('.group-errors')).toBeTruthy(); expect(q('.group-aux')).toBeTruthy();
    const input = (col) => q(`input.score-in[data-col="${col}"]`);
    expect(input('correct').placeholder).toBe('미정'); expect(q('.score-example-result').textContent).toMatch(/가중치 미설정|자료 부족/);
    await typeIn(input('correct'), '1'); await typeIn(input('OMI'), '0');
    expect(q('.group-correct .cell-label').textContent).toBe(''); // correct = 1: no zero label
    expect(q('tr[data-tag="OMI"] .cell-label').textContent).toBe('0 (감점 최대)'); expect(q('tr[data-tag="OMI"] .band').textContent).toBe('감점 최대(0)');
    expect(q('tr[data-combo="OMI"] td').textContent).toMatch(/^0점/);
    await typeIn(input('COM'), '0.5'); expect(q('tr[data-combo="COM"] td').textContent).toMatch(/^50점/); expect(q('tr[data-tag="COM"]').dataset.band).toBe('partial');
    expect(q(`.mx-fold table[data-table="activityScoreWeights"] input.cell[data-row="${ACT}"][data-col="COM"]`).value).toBe('0.5'); // the folded table follows
    const fold = q(`.mx-fold input.cell[data-row="${ACT}"][data-col="LAT"]`); await typeIn(fold, '1'); expect(q('input.score-in[data-col="LAT"]').value).toBe('1'); // and the other way round
    expect(screens.draft.activityScoreWeights[ACT]).toMatchObject({ correct: 1, errors: { OMI: 0, COM: 0.5, LAT: 1 } });
    expect(q('.score-example-result').textContent).toMatch(/→ \d/); // the tags that occur in the example data are still 미정 for some tags, or a number once all are set
  });
  it('a weight above the correct weight is shown as an error band and the saving format is unchanged', async () => {
    await open(createEmptySettings(), 'score'); await typeIn(q('input.score-in[data-col="correct"]'), '1'); await typeIn(q('input.score-in[data-col="LAT"]'), '3');
    expect(q('tr[data-tag="LAT"] .band').textContent).toBe('가중치 오류(맞음보다 큼)');
    expect(Object.keys(screens.draft).sort()).toEqual(Object.keys(createEmptySettings()).sort());
  });
});
