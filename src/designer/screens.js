// Designer mode (설계자 모드) screens. Plain DOM like the counselor screens. The designer settings are read and written ONLY through the storage
// object passed in (src/storage/designerStore.js); scores shown by the preview are derived on the fly and never stored.
// Editing never re-draws a page: a cell change only updates that cell, the "unsaved" mark and the message box (so clicks are never lost).
import { h, mount } from '../ui/dom.js';
import {
  ACTIVITY_IDS, ACTIVITY_NAMES, APPROX_TIME_ACTIVITIES, ELEMENT_LIST, elementName,
} from './dictionary.js';
import { retagRecord, reasonText } from './retag.js';
import { THRESHOLD_KINDS } from './thresholds.js';
import {
  ACTIVITY_SCORE_FORMULA, CELL, CELL_LABEL, zeroLabel, MAP_KINDS, TABLE_LINKS, TABLE_SCORE, TABLE_THRESHOLDS, addRow, linksReport, applyTable, cellState, createEmptySettings, getTable, isAllUnset, removeRow, tableIds, validateSettings,
} from './model.js';
import {
  allTablesCsv, cellToText, diffSettings, importTableCsv, parseSettingsJson, settingsToJson, tableToCsv, textToCell,
} from './io.js';
import { evaluateWithSettings } from './evaluate.js';
import { sampleSet } from './sample.js';
import { createIndividualPage } from './individualScreen.js';
import { DIFFICULTY_MAX, DIFFICULTY_MIN, DIFFICULTY_SCALE } from './difficulty.js';
import { BAND_LABEL, combinationRows, exampleScore, scoreTabView } from './scoreTab.js';
import { LINK, LINK_LABEL, LINK_SYMBOL, NO_DEN_RULE_TEXT, SAMPLE_NOTE, WEIGHT_RULE_TEXT, disconnectUnset, linkState, matrixView, nextLink, resultOf, setLink, setWeight, weightLines } from './matrix.js';
import { PERSONALIZATION_TABLE, clearMark, exampleCount, hasExample, marksOf } from './example.js';
import { resetAllToPreset, resetTableToPreset } from './preset.js';
import { DEFAULT_MIN_ITEMS, DEFAULT_PAIRS, MAX_PAIRS, MIN_ITEMS_RANGE, minItemCountError, reportSettingsOf } from './reportSettings.js';
import { GUARDIAN_BASE_TEXT, VISIBILITY_KEYS, VISIBILITY_LABELS, VISIBILITY_PROVISIONAL, guardianVisibilityOf, resultVisibilityOf } from '../results/visibility.js';
import { DEFAULT_RANK_RATIOS, MAIN_ELEMENT_IDS, MIN_EXPOSURE_LOAD_LIMIT, MIN_EXPOSURE_MODES, RECOMPUTE_POLICIES, SCHEDULE_MODES, minExposureReport, personalizationOf } from './allocation.js';

/** The two parts of the designer mode. 「공통 설계」 = every menu of NAV (settings versions: system structure, weights, connection map, schedule, visibility, thresholds, report); 「개별 설계」 = per participant. */
export const PARTS = Object.freeze([['common', '공통 설계'], ['individual', '개별 설계']]);
const SAMPLE_SCORE_NOTE = '예시 자료라 실제 참가자 점수가 아니에요. 값은 저장하지 않고 그때그때 계산해요.';
export const NAV = Object.freeze([
  ['weights', '활동별 가중치·연결'], ['links', '활동–요소 연결'], ['difficulty', '활동 난이도'],
  ['thresholds', '태그 기준값'], ['allocation', '개인화 배정'], ['visibility', '결과 공개 범위'], ['report', '리포트 설정'], ['history', '버전 기록'], ['io', '내보내기·가져오기'], ['preview', '재채점 미리보기'],
]);
const STATE_CLASS = { [CELL.UNSET]: 'cell-unset', [CELL.ZERO]: 'cell-zero', [CELL.VALUE]: 'cell-value' };
const json = (v) => JSON.stringify(v);

/** Short text for one scoring result. */
export const resultText = (r) => {
  if (!r) return '-';
  if (r.status === 'ok') return String(Math.round(r.value * 1000) / 1000);
  return ({ unset: r.reason === 'no_relation' ? '관계 없음' : '가중치 미설정', insufficient: '자료 부족', invalid: '가중치 오류', undecided: '미정' })[r.status] ?? r.status;
};

const EXAMPLE_TIP = '예시값(확정 전 시작값)이에요. 고치면 이 표시가 사라져요.';
const exampleBadge = () => h('span', { class: 'example-badge', title: EXAMPLE_TIP }, '예시');

export function createDesignerScreens({
  frame, store, recordsStorage, download, readFile, now = () => new Date(), onActiveChanged = () => {}, goHome = () => {}, canLeave = () => true,
  preset = null, defaults = { activitiesPerDay: 3, minutes: () => 5 }, planStore = null, canWritePlans = () => true,
}) {
  const view = { part: 'common', page: 'weights', stage: 'score', activity: ACTIVITY_IDS[0], tab: 'num' };
  let base = createEmptySettings(); // the ACTIVE version (what the app uses); the empty document when nothing was saved
  let draft = createEmptySettings(); // what is being edited
  let activeVersion = null; // the version IN USE (what participants get)
  let editingVersion = null; // the version the draft started from (saving never changes which one is in use)

  const dirty = () => json(draft) !== json(base);
  const unsavedMark = h('span', { class: 'unsaved', role: 'status' }, '');
  const activeLabel = h('strong', { class: 'active-label' }, '');
  const setActiveLabel = () => { activeLabel.textContent = `사용 중인 설정: ${activeVersion === null ? '없음(전부 미정)' : `버전 ${activeVersion}`}${editingVersion !== null && editingVersion !== activeVersion ? ` · 편집 중: 버전 ${editingVersion}(아직 사용 중 아님)` : ''}`; };
  const messages = h('div', { class: 'validation', role: 'status' });
  const refreshChrome = (tableIds_ = null) => {
    unsavedMark.textContent = dirty() ? '● 저장하지 않은 변경이 있어요' : '';
    setActiveLabel();
    const v = validateSettings(draft);
    const lines = (tableIds_ ? tableIds_.flatMap((id) => [...(v.byTable[id]?.errors ?? []).map((t) => ['error', t]), ...(v.byTable[id]?.warnings ?? []).map((t) => ['warn', t])])
      : [...v.errors.map((t) => ['error', t]), ...v.warnings.map((t) => ['warn', t])]);
    messages.replaceChildren(...(lines.length ? [h('ul', {}, lines.slice(0, 40).map(([k, t]) => h('li', { class: `msg-${k}` }, `${k === 'error' ? '⚠ 오류' : '△ 경고'}: ${t}`)))] : [h('p', { class: 'ok-msg' }, '검증 메시지가 없어요.')]));
  };

  let scopeText = '';
  async function load() {
    const active = await store.getActiveDesignerSettings();
    activeVersion = active?.settingsVersion ?? null;
    const list = await store.listDesignerSettings(); // editing starts from the NEWEST saved version so that a saved-but-not-active version is never lost by accident
    const latest = list.length ? list[list.length - 1].settingsVersion : null;
    const start = latest !== null && latest !== activeVersion ? await store.getDesignerSettings(latest) : active;
    editingVersion = start?.settingsVersion ?? null;
    base = start ?? createEmptySettings();
    draft = JSON.parse(JSON.stringify(base));
    scopeText = await Promise.resolve(store.describe?.()).catch(() => ''); // server store only: which version is in use and who it reaches
  }

  // ---------------------------------------------------------------- shell
  function shell(content) {
    const nav = h('nav', { class: 'designer-nav', 'aria-label': '설계자 메뉴' }, NAV.map(([id, label]) => h('button', {
      type: 'button', class: `nav-${id}${view.page === id ? ' current' : ''}`, 'aria-current': view.page === id ? 'page' : null,
      onclick: () => go(id),
    }, label)));
    frame(
      h('div', { class: 'banner banner-designer' }, '설계자 모드'),
      h('div', { class: 'designer-top' },
        canLeave() ? h('button', { type: 'button', class: 'designer-home link', onclick: () => { if (dirty() && !globalThis.confirm?.('저장하지 않은 변경이 있어요. 그래도 나갈까요?')) return; goHome(); } }, '← 나가기') : null,
        activeLabel, unsavedMark),
      scopeText ? h('p', { class: 'settings-scope', role: 'status' }, scopeText) : null,
      exampleCount(draft) > 0 ? h('p', { class: 'example-note', role: 'status' }, `예시 가중치로 계산됨 — 이 설정에는 확정 전 예시값 ${exampleCount(draft)}칸이 들어 있어요. 확정된 값이 아니에요.`) : null,
      h('div', { class: 'frame-top-tabs designer-parts', role: 'tablist', 'aria-label': '설계자 모드 구분' }, PARTS.map(([id, label]) => h('button', {
        type: 'button', class: `frame-tab designer-part part-${id}`, role: 'tab', 'aria-selected': String(view.part === id), onclick: () => { if (view.part !== id) { view.part = id; show(); } },
      }, label))),
      view.part === 'individual' ? h('section', { class: 'designer-page designer-individual' }, content)
      : h('div', { class: 'designer-layout' }, h('label', { class: 'designer-nav-select-wrap' }, h('span', { class: 'vh' }, '설계자 메뉴'), h('select', { class: 'designer-nav-select', 'aria-label': '설계자 메뉴', onchange: (e) => go(e.target.value) }, NAV.map(([id, label]) => h('option', { value: id, selected: view.page === id }, label)))), nav, h('section', { class: 'designer-page' }, content)));
  }
  const go = (page) => { view.page = page; show(); };

  async function show() {
    const pages = { weights: pageWeights, links: pageLinks, difficulty: pageDifficulty, thresholds: pageThresholds, allocation: pageAllocation, visibility: pageVisibility, report: pageReport, history: pageHistory, io: pageIo, preview: pagePreview };
    view.afterCell = null;
    const content = view.part === 'individual' ? await pageIndividual() : await pages[view.page]();
    shell(content);
    refreshChrome(view.tables ?? null);
  }

  // ---------------------------------------------------------------- generic editable table
  function tableEditor(id, { filter = null } = {}) {
    const t = getTable(draft, id);
    if (filter) t.rows = t.rows.filter(filter);
    const inputs = new Map();
    const head = h('tr', {}, h('th', {}, t.rowLabel), t.attrName ? h('th', {}, t.attrName) : null, t.cols.map((c) => h('th', {}, ELEMENT_LIST.some((e) => e.id === c.id) ? elementName(c.id) : (c.label ?? c.id))), t.defaults ? h('th', {}, '기본값') : null, t.id === TABLE_THRESHOLDS ? h('th', {}, '기본값') : null);
    const body = t.rows.map((r) => h('tr', { 'data-row': r.id },
      h('th', { scope: 'row' }, t.id === TABLE_SCORE ? ACTIVITY_NAMES[r.id] : (t.id === TABLE_LINKS ? ACTIVITY_NAMES[r.id] : (r.label ?? r.id)),
        r.label && r.label !== r.id && t.id !== TABLE_THRESHOLDS ? h('small', {}, ` (${r.id})`) : null),
      t.attrName ? h('td', {}, t.attrOptions ? h('select', { class: 'row-attr', 'aria-label': `${r.id} ${t.attrName}`, onchange: (e) => { draft = applyTable(draft, id, { cells: { [r.id]: currentCells(id)[r.id] }, attrs: { [r.id]: e.target.value } }); refreshChrome([id]); } }, t.attrOptions.map((o) => h('option', { value: o, selected: o === r.attr }, o))) : r.attr) : null,
      t.cols.map((c) => {
        if (t.enabled && !t.enabled(r.id, c.id)) return h('td', { class: 'cell-na', title: '이 활동에는 없는 태그' }, '—');
        const v = t.cells[r.id]?.[c.id] ?? null;
        const marked = typeof v === 'number' && t.marks?.[r.id]?.[c.id] === true;
        const input = h('input', { type: 'text', inputmode: 'decimal', class: `cell ${STATE_CLASS[cellState(v)]}${marked ? ' cell-example' : ''}`, value: cellToText(v), placeholder: '미정', 'aria-label': `${r.id} ${c.id}`, 'data-row': r.id, 'data-col': c.id, title: cellTitle(id, c.id, v) });
        const label = h('span', { class: 'cell-label' }, v === 0 ? zeroLabel(id, c.id) : '');
        input.addEventListener('change', () => { onCell(id, r.id, c.id, input); label.textContent = input.value.trim() !== '' && Number(input.value) === 0 ? zeroLabel(id, c.id) : ''; });
        inputs.set(`${r.id}\u0000${c.id}`, input);
        return h('td', {}, input, marked ? exampleBadge() : null, label);
      }),
      id === TABLE_THRESHOLDS ? h('td', { class: 'default-cell' }, r.def === null ? '(미정)' : `${r.def} ${r.attr}`) : null));
    const table = h('div', { class: 'table-wrap' }, h('table', { class: 'designer-table', 'data-table': id }, h('thead', {}, head), h('tbody', {}, body)));
    if (!preset || filter) return table;
    return h('div', { class: 'table-block' }, h('div', { class: 'table-tools' }, h('button', { type: 'button', class: 'reset-example link', 'data-table': id, onclick: () => resetTable(id) }, '예시값으로 되돌리기')), table);
  }

  /** Save `doc` as a NEW version (history is never touched) and make it the working document. */
  async function persist(doc, note) { // saving = a new immutable version; the version IN USE does not change (B2b)
    const saved = await store.saveDesignerSettings({ ...doc, note }, { activate: false });
    base = saved; draft = JSON.parse(JSON.stringify(saved)); editingVersion = saved.settingsVersion;
    return saved;
  }
  async function saveAsNewVersion(doc, note) {
    const saved = await persist(doc, note);
    await show();
    return saved;
  }
  async function resetTable(id) {
    const msg = `이 표를 예시값(시작값)으로 되돌릴까요?${dirty() ? ' 저장하지 않은 다른 변경도 함께 새 버전으로 저장돼요.' : ''} 새 버전으로 저장되고, 이전 버전은 버전 기록에 그대로 남아요.`;
    if (!globalThis.confirm?.(msg)) return;
    try { await saveAsNewVersion(resetTableToPreset(draft, preset, id), `예시값으로 되돌림: ${id}`); } catch (e) { messages.replaceChildren(h('p', { class: 'msg-error' }, `⚠ 되돌리지 못했어요: ${e.message}`)); }
  }
  async function resetAll() {
    const msg = `설정 전체를 예시값(시작값)으로 되돌릴까요?${dirty() ? ' 저장하지 않은 변경은 사라져요.' : ''} 새 버전으로 저장되고, 이전 버전은 버전 기록에 그대로 남아요.`;
    if (!globalThis.confirm?.(msg)) return;
    try { await saveAsNewVersion(resetAllToPreset(draft, preset), '예시값으로 전체 되돌림'); } catch (e) { messages.replaceChildren(h('p', { class: 'msg-error' }, `⚠ 되돌리지 못했어요: ${e.message}`)); }
  }
  const cellTitle = (id, col, v) => `${cellState(v) === CELL.ZERO ? zeroLabel(id, col) : CELL_LABEL[cellState(v)]} · 빈칸=미정, ${zeroLabel(id, col)}${id === TABLE_SCORE && col !== 'correct' ? ' · 오류 태그 칸은 가중치가 클수록 감점이 줄어요' : ''}`;
  const currentCells = (id) => getTable(draft, id).cells;
  let linksCheckRender = null;

  function onCell(id, row, col, input) {
    let value;
    try { value = textToCell(input.value); } catch (e) { input.classList.add('cell-bad'); input.title = e.message; refreshChrome([id]); view.lastBad = `${row}/${col}`; return; }
    input.classList.remove('cell-bad');
    const cells = currentCells(id);
    cells[row] = { ...(cells[row] ?? {}), [col]: value };
    const marks = JSON.parse(JSON.stringify(marksOf(draft, id)));
    if (marks[row]) delete marks[row][col]; // editing a cell removes its example marker
    draft = applyTable(draft, id, { cells: { [row]: cells[row] }, marks });
    input.parentElement?.querySelector('.example-badge')?.remove();
    input.className = `cell ${STATE_CLASS[cellState(value)]}`;
    if (id === TABLE_LINKS) linksCheckRender?.();
    view.afterCell?.(input); // a cell typed in the (folded) table: the matrix and weight lines follow
    input.title = cellTitle(id, col, value);
    refreshChrome(view.tables ?? [id]);
  }

  // ---------------------------------------------------------------- footer: save / revert
  function footer() {
    const note = h('input', { type: 'text', class: 'save-note', placeholder: '이번 저장의 한 줄 메모', 'aria-label': '저장 메모', maxlength: 200 });
    const status = h('span', { class: 'save-status', role: 'status' }, '');
    return h('div', { class: 'designer-footer' },
      messages,
      h('div', { class: 'save-row' }, note,
        h('button', { type: 'button', class: 'save', onclick: async () => {
          const v = validateSettings(draft);
          if (v.errors.length) { status.textContent = '오류가 있어서 저장할 수 없어요. 위 메시지를 확인하세요.'; return; }
          if (!note.value.trim()) { status.textContent = '한 줄 메모를 적어 주세요.'; note.focus(); return; }
          try {
            const saved = await persist(draft, note.value.trim());
            note.value = '';
            status.textContent = `버전 ${saved.settingsVersion}으로 저장했어요. 아직 사용 중이 아니에요. "버전 기록"에서 "사용 지정"을 눌러야 참가자에게 적용돼요.`;
            refreshChrome(view.tables ?? null);
            unsavedMark.textContent = '';
          } catch (e) { status.textContent = `저장하지 못했어요: ${e.message}`; }
        } }, '저장'),
        h('button', { type: 'button', class: 'revert', onclick: () => { draft = JSON.parse(JSON.stringify(base)); show(); } }, '되돌리기'), status));
  }
  const withFooter = (...nodes) => h('div', {}, ...nodes, footer());
  const activityPicker = () => h('label', { class: 'picker' }, '활동 ', h('select', { class: 'activity-select', onchange: (e) => { view.activity = e.target.value; show(); } },
    ACTIVITY_IDS.map((a) => h('option', { value: a, selected: a === view.activity }, ACTIVITY_NAMES[a]))));
  const legend = (scoreTable = false) => h('p', { class: 'legend note' }, h('span', { class: 'chip cell-unset' }, '빈칸 = 미정'), ' ', h('span', { class: 'chip cell-zero' }, scoreTable ? '0 = 감점 최대 (오류 태그 칸)' : '0 = 관계 없음'), ' ', h('span', { class: 'chip cell-value' }, '숫자 = 값'), ' · 미정은 0이 아니에요. 미정이 남으면 그 부분은 계산하지 않고 "가중치 미설정"으로 보여요.');

  // ---------------------------------------------------------------- pages
  const individual = createIndividualPage({ planStore, getSettings: () => draft, canWrite: () => canWritePlans(), rerender: () => show() });
  async function pageIndividual() {
    view.tables = [];
    return individual.render();
  }

  /** 활동 점수 탭: the activity's tag weights in the groups the scoring uses (정답 / 오류 / 보조), number inputs only (0 = 감점 최대, so NO 1/0 toggles), the per-combination list and the example score. */
  function scoreStage() {
    view.tables = [TABLE_SCORE];
    const act = view.activity;
    const box = h('section', { class: 'score-tab', 'data-activity': act });
    const fold = h('div', { class: 'score-fold-body' });
    const drawFold = () => fold.replaceChildren(tableEditor(TABLE_SCORE));
    const scoreInput = (col, value) => {
      const input = h('input', { type: 'text', inputmode: 'decimal', class: `score-in ${STATE_CLASS[cellState(value)]}`, value: cellToText(value), placeholder: '미정', 'aria-label': `${ACTIVITY_NAMES[act]} ${col} 가중치`, 'data-row': act, 'data-col': col, title: cellTitle(TABLE_SCORE, col, value) });
      const label = h('span', { class: 'cell-label' }, value === 0 ? zeroLabel(TABLE_SCORE, col) : '');
      input.addEventListener('change', () => { onCell(TABLE_SCORE, act, col, input); drawGroups(); drawFold(); });
      const marked = typeof value === 'number' && getTable(draft, TABLE_SCORE).marks?.[act]?.[col] === true;
      return h('span', { class: 'score-cell' }, input, marked ? exampleBadge() : null, label);
    };
    function drawGroups() {
      const v = scoreTabView(draft, act); const combos = combinationRows(draft, act); const ex = exampleScore(draft, act);
      const list = (rows) => h('table', { class: 'score-combos' }, h('thead', {}, h('tr', {}, ['태그 조합', '한 시행만 있다면'].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows.map((r) => h('tr', { 'data-combo': r.tags.join('+') }, h('th', { scope: 'row' }, r.label), h('td', {}, r.text)))));
      box.replaceChildren(
        h('div', { class: 'formula' }, ACTIVITY_SCORE_FORMULA.map((l) => h('p', {}, l))),
        h('p', { class: 'note' }, '이 탭에서는 0이 "관계 없음"이 아니라 "감점 최대"예요(맞음 가중치만큼 깎여요). 그래서 1/0 토글 대신 숫자 칸을 써요. 빈칸은 미정이고, 미정은 0이 아니에요.'),
        legend(true),
        h('section', { class: 'score-group group-correct' }, h('h3', {}, `${v.correct.label} (${v.correct.tags.join(', ')})`), h('p', { class: 'note' }, v.correct.note),
          h('p', {}, '맞음(공통) ', scoreInput('correct', v.correct.value), ' ', h('span', { class: 'note' }, v.correct.tags.map((t) => `${t}: ${v.correct.value === null ? '미정' : v.correct.value}`).join(' · ')))),
        h('section', { class: 'score-group group-errors' }, h('h3', {}, v.errors.label), h('p', { class: 'note' }, '가중치가 클수록 감점이 줄어요. 맞음 가중치와 같으면 감점이 없고, 0이면 감점이 가장 커요.'),
          h('table', { class: 'score-errors' }, h('thead', {}, h('tr', {}, ['태그', '뜻', '가중치', '지금 상태'].map((t) => h('th', {}, t)))),
            h('tbody', {}, v.errors.rows.map((r) => h('tr', { 'data-tag': r.tag, 'data-band': r.band }, h('th', { scope: 'row' }, r.tag), h('td', {}, r.meaning), h('td', {}, scoreInput(r.tag, r.value)), h('td', { class: 'band' }, BAND_LABEL[r.band])))))),
        v.bands.length ? h('section', { class: 'score-bands' }, h('h3', {}, '지금 값으로 나눈 묶음'), h('ul', {}, v.bands.map((g) => h('li', { 'data-band': g.band }, h('strong', {}, g.label), `: ${g.tags.join(', ')}`)))) : null,
        h('section', { class: 'score-group group-aux' }, h('h3', {}, `${v.aux.label}${v.aux.tags.length ? '' : ' (이 활동에는 없어요)'}`), v.aux.tags.length ? h('p', { class: 'note' }, `${v.aux.tags.map((t) => `${t.tag} ${t.meaning}`).join(' · ')} — ${v.aux.note}`) : null),
        h('section', { class: 'score-combos-wrap' }, h('h3', {}, '태그 조합별 계산 (시행 하나만 있다면)'),
          h('p', { class: 'note' }, '미정인 태그가 들어 있으면 점수를 계산하지 않고 "가중치 미설정"으로 보여요. 오류 태그가 겹치면 감점을 더해요 [잠정].'),
          list([combos.correct, ...combos.singles]),
          h('details', { class: 'score-pairs' }, h('summary', {}, '두 오류 태그가 겹친 경우'), list(combos.pairs))),
        h('section', { class: 'score-example' }, h('h3', {}, '예시 자료로 계산한 활동 점수'),
          h('p', { class: 'score-example-result', role: 'status' }, `내장 예시 자료(가짜 시행 ${ex.n}개: ${ex.tags.join(', ')}) → ${ex.text}`), h('p', { class: 'note' }, SAMPLE_SCORE_NOTE)));
    }
    drawGroups(); drawFold();
    view.afterCell = (input) => { drawGroups(); if (!input?.closest?.('.mx-fold')) drawFold(); };
    return [box, h('details', { class: 'mx-fold' }, h('summary', {}, '표로 보기 (모든 활동의 점수 가중치 표)'), fold)];
  }

  const mapsStage = (kind) => {
    const parts = ['num', 'den'];
    view.tables = parts.map((p) => `${kind}/${view.activity}/${p}`);
    const titles = { calcValueMaps: '① 태그 → ② 계산값', indicatorMaps: '② 계산값 → 지표', elementMaps: '② 계산값 → 요소' };
    const adder = kind === 'elementMaps' ? null : h('form', { class: 'add-row', onsubmit: (e) => { e.preventDefault(); const f = e.target; try { draft = addRow(draft, kind, view.activity, f.elements.rowid.value.trim()); show(); } catch (err) { f.querySelector('.add-error').textContent = err.message; } } },
      h('input', { name: 'rowid', placeholder: kind === 'calcValueMaps' ? '새 계산값 이름(영문)' : '새 지표 이름(영문)', 'aria-label': '새 행 이름' }), h('button', { type: 'submit', class: 'add-row-btn' }, '행 추가'), h('span', { class: 'add-error error' }, ''));
    const remover = kind === 'elementMaps' ? null : h('div', { class: 'remove-rows' }, Object.keys(draft[kind][view.activity] ?? {}).map((rid) => h('button', { type: 'button', class: 'link remove-row', onclick: () => { draft = removeRow(draft, kind, view.activity, rid); show(); } }, `${rid} 지우기`)));
    const note = kind === 'elementMaps' ? '요소는 6개로 정해져 있어요. 열은 ① 표에서 만든 ② 계산값입니다. 먼저 "활동–요소 연결"에서 이 활동이 그 요소로 가는지 정하세요.'
      : (kind === 'indicatorMaps' ? '열은 ① 표에서 만든 ② 계산값입니다.' : '열은 이 활동의 태그와 trial_count(유효 시행 수)입니다. 분모를 쓰면 비율(분자·분모 가중치 각각 합 1), 안 쓰면 합계(가중치 그대로)예요. "종류"에서 unit_ratio를 고르면 가중치가 아니라 시행 단위 비율이에요: 분자·분모 표에서 태그 칸에 1을 넣은 태그가 조건이 되고(any = 그 태그가 하나라도 있는 시행, none = 하나도 없는 시행, all = 모든 유효 시행), 값 = 분자 조건과 분모 조건을 모두 만족하는 시행 수 ÷ 분모 조건을 만족하는 시행 수예요(한 시행은 한 번만 세요, 분자 시행은 분모 시행의 일부여야 해요, 분모 시행이 0이면 자료 부족). time:mean / median / sd는 반응시간(rt_ms)의 평균 / 중앙값 / 표준편차(ms)예요: 비율 값과 섞을 수 없고 정보처리속도 요소에만 연결해요(음성 입력 활동은 대략값).');
    // ①→② and ②→요소: the connection matrix + weight lines on top; the two old tables stay below, folded ("표로 보기"), and follow every change
    const tables = h('div', { class: 'mx-tables' });
    const drawTables = () => tables.replaceChildren(h('h3', {}, '분자'), tableEditor(view.tables[0]), h('h3', {}, '분모 (비우면 합계/개수 방식)'), tableEditor(view.tables[1]));
    drawTables();
    const matrix = matrixSection(kind, { onChange: drawTables });
    view.afterCell = () => matrix.redraw();
    return [h('h3', {}, titles[kind]), h('p', { class: 'note' }, note), legend(), adder, remover, matrix,
      h('details', { class: 'mx-fold' }, h('summary', {}, '표로 보기 (분자·분모 표)'), tables)];
  };

  const STAGES = [['values', '① → ② 계산값'], ['indicators', '② → 지표'], ['elements', '② → 요소'], ['score', '활동 점수']];
  /** 활동 먼저, 그 안에서 단계 탭. The data keys are per activity already, so this is only the view state (view.activity / view.stage). */
  async function pageWeights() {
    const body = { values: () => mapsStage('calcValueMaps'), indicators: () => mapsStage('indicatorMaps'), elements: () => mapsStage('elementMaps'), score: scoreStage }[view.stage]();
    const tabs = h('div', { class: 'frame-right-tabs designer-stages', role: 'tablist', 'aria-label': '단계' }, STAGES.map(([id, label]) => h('button', {
      type: 'button', class: `frame-tab designer-stage stage-${id}`, role: 'tab', 'aria-selected': String(view.stage === id), onclick: () => { if (view.stage !== id) { view.stage = id; show(); } },
    }, label)));
    return withFooter(h('h2', {}, '활동별 가중치·연결'), activityPicker(), tabs, ...body);
  }

  /** Connection matrix (toggle per cell) + weight lines for the connected cells only + one result line per target. No new stored keys: cells are the only data. */
  function matrixSection(kind, { onChange }) {
    const box = h('section', { class: 'matrix-section', 'data-kind': kind });
    const results = []; // [{ rowId, el }] the result lines, refreshed on every change
    const refreshResults = () => { for (const r of results) { let text; try { text = resultText(resultOf(draft, kind, view.activity, r.rowId)); } catch (e) { text = '계산하지 못했어요'; } r.el.textContent = `결과: ${text}`; } };
    const apply = (next) => { draft = next; draw(); onChange(); refreshChrome(view.tables ?? null); };
    function draw() {
      const act = view.activity; const mv = matrixView(draft, kind, act);
      results.length = 0;
      const toggle = (row, col, part) => {
        const c = row.cells[col.id]; const st = c[part];
        return h('td', {}, h('button', {
          type: 'button', class: `mx-toggle cell-${st === LINK.ON ? 'value' : (st === LINK.OFF ? 'zero' : 'unset')}`, 'data-row': row.id, 'data-col': col.id, 'data-part': part, 'data-state': st,
          disabled: Boolean(c.locked) && st !== LINK.ON, title: c.locked ?? `${LINK_LABEL[st]} · 누르면 바뀌고, Shift+누르기는 미정으로 돌려요`,
          'aria-label': `${row.label} ${col.label} ${part === 'num' ? '분자' : '분모'} ${LINK_LABEL[st]}`,
          onclick: (e) => apply(setLink(draft, kind, act, row.id, part, col.id, e.shiftKey ? LINK.UNSET : nextLink(st))),
        }, LINK_SYMBOL[st]));
      };
      const matrixRows = mv.rows.filter((r) => r.hasRow || kind === 'elementMaps');
      const table = matrixRows.length === 0 || mv.cols.length === 0
        ? h('p', { class: 'empty matrix-empty' }, kind === 'calcValueMaps' ? '계산값 행이 아직 없어요. 위의 "행 추가"로 만들어 주세요.' : kind === 'indicatorMaps' ? '지표 행이 아직 없어요. 위의 "행 추가"로 만들어 주세요(열은 ① 표의 ② 계산값이에요).' : '이 활동에는 연결할 ② 계산값이 아직 없어요. 먼저 ① → ② 에서 계산값을 만들어 주세요.')
        : h('div', { class: 'table-wrap' }, h('table', { class: 'matrix-table' },
          h('thead', {}, h('tr', {}, h('th', { rowspan: 2 }, kind === 'calcValueMaps' ? '② 계산값' : (kind === 'indicatorMaps' ? '지표' : '요소')), mv.cols.map((c) => h('th', { colspan: 2 }, c.label)), h('th', { rowspan: 2 }, '')),
            h('tr', {}, mv.cols.flatMap(() => [h('th', {}, '분자'), h('th', {}, '분모')]))),
          h('tbody', {}, matrixRows.map((r) => h('tr', { 'data-row': r.id },
            h('th', { scope: 'row' }, r.label, r.mode === 'map' ? null : h('small', {}, r.mode === 'unit_ratio' ? ' (시행 집합)' : ' (시간 값)')),
            mv.cols.flatMap((c) => (r.mode === 'aggregate' ? [h('td', { class: 'cell-na' }, '—'), h('td', { class: 'cell-na' }, '—')] : [toggle(r, c, 'num'), toggle(r, c, 'den')])),
            h('td', {}, r.mode === 'map' || kind === 'elementMaps' ? h('button', { type: 'button', class: 'link mx-fill-off', 'data-row': r.id, title: '아직 미정인 칸을 모두 ○(0)로 정해요', onclick: () => apply(disconnectUnset(draft, kind, act, r.id)) }, '미정 칸 모두 ○') : null))))));
      const lines = [];
      for (const r of matrixRows) {
        const w = weightLines(draft, kind, act, r.id);
        if (w.empty) continue;
        lines.push(wline(r, w, act));
      }
      box.replaceChildren(
        h('h3', {}, '연결 행렬 (행 = 목표, 열 = 입력)'),
        h('p', { class: 'note matrix-legend' }, `${LINK_SYMBOL.on} 연결(가중치 1부터)  ${LINK_SYMBOL.off} 끊김(0, 관계 없음)  ${LINK_SYMBOL.unset} 미정(0이 아니에요). 누르면 ◌ → ● → ○ → ● 로 바뀌고, Shift+누르기는 ◌ 로 돌려요. 미정이 남은 행은 계산하지 않고 "가중치 미설정"이라고 보여요.`),
        kind === 'elementMaps' ? h('p', { class: 'note' }, '※ 활동–요소 연결(다른 메뉴)이 0이거나 미정이면 이 요소는 점수가 나지 않아요. 시간(ms) 값은 정보처리속도에만 연결할 수 있어요.') : null,
        table,
        h('h3', {}, '가중치 (연결된 칸만)'),
        h('p', { class: 'note weight-rule' }, WEIGHT_RULE_TEXT, ' ', NO_DEN_RULE_TEXT),
        h('p', { class: 'note sample-note' }, SAMPLE_NOTE),
        ...(lines.length ? lines : [h('p', { class: 'empty wline-empty' }, '연결된 칸이 아직 없어요.')]));
      refreshResults();
    }
    function wline(r, w, act) {
      const result = h('p', { class: 'wresult', role: 'status' }, '');
      results.push({ rowId: r.id, el: result });
      const head = h('strong', {}, r.label);
      if (w.mode === 'aggregate') return h('div', { class: 'wline wline-agg', 'data-row': r.id }, head, h('p', {}, `시간 값 (${w.fn}) — 입력 칸이 없어요. ${'① 표의 "종류"에서 평균·중앙값·표준편차를 골라요.'}`), result);
      if (w.mode === 'unit_ratio') {
        const cond = (m, tags) => (m === 'all' ? '전체 시행' : `${tags.join(', ')} / 조건: ${m}`);
        return h('div', { class: 'wline wline-ratio', 'data-row': r.id }, head, h('p', {}, `시행 비율 — 분자 집합: ${cond(w.numMode, w.numTags)}`), h('p', {}, `분모 집합: ${cond(w.denMode, w.denTags)}`), h('p', { class: 'note' }, '가중치 줄이 없어요. 칸은 가중치가 아니라 "집합에 포함"이에요.'), result);
      }
      const input = (part, it) => {
        const t = h('input', { type: 'text', inputmode: 'decimal', class: `wt-input cell-value${marked(part, r.id, it.col) ? ' cell-example' : ''}`, value: cellToText(it.weight), 'aria-label': `${r.label} ${part === 'num' ? '분자' : '분모'} ${it.col} 가중치`, 'data-row': r.id, 'data-col': it.col, 'data-part': part });
        t.addEventListener('change', () => {
          let v;
          try { v = textToCell(t.value); } catch (e) { t.classList.add('cell-bad'); t.title = e.message; refreshChrome(view.tables ?? null); return; }
          t.classList.remove('cell-bad');
          draft = setWeight(draft, kind, act, r.id, part, it.col, v);
          if (v === null || v === 0) { draw(); onChange(); } else { t.parentElement?.querySelector('.example-badge')?.remove(); refreshResults(); onChange(); }
          refreshChrome(view.tables ?? null);
        });
        return t;
      };
      const side = (part, list) => list.flatMap((it, i) => [i ? ' + ' : null, h('span', { class: 'witem' }, it.col, ' × [', input(part, it), ']', marked(part, r.id, it.col) ? exampleBadge() : null)]);
      const body = w.passThrough
        ? [h('p', { class: 'wpass' }, `${w.num[0].col} 하나뿐이라 그대로 사용 (입력란 없음)`)]
        : [h('p', { class: 'wnum' }, '분자: ', side('num', w.num)), w.den.length ? h('p', { class: 'wden' }, '분모: ', side('den', w.den)) : null];
      const warn = [w.numUnset ? `분자 미정 ${w.numUnset}칸 — 미정이 남은 행은 계산하지 않아요` : null, w.denUnset ? `분모를 쓰려면 모든 칸을 채우세요(미정 ${w.denUnset}칸, 관계 없으면 0)` : null].filter(Boolean);
      const dir = kind !== 'indicatorMaps' ? null : h('label', { class: 'wdir' }, '방향 ', h('select', { class: 'row-dir', 'data-row': r.id, 'aria-label': `${r.label} 방향`, onchange: (e) => {
        const t = `indicatorMaps/${act}/num`; draft = applyTable(draft, t, { cells: { [r.id]: getTable(draft, t).cells[r.id] }, attrs: { [r.id]: e.target.value } }); refreshResults(); onChange(); refreshChrome(view.tables ?? null);
      } }, ['higher', 'lower'].map((o) => h('option', { value: o, selected: (draft.indicatorMaps?.[act]?.[r.id]?.direction ?? 'higher') === o }, o === 'higher' ? '높을수록 좋음 (그대로)' : '낮을수록 좋음 (1 − 값)'))));
      return h('div', { class: `wline wline-map${w.passThrough ? ' wline-pass' : ''}`, 'data-row': r.id }, head, dir, body, warn.length ? h('p', { class: 'msg-warn wwarn' }, `△ ${warn.join(' / ')}`) : null, result);
    }
    const marked = (part, rowId, col) => getTable(draft, `${kind}/${view.activity}/${part}`).marks?.[rowId]?.[col] === true;
    box.redraw = draw;
    draw();
    return box;
  }

  async function pageLinks() {
    view.tables = [TABLE_LINKS];
    const box = h('div', { class: 'links-check' });
    linksCheckRender = () => {
      const r = linksReport(draft);
      box.replaceChildren(
        h('h3', {}, '연결표 점검'),
        h('p', { class: 'note' }, `행(활동) 합계는 주요 요소 5개의 합이에요(정보처리속도 칸은 보조 요소라 합에 넣지 않아요). 합이 1이 아니면 경고만 하고 저장은 막지 않아요.`),
        h('table', { class: 'links-sums' }, h('thead', {}, h('tr', {}, [h('th', {}, '활동'), h('th', {}, '합계'), h('th', {}, '')])),
          h('tbody', {}, [...ACTIVITY_IDS.map((a) => {
            const sum = r.rowSums[a];
            const bad = sum !== null && Math.abs(sum - 1) > 1e-6;
            return h('tr', { class: bad ? 'sum-bad' : '', 'data-activity': a }, h('th', { scope: 'row' }, ACTIVITY_NAMES[a]), h('td', { class: 'row-sum' }, sum === null ? '-' : String(sum)), h('td', {}, bad ? '△ 합이 1이 아니에요' : (sum === null ? '' : 'OK')));
          }), h('tr', { class: 'totals' }, h('th', { scope: 'row' }, '요소별 합계 (참고)'), h('td', { colspan: 2 }, MAIN_ELEMENT_IDS.map((e) => `${elementName(e)} ${r.totals[e] === null || r.totals[e] === undefined ? '미정' : r.totals[e]}`).join(' · ')))])),
        ...(r.warnings.length ? [h('ul', { class: 'links-warnings' }, r.warnings.map((w) => h('li', { class: 'msg-warn' }, `△ ${w}`)))] : []));
    };
    linksCheckRender();
    return withFooter(h('h2', {}, '활동–요소 연결'), h('p', { class: 'note' }, '칸의 값 = 그 활동이 그 요소에 기여하는 가중치(기간 집계에서 쓸 값). 0 = 관계 없음, 빈칸 = 아직 정하지 않음(미정).'), legend(), tableEditor(TABLE_LINKS), box);
  }

  async function pageThresholds() {
    view.tables = [TABLE_THRESHOLDS];
    return withFooter(h('h2', {}, '태그 기준값'),
      h('p', { class: 'note' }, '지금 앱에 들어 있는 모든 기준값과 현재 기본값입니다. 칸을 비워 두면 기본값을 써요. "(미정)"인 기본값은 아직 정해지지 않은 기준입니다.'),
      preset ? h('div', { class: 'table-tools' }, h('button', { type: 'button', class: 'reset-example link', 'data-table': TABLE_THRESHOLDS, onclick: () => resetTable(TABLE_THRESHOLDS) }, '예시값으로 되돌리기 (기준값 표 전체)')) : null,
      h('section', { class: 'threshold-group group-judgment' }, h('h3', {}, `판정 기준 (재태깅됨)`),
        h('p', { class: 'note' }, '기록된 키 입력과 소리 시각을 어떤 태그로 볼지만 정하는 값이에요. 저장하면 이미 저장된 기록도 이 기준으로 태그를 다시 만들어서 점수가 모두 다시 계산돼요(기록 당시 태그는 감사용으로만 남아요). 이미 기록된 입력 범위 안에서만 다시 판정할 수 있어요.'),
        tableEditor(TABLE_THRESHOLDS, { filter: (r) => r.kind === 'judgment' })),
      h('section', { class: 'threshold-group group-progress' }, h('h3', {}, '진행 설정 (새 세션부터 적용)'),
        h('p', { class: 'note' }, '세션이 진행되는 동안 참가자가 겪는 것(반응 창이 열려 있는 시간, 답변 제한 시간 등)을 바꾸는 값이에요. 새로 시작하는 세션부터 적용돼요. 이미 저장된 기록은 그때 쓴 값 그대로예요(그 뒤의 입력은 기록되지 않았기 때문이에요).'),
        tableEditor(TABLE_THRESHOLDS, { filter: (r) => r.kind === 'progress' })));
  }

  /** A confirmation panel (no browser dialog): which version becomes the one in use, how many participants it reaches, and what does NOT change. */
  async function askActivate(version, slot) {
    const impact = await Promise.resolve(store.impact?.()).catch(() => null);
    const reach = impact === null || impact === undefined ? '이 설정을 쓰는 참가자 수를 알 수 없어요.' : `이 설정이 적용되는 참가자: ${impact}명`;
    slot.replaceChildren(h('div', { class: 'activate-confirm card', role: 'alertdialog', 'aria-label': '사용 지정 확인' },
      h('h3', {}, `버전 ${version}을 사용 지정할까요?`),
      h('p', { class: 'activate-from' }, `지금 사용 중: ${activeVersion === null ? '없음' : `버전 ${activeVersion}`} → 앞으로 사용: 버전 ${version}`),
      h('p', { class: 'activate-reach' }, reach),
      h('ul', { class: 'activate-warnings' },
        h('li', {}, '이미 모인 기록은 바뀌지 않아요. 각 기록은 만들어질 때 쓴 설정 버전을 그대로 유지해요.'),
        h('li', {}, '프로그램 도중에 바꾸면 앞으로의 세션이 점수를 계산하고 활동을 배정하는 방식이 달라져요.')),
      h('div', { class: 'small-row' },
        h('button', { type: 'button', class: 'activate-yes', onclick: async () => {
          try { const doc = await store.activateDesignerSettings(version); activeVersion = doc.settingsVersion; onActiveChanged(doc); await show(); } catch (e) { slot.replaceChildren(h('p', { class: 'msg-error', role: 'alert' }, `사용 지정하지 못했어요: ${e.message}`)); }
        } }, `버전 ${version} 사용 지정`),
        h('button', { type: 'button', class: 'activate-no link', onclick: () => slot.replaceChildren() }, '취소'))));
  }

  async function pageHistory() {
    view.tables = [];
    const list = await store.listDesignerSettings();
    const confirmSlot = h('div', { class: 'activate-slot' });
    const a = h('select', { class: 'cmp-a', 'aria-label': '비교 A' }, list.map((x) => h('option', { value: x.settingsVersion }, `버전 ${x.settingsVersion}`)));
    const b = h('select', { class: 'cmp-b', 'aria-label': '비교 B' }, list.map((x, i) => h('option', { value: x.settingsVersion, selected: i === list.length - 1 }, `버전 ${x.settingsVersion}`)));
    const out = h('div', { class: 'cmp-out' });
    const status = h('p', { class: 'save-status', role: 'status' }, '');
    return h('div', {}, h('h2', {}, '버전 기록'), h('p', { class: 'note' }, '"저장"은 새 버전만 만들고 사용 중인 설정은 바꾸지 않아요. 아래에서 "사용 지정"을 눌러야 참가자에게 적용돼요. 버전은 지워지지 않아요.'),
      list.length === 0 ? h('p', { class: 'empty' }, '저장된 버전이 아직 없어요.') : h('div', { class: 'table-wrap' }, h('table', { class: 'versions' },
        h('thead', {}, h('tr', {}, ['버전', '저장 시각', '작성자', '메모', '상태', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, list.slice().reverse().map((x) => h('tr', { 'data-version': x.settingsVersion, class: x.active ? 'is-active' : '' }, h('td', {}, x.settingsVersion), h('td', {}, x.savedAt), h('td', {}, x.authorCode ?? '-'), h('td', { class: 'wrap' }, x.note),
          h('td', {}, x.active ? h('strong', { class: 'active-marker' }, '사용 중') : '-'),
          h('td', {}, x.active ? null : h('button', { type: 'button', class: 'activate', onclick: () => askActivate(x.settingsVersion, confirmSlot) }, '사용 지정'))))))),
      confirmSlot,
      preset ? h('div', { class: 'reset-all-box' }, h('button', { type: 'button', class: 'reset-example-all', onclick: () => resetAll() }, '전체를 예시값으로 되돌리기'), h('span', { class: 'note' }, ' 새 버전으로 저장돼요. 이전 버전은 지워지지 않아요.')) : null,
      list.length >= 2 ? h('div', { class: 'compare' }, h('h3', {}, '두 버전 비교'), a, ' ↔ ', b, h('button', { type: 'button', class: 'compare-btn', onclick: async () => {
        const [x, y] = await Promise.all([store.getDesignerSettings(Number(a.value)), store.getDesignerSettings(Number(b.value))]);
        out.replaceChildren(diffView(diffSettings(x, y), `버전 ${a.value} → 버전 ${b.value}`));
      } }, '비교'), out) : null, status);
  }

  const diffView = (diff, title) => h('div', { class: 'diff' }, h('p', {}, `${title}: 바뀐 칸 ${diff.length}개`),
    diff.length ? h('table', { class: 'diff-table' }, h('thead', {}, h('tr', {}, ['표', '행', '열', '이전', '이후'].map((t) => h('th', {}, t)))),
      h('tbody', {}, diff.slice(0, 200).map((d) => h('tr', {}, h('td', {}, d.table), h('td', {}, d.row), h('td', {}, d.col), h('td', {}, d.before === null ? '미정' : String(d.before)), h('td', {}, d.after === null ? '미정' : String(d.after)))))) : null,
    diff.length > 200 ? h('p', { class: 'note' }, '처음 200칸만 보여요.') : null);

  async function pageIo() {
    view.tables = [];
    const status = h('p', { class: 'io-status', role: 'status' }, '');
    const preview = h('div', { class: 'import-preview' });
    const tableSel = h('select', { class: 'csv-table', 'aria-label': '내보낼 표' }, tableIds(draft).filter((id) => { const t = getTable(draft, id); return t.rows.length && t.cols.length; }).map((id) => h('option', { value: id }, id)));
    const stage = (settings, warnings, label) => {
      const diff = diffSettings(draft, settings);
      const v = validateSettings(settings);
      preview.replaceChildren(h('h3', {}, `가져오기 미리보기: ${label}`), diffView(diff, '현재 편집 중인 설정과 비교'),
        ...(warnings.length ? [h('ul', {}, warnings.map((w) => h('li', { class: 'msg-warn' }, `△ ${w}`)))] : []), ...(v.warnings.length ? [h('p', { class: 'note' }, `검증 경고 ${v.warnings.length}개 (적용한 뒤 각 표에서 확인하세요)`)] : []),
        h('button', { type: 'button', class: 'apply-import', onclick: () => { draft = settings; preview.replaceChildren(); status.textContent = '편집 중인 설정에 적용했어요. 저장해야 쓰기 시작해요.'; refreshChrome(); } }, '적용(아직 저장은 아니에요)'),
        h('button', { type: 'button', class: 'cancel-import link', onclick: () => preview.replaceChildren() }, '취소'));
    };
    const fileInput = h('input', { type: 'file', class: 'import-file', accept: '.json,.csv,application/json,text/csv', 'aria-label': '가져올 파일' });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0]; if (!file) return;
      try {
        const text = await (readFile ? readFile(file) : file.text());
        if (/\.csv$/i.test(file.name)) {
          const r = importTableCsv(draft, text); stage(r.settings, r.warnings, `${file.name} (${r.tableId})`);
        } else {
          const r = parseSettingsJson(text);
          if (!r.settings) { preview.replaceChildren(h('ul', {}, r.errors.map((e) => h('li', { class: 'msg-error' }, `⚠ ${e}`)))); return; }
          stage(r.settings, [], file.name);
        }
        status.textContent = '';
      } catch (e) { preview.replaceChildren(h('p', { class: 'msg-error' }, `⚠ 가져올 수 없어요: ${e.message}`)); }
    });
    return h('div', {}, h('h2', {}, '내보내기·가져오기'),
      h('h3', {}, '내보내기'), h('p', { class: 'note' }, '편집 중인 설정을 내보내요(저장 여부와 상관없이). CSV는 엑셀에서 고칠 수 있어요: 빈칸=미정, 0=관계 없음.'),
      h('div', { class: 'small-row' },
        h('button', { type: 'button', class: 'export-json', onclick: () => download(settingsToJson(draft), `audhat-designer-settings-v${draft.settingsVersion}.json`) }, 'JSON (전체)'),
        h('button', { type: 'button', class: 'export-csv-all', onclick: () => { for (const f of allTablesCsv(draft)) download(f.text, f.filename); } }, 'CSV (모든 표)'),
        tableSel, h('button', { type: 'button', class: 'export-csv-one', onclick: () => download(tableToCsv(getTable(draft, tableSel.value)), `designer-${tableSel.value.replaceAll('/', '_')}.csv`) }, '이 표만 CSV')),
      h('h3', {}, '가져오기'), h('p', { class: 'note' }, 'JSON(전체 문서) 또는 CSV(표 하나)를 고르면 바뀌는 칸을 먼저 보여 줘요. 적용해도 저장하기 전에는 앱에 영향이 없어요.'), fileInput, preview, status);
  }

  async function pagePreview() {
    view.tables = [];
    const out = h('div', { class: 'preview-out' });
    const source = h('select', { class: 'preview-source', 'aria-label': '자료' }, h('option', { value: 'sample' }, '내장 예시 자료 (가짜 시행)'), h('option', { value: 'records' }, '저장된 기록 (이 브라우저)'));
    const compute = async () => {
      const rows = []; const unitSections = [];
      if (source.value === 'sample') {
        for (const [act, units] of Object.entries(sampleSet())) rows.push({ act, n: units.length, unitsDraft: units, unitsActive: units });
      } else {
        const recs = recordsStorage ? await recordsStorage.getRecords({ kind: 'session' }) : [];
        const groups = {};
        for (const r of recs) { if (!Array.isArray(r.data?.units)) continue; (groups[r.activityId] ??= []).push(r); }
        for (const [act, list] of Object.entries(groups)) {
          const cuts = list.map((r) => ({ r, draft: retagRecord(r, draft), active: retagRecord(r, base) }));
          rows.push({ act, n: list.length, unitsDraft: cuts.flatMap((c) => c.draft.units), unitsActive: cuts.flatMap((c) => c.active.units), cuts });
          for (const c of cuts.slice(0, 20)) unitSections.push({ act, ...c });
        }
      }
      const results = rows.map((r) => {
        let d; let a; let err = null;
        try { d = evaluateWithSettings(draft, r.act, r.unitsDraft); a = evaluateWithSettings(base, r.act, r.unitsActive); } catch (e) { err = e.message; }
        return { ...r, d, a, err };
      });
      out.replaceChildren(h('p', { class: 'note' }, `초안(편집 중) ↔ 사용 중(${activeVersion === null ? '없음' : `버전 ${activeVersion}`}). 저장된 기록은 원자료에서 태그를 다시 만들어 계산해요. 아무것도 저장하지 않아요.${results.length === 0 ? ' 자료가 없어요.' : ''}`),
        ...results.map((r) => h('div', { class: 'preview-activity', 'data-activity': r.act }, h('h3', {}, `${ACTIVITY_NAMES[r.act]} (${source.value === 'sample' ? '시행' : '기록'} ${r.n}${source.value === 'sample' ? '개' : '개'})`),
          hasExample(draft, r.act) ? h('p', { class: 'example-note' }, '예시 가중치로 계산됨') : null,
          r.err ? h('p', { class: 'msg-error' }, `계산할 수 없어요: ${r.err}`) : previewTable(r))),
        ...(unitSections.length ? [h('h3', {}, '단위별 태그: 기록 당시 / 사용 중 기준값 / 초안 기준값')] : []),
        ...unitSections.map((u) => unitTable(u)));
    };
    const tagsText = (t) => t.join('+');
    const unitTable = ({ act, r, draft: d, active: a }) => h('div', { class: 'unit-preview', 'data-record': r.id ?? '' },
      h('h4', {}, `${ACTIVITY_NAMES[act]} · ${r.recordedAt ?? ''} · ${r.mode ?? ''}`),
      !d.canRetag ? h('p', { class: 'note retag-note' }, `${reasonText(d.reason)} → 기록 당시 태그 그대로 (다시 태깅할 수 없어요)`) : null,
      h('table', { class: 'preview-table unit-diff' }, h('thead', {}, h('tr', {}, ['단위', '기록 당시', '사용 중 기준값', '초안 기준값'].map((t) => h('th', {}, t)))),
        h('tbody', {}, d.audit.slice(0, 60).map((x, i) => { const act0 = a.audit[i]; const changed = tagsText(x.tags) !== tagsText(x.tagsAtRecording) || tagsText(x.tags) !== tagsText(act0?.tags ?? x.tags);
          return h('tr', { class: changed ? 'changed' : '' }, h('td', {}, x.id), h('td', {}, tagsText(x.tagsAtRecording)), h('td', {}, tagsText(act0?.tags ?? x.tagsAtRecording)), h('td', {}, tagsText(x.tags))); }))),
      d.audit.length > 60 ? h('p', { class: 'note' }, `처음 60개 단위만 보여요 (전체 ${d.audit.length}개).`) : null);
    const previewTable = ({ act, d, a }) => {
      const approx = (v, text) => (v?.status === 'ok' && v.type === 'time_ms' && APPROX_TIME_ACTIVITIES.includes(act) ? `${text} (음성 입력이면 대략값)` : text);
      const lines = [['활동 점수', resultText(d.activityScore), resultText(a.activityScore)]];
      for (const [k, v] of Object.entries(d.values)) if (k !== 'trial_count') lines.push([`② ${k}`, approx(v, resultText(v)), approx(a.values[k], resultText(a.values[k]))]);
      for (const [k, v] of Object.entries(d.indicators)) lines.push([`지표 ${k}`, resultText(v), resultText(a.indicators[k])]);
      for (const e of ELEMENT_LIST) lines.push([`요소 ${e.name}`, resultText(d.elements[e.id]), resultText(a.elements[e.id])]);
      return h('table', { class: 'preview-table' }, h('thead', {}, h('tr', {}, ['항목', '초안', '사용 중'].map((t) => h('th', {}, t)))),
        h('tbody', {}, lines.map(([n, x, y]) => h('tr', { class: x !== y ? 'changed' : '' }, h('td', {}, n), h('td', {}, x), h('td', {}, y)))));
    };
    return h('div', {}, h('h2', {}, '재채점 미리보기'), h('p', { class: 'note' }, '점수는 저장된 원자료에서 태그를 다시 만들고 그때그때 계산한 값이에요. 저장하기 전에 효과를 볼 수 있어요.'), h('label', {}, '자료 ', source), h('button', { type: 'button', class: 'preview-run', onclick: compute }, '계산'), out);
  }


  // ---------------------------------------------------------------- 개인화 배정 (personalization allocation settings)
  // ---------------------------------------------------------------- 결과 공개 범위 (Phase R2): what a participant sees, after ALL activities of the day are done
  /** 활동 난이도: one optional number per activity (1~5, one decimal; empty = 미정). Used only by the 개별 설계 rule; nothing else reads it. */
  async function pageDifficulty() {
    view.tables = [];
    const cur = () => draft.activityDifficulty ?? {};
    const setDiff = (a, text) => {
      const next = { ...cur() };
      const t = String(text).trim();
      if (t === '') delete next[a]; else { const n = Math.round(Number(t) * 10) / 10; next[a] = Number.isFinite(n) ? n : t; }
      draft = { ...draft };
      if (Object.keys(next).length) draft.activityDifficulty = next; else delete draft.activityDifficulty;
      refreshChrome(null);
    };
    return withFooter(h('h2', {}, '활동 난이도'),
      h('p', { class: 'note' }, `활동마다 1~5(소수 한 자리까지)로 적어요. 빈칸은 미정이에요. 개별 설계의 「난이도 규칙」이 같은 주 요소를 쓰는 활동끼리 비교할 때만 써요. 점수 계산에는 쓰지 않아요. 눈금: ${Object.entries(DIFFICULTY_SCALE).map(([k, t]) => `${k} = ${t}`).join(' / ')}`),
      h('div', { class: 'table-wrap' }, h('table', { class: 'difficulty-table' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, '활동'), h('th', { scope: 'col' }, '난이도'))),
        h('tbody', {}, ACTIVITY_IDS.map((a) => h('tr', { 'data-act': a }, h('th', { scope: 'row' }, ACTIVITY_NAMES[a]),
          h('td', {}, h('input', { type: 'number', class: 'diff-in cell-' + (cur()[a] === undefined ? 'unset' : 'value'), 'data-act': a, min: String(DIFFICULTY_MIN), max: String(DIFFICULTY_MAX), step: '0.1', value: cur()[a] === undefined ? '' : String(cur()[a]),
            'aria-label': `${ACTIVITY_NAMES[a]} 난이도`, placeholder: '미정', onchange: (e) => setDiff(a, e.target.value) }))))))));
  }

  async function pageVisibility() {
    view.tables = [];
    const cur = () => resultVisibilityOf(draft);
    const set = (key, value) => { draft = { ...draft, resultVisibility: { ...cur(), [key]: value } }; refreshChrome([]); };
    const gcur = () => guardianVisibilityOf(draft);
    const gset = (key, value) => { draft = { ...draft, guardianVisibility: { ...gcur(), [key]: value } }; refreshChrome(null); };
    const guardian = h('section', { class: 'guardian-visibility', 'data-field': 'guardianVisibility' }, h('h3', {}, '보호자 열람 범위'),
      h('p', { class: 'note' }, '보호자 화면은 아직 없어요. 지금은 설정만 저장하고, 버전 기록에 남아요. 설정이 없으면 가장 좁은 범위(날짜별 참여 여부만, 점수 없음)예요.'),
      h('p', { class: 'guardian-base' }, h('strong', {}, '항상 보임: '), GUARDIAN_BASE_TEXT),
      ...VISIBILITY_KEYS.map((key) => h('div', { class: 'visibility-field', 'data-field': `guardian-${key}` }, h('label', {}, h('input', { type: 'checkbox', class: `gvis-${key}`, checked: gcur()[key], onchange: (e) => gset(key, e.target.checked) }), ` ${VISIBILITY_LABELS[key]}`),
        key === 'processingSpeedMs' ? h('small', { class: 'note' }, ' 점수와 섞이지 않고 따로 보여요.') : null,
        key === 'trend' ? h('small', { class: 'note' }, ' 켜져 있는 종류만 날짜별로 이어서 보여요.') : null)));
    return withFooter(h('div', { class: 'visibility-page' }, h('h2', {}, '결과 공개 범위'),
      h('p', { class: 'note' }, '참가자는 그날의 활동을 모두 마친 뒤에만 결과를 볼 수 있어요. 아래에서 무엇을 보여 줄지 정해요. 저장하면 새 설정 버전이 돼요.'),
      VISIBILITY_PROVISIONAL ? h('p', { class: 'provisional-note', role: 'note' }, h('span', { class: 'provisional-badge' }, '잠정'), ' 기본값은 활동 점수와 날짜별 변화(추이)가 켜져 있어요. 추이 탭은 활동 점수나 요소 점수 중 하나라도 켜져 있어야 보여요. 확정 전 값이에요.') : null,
      ...VISIBILITY_KEYS.map((key) => h('div', { class: 'visibility-field', 'data-field': key }, h('label', {}, h('input', { type: 'checkbox', class: `vis-${key}`, checked: cur()[key], onchange: (e) => set(key, e.target.checked) }), ` ${VISIBILITY_LABELS[key]}`),
        key === 'processingSpeedMs' ? h('small', { class: 'note' }, ' 점수와 섞이지 않고 따로 보여요.') : null,
        key === 'trend' ? h('small', { class: 'note' }, ' 켜져 있는 종류만 날짜별로 이어서 보여요.') : null)), guardian));
  }

  // ---------------------------------------------------------------- 리포트 설정 (B2b): report.pairs and report.gapThreshold, versioned with the rest
  async function pageReport() {
    view.tables = [];
    const cur = () => reportSettingsOf(draft);
    const write = (patch) => {
      const next = { ...(draft.report ?? {}), ...patch };
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
      draft = { ...draft };
      if (Object.keys(next).length) draft.report = next; else delete draft.report;
      refreshChrome([]);
    };
    const setPairs = async (pairs) => { write({ pairs: pairs.length ? pairs : undefined }); await show(); };
    const gap = h('input', { type: 'number', class: 'report-gap', min: 1, max: 100, step: 1, 'aria-label': '격차 기준(%p)', value: cur().gapProvisional ? '' : String(Math.round(cur().gapThreshold * 1000) / 10), placeholder: String(Math.round(cur().gapThreshold * 100)),
      onchange: (e) => { const t = e.target.value.trim(); if (t === '') { write({ gapThreshold: undefined }); show(); return; } const n = Number(t); write({ gapThreshold: Number.isFinite(n) ? n / 100 : t }); refreshChrome([]); } });
    const minErr = h('p', { class: 'field-error report-min-error', role: 'alert' });
    const minShown = (v) => { minErr.textContent = minItemCountError(v); };
    minShown(draft.report?.minItemCount);
    const minInput = h('input', { type: 'number', class: 'report-min-items', step: 1, 'aria-label': '문항 수 경고 기준(문항)', 'aria-describedby': 'report-min-error',
      value: draft.report?.minItemCount === undefined ? '' : String(draft.report.minItemCount), placeholder: String(cur().minItemCount),
      onchange: (e) => { const t = e.target.value.trim(); if (t === '') { write({ minItemCount: undefined }); show(); return; } const n = Number(t); const v = Number.isFinite(n) ? n : t; write({ minItemCount: v }); if (minItemCountError(v) === '') show(); else { minShown(v); refreshChrome(); } } });
    minErr.id = 'report-min-error';
    const pairs = cur().pairs;
    const sel = (value, onchange, label) => h('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) }, ACTIVITY_IDS.map((x) => h('option', { value: x, selected: x === value }, ACTIVITY_NAMES[x])));
    const edit = (i, patch) => setPairs(pairs.map((p, k) => (k === i ? { ...p, ...patch } : p)));
    return withFooter(h('div', { class: 'report-settings-page' }, h('h2', {}, '리포트 설정'),
      h('p', { class: 'note' }, '상담가 리포트의 "짝 활동 비교"에 쓰는 설정이에요. 저장하면 다른 설정과 함께 새 버전이 돼요.'),
      h('div', { class: 'field report-gap-field' }, h('label', {}, '격차 기준(%p) ', gap), cur().gapProvisional ? h('span', { class: 'provisional-badge', title: '비워 두면 임시 기본값을 써요' }, '임시 기본값') : null,
        h('small', { class: 'note' }, ` 두 활동의 태그 비율 차이가 이 값 이상이면 리포트에서 표시해요. 비워 두면 임시 기본값 ${Math.round(cur().gapThreshold * 100)}%p를 써요.`)),
      h('div', { class: 'field report-min-field' }, h('label', {}, '문항 수 경고 기준(문항) ', minInput), cur().minItemProvisional ? h('span', { class: 'provisional-badge', title: '비워 두면 임시 기본값을 써요' }, '임시 기본값') : null,
        h('small', { class: 'note' }, ` 한 활동 기록의 문항 수가 이 값보다 적으면 상담가 화면에 "문항 수가 적어 참고용" 경고를 보여요. ${MIN_ITEMS_RANGE.min}~${MIN_ITEMS_RANGE.max}의 정수만 쓸 수 있고, 비워 두면 임시 기본값 ${DEFAULT_MIN_ITEMS}문항을 써요.`), minErr),
      h('h3', {}, '짝 활동 목록'), cur().pairsProvisional ? h('p', { class: 'provisional-note' }, h('span', { class: 'provisional-badge' }, '임시 기본값'), ' 아직 정하지 않아서 기본 짝을 써요. 아래를 고치면 이 목록이 대신 쓰여요.') : null,
      h('div', { class: 'table-wrap' }, h('table', { class: 'pairs-table' }, h('thead', {}, h('tr', {}, ['왼쪽 활동', '오른쪽 활동', '이름(비우면 자동)', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, pairs.map((p, i) => h('tr', { 'data-pair': p.id ?? `pair-${i + 1}` }, h('td', {}, sel(p.left, (v) => edit(i, { left: v }), '왼쪽 활동')), h('td', {}, sel(p.right, (v) => edit(i, { right: v }), '오른쪽 활동')),
          h('td', {}, h('input', { type: 'text', class: 'pair-label', maxlength: 60, value: p.label ?? '', 'aria-label': '짝 이름', onchange: (e) => edit(i, { label: e.target.value.trim() || undefined }) })),
          h('td', {}, h('button', { type: 'button', class: 'pair-remove', onclick: () => setPairs(pairs.filter((_, k) => k !== i)) }, '빼기'))))))),
      h('div', { class: 'small-row' },
        h('button', { type: 'button', class: 'pair-add', disabled: pairs.length >= MAX_PAIRS, onclick: () => { const ids = new Set(pairs.map((p) => p.id)); let n = pairs.length + 1; while (ids.has(`pair-${n}`)) n += 1; setPairs([...pairs, { id: `pair-${n}`, left: ACTIVITY_IDS[0], right: ACTIVITY_IDS[1] }]); } }, '짝 추가'),
        h('button', { type: 'button', class: 'pairs-default link', onclick: () => setPairs([]) }, '기본 짝으로 되돌리기')),
      h('p', { class: 'note' }, `기본 짝: ${DEFAULT_PAIRS.map((p) => p.label).join(' / ')}`)));
  }

  async function pageAllocation() {
    view.tables = [];
    view.tables = ['personalization'];
    const p = () => personalizationOf(draft);
    const marked = (field) => marksOf(draft, PERSONALIZATION_TABLE)?.[field]?.value === true;
    const set = (field, value) => {
      const next = { ...p() };
      const empty = value === null || value === undefined || (Array.isArray(value) && (value.length === 0 || value.every((x) => x === null)));
      if (empty) delete next[field]; else next[field] = value;
      draft = clearMark({ ...draft }, PERSONALIZATION_TABLE, field, 'value');
      if (Object.keys(next).length) draft.personalization = next; else delete draft.personalization;
      refreshChrome(['personalization']);
      drawMinCheck?.();
    };
    const num = (text) => { const t = String(text).trim(); if (t === '') return null; const n = Number(t); return Number.isFinite(n) && n >= 0 ? n : NaN; };
    const field = (name, label, control, note = null) => h('div', { class: 'alloc-field', 'data-field': name },
      h('label', {}, h('span', { class: 'alloc-label' }, label), control), marked(name) ? exampleBadge() : null, note ? h('small', { class: 'note' }, ` ${note}`) : null);
    const numInput = (name, getter, setter, placeholder) => {
      const input = h('input', { type: 'text', inputmode: 'decimal', class: 'cell', 'data-input': name, value: getter() ?? '', placeholder: placeholder ?? '미정', 'aria-label': name });
      input.addEventListener('change', () => { const v = num(input.value); if (Number.isNaN(v)) { input.classList.add('cell-bad'); return; } input.classList.remove('cell-bad'); setter(v); input.closest('.alloc-field')?.querySelector('.example-badge')?.remove(); });
      return input;
    };
    const ratios = h('span', { class: 'alloc-ratios' }, [0, 1, 2, 3, 4].map((i) => h('label', { class: 'alloc-ratio' }, `순위 ${i + 1} `, numInput(`rankRatios.${i + 1}`, () => p().rankRatios?.[i] ?? null, (v) => {
      const arr = Array.from({ length: 5 }, (_, k) => p().rankRatios?.[k] ?? null); arr[i] = v; set('rankRatios', arr);
    }, String(DEFAULT_RANK_RATIOS[i])))));
    const inRank = (e) => !Array.isArray(p().elementsInRanking) || p().elementsInRanking.includes(e);
    const elems = h('span', { class: 'alloc-elements' }, MAIN_ELEMENT_IDS.map((e) => h('label', {}, h('input', { type: 'checkbox', 'data-element': e, checked: inRank(e), onchange: () => {
      const cur = MAIN_ELEMENT_IDS.filter((x) => (x === e ? !inRank(e) : inRank(x)));
      set('elementsInRanking', cur.length === MAIN_ELEMENT_IDS.length ? null : cur);
    } }), ` ${elementName(e)} `)));
    const minutes = h('span', { class: 'alloc-minutes' }, ACTIVITY_IDS.map((a) => h('label', { class: 'alloc-minute' }, `${ACTIVITY_NAMES[a]} `, numInput(`minutes.${a}`, () => p().minutesPerActivity?.[a] ?? null, (v) => {
      const o = { ...(p().minutesPerActivity ?? {}) }; if (v === null) delete o[a]; else o[a] = v; set('minutesPerActivity', Object.keys(o).length ? o : null);
    }, String(defaults.minutes(a))))));
    const selectOf = (name, options, current, onPick) => h('select', { 'data-input': name, 'aria-label': name, onchange: (e) => { onPick(e.target.value); e.target.closest('.alloc-field')?.querySelector('.example-badge')?.remove(); } },
      [h('option', { value: '', selected: current === '' }, '미정(기본값)'), ...options.map(([v, l]) => h('option', { value: v, selected: v === current }, l))]);
    const policy = selectOf('recomputePolicy', RECOMPUTE_POLICIES.map((x) => [x, { once: '한 번만 (처음 배정할 때 고정)', weekly: '주 1회', daily: '매일' }[x]]), p().recomputePolicy ?? '', (v) => set('recomputePolicy', v || null));
    const consecutive = selectOf('avoidConsecutiveDays', [['true', '피함(가능하면)'], ['false', '상관없음']], p().constraints?.avoidConsecutiveDays === undefined || p().constraints?.avoidConsecutiveDays === null ? '' : String(p().constraints.avoidConsecutiveDays), (v) => {
      const c = { ...(p().constraints ?? {}) }; if (v === '') delete c.avoidConsecutiveDays; else c.avoidConsecutiveDays = v === 'true'; set('constraints', Object.keys(c).length ? c : null);
    });
    const tie = h('input', { type: 'text', class: 'alloc-tiebreak', 'data-input': 'tiebreak', value: (p().tiebreak ?? []).join(', '), placeholder: ACTIVITY_IDS.join(', '), 'aria-label': 'tiebreak' });
    tie.addEventListener('change', () => { const list = tie.value.split(',').map((x) => x.trim()).filter(Boolean); set('tiebreak', list.length ? list : null); tie.closest('.alloc-field')?.querySelector('.example-badge')?.remove(); });

    const minBox = h('div', { class: 'min-exposure-check', role: 'status' });
    const drawMinCheck = () => {
      const r = minExposureReport(p(), defaults, ACTIVITY_IDS);
      minBox.className = `min-exposure-check${r.warn ? ' warn' : ''}`;
      minBox.textContent = `최소 노출 합계 ${r.sum} ÷ (하루 활동 수 × 기간 일수 = ${r.capacity}) = ${r.ratio}${r.warn ? ` △ ${MIN_EXPOSURE_LOAD_LIMIT} 넘어요: 최소 노출이 너무 많아 배정이 거의 고정돼요` : ''}`;
    };
    const minimums = h('span', { class: 'alloc-minexp' }, ACTIVITY_IDS.map((a) => h('label', { class: 'alloc-minute' }, `${ACTIVITY_NAMES[a]} `, numInput(`minExposure.${a}`, () => p().minExposure?.[a] ?? null, (v) => {
      const o = { ...(p().minExposure ?? {}) }; if (v === null) delete o[a]; else o[a] = v; set('minExposure', Object.keys(o).length ? o : null); drawMinCheck();
    }, '1'))));
    const minMode = selectOf('minExposureMode', MIN_EXPOSURE_MODES.map((x) => [x, { reserve: '예약 (매일 한 칸을 모자란 활동에)', end: '끝에 몰아서 (기간 끝에 남은 칸이 모자란 활동 수와 같을 때)' }[x]]), p().minExposureMode ?? '', (v) => set('minExposureMode', v || null));
    const schedule = () => (Array.isArray(p().daySchedule) ? p().daySchedule : []);
    const scheduleBox = h('div', { class: 'alloc-schedule', 'data-field': 'daySchedule' });
    const drawSchedule = () => {
      const rows = schedule();
      const edit = (i, key, parse) => (e) => { const next = schedule().map((r) => ({ ...r })); const v = parse(e.target.value); next[i][key] = v; set('daySchedule', next); };
      const intOrNull = (t) => { const n = num(t); return Number.isNaN(n) ? null : n; };
      scheduleBox.replaceChildren(
        h('p', { class: 'note' }, '날짜별 일정(선택). 비워 두면 쓰지 않아요. 날짜는 참가자의 첫 기록일이 1일이에요. 앞의 줄이 먼저 적용돼요.'),
        rows.length ? h('table', { class: 'schedule-table' }, h('thead', {}, h('tr', {}, ['시작일', '끝일', '방식', '활동 수', '활동당 분', '하루 합계 분', ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, rows.map((r, i) => h('tr', { 'data-row': i },
            h('td', {}, h('input', { type: 'text', class: 'cell', 'data-input': 'fromDay', value: r.fromDay ?? '', onchange: edit(i, 'fromDay', (t) => intOrNull(t)) })),
            h('td', {}, h('input', { type: 'text', class: 'cell', 'data-input': 'toDay', value: r.toDay ?? '', onchange: edit(i, 'toDay', (t) => intOrNull(t)) })),
            h('td', {}, h('select', { 'data-input': 'mode', onchange: edit(i, 'mode', (t) => t) }, SCHEDULE_MODES.map((m) => h('option', { value: m, selected: m === r.mode }, { all: '전부', rotation: '순환', allocation: '배정' }[m])))),
            h('td', {}, h('input', { type: 'text', class: 'cell', 'data-input': 'count', value: r.count ?? '', placeholder: '기본', onchange: edit(i, 'count', (t) => intOrNull(t)) })),
            h('td', {}, h('input', { type: 'text', class: 'cell', 'data-input': 'minutes', value: r.minutes ?? '', placeholder: '기본', onchange: edit(i, 'minutes', (t) => intOrNull(t)) })),
            h('td', {}, h('input', { type: 'text', class: 'cell', 'data-input': 'totalMinutes', value: r.totalMinutes ?? '', placeholder: '없음', 'aria-label': '하루 합계 분 (채우면 활동당 시간 = 합계 ÷ 그날 활동 수)', onchange: edit(i, 'totalMinutes', (t) => intOrNull(t)) })),
            h('td', {}, h('button', { type: 'button', class: 'link remove-schedule', onclick: () => { const next = schedule().filter((_, k) => k !== i); set('daySchedule', next.length ? next : null); drawSchedule(); } }, '지우기')))))) : null,
        h('button', { type: 'button', class: 'add-schedule', onclick: () => {
          const last = schedule().reduce((m, r) => Math.max(m, r.toDay ?? 0), 0);
          set('daySchedule', [...schedule(), { fromDay: last + 1, toDay: last + 1, mode: 'allocation' }]); drawSchedule();
        } }, '줄 추가'), marked('daySchedule') ? exampleBadge() : null);
    };
    drawSchedule();
    drawMinCheck();

    return withFooter(h('h2', {}, '개인화 배정'),
      h('div', { class: 'formula' },
        h('p', {}, '요소 점수가 낮은 순서(1위 = 가장 낮음)로 5개 요소에 순위를 매기고, 순위별 비율(예: 6:5:4:3:3)을 목표 노출 비율로 삼아요.'),
        h('p', {}, '활동 노출 = 활동당 분 × 활동–요소 연결 가중치. 누적 노출 비율이 목표 비율에 가장 가까워지도록 그날의 활동을 하나씩 고릅니다.'),
        h('p', { class: 'note' }, '정확도(비율)형 요소 점수만 순위에 들어가요. 반응시간(ms)형 점수는 순위에 쓰지 않아요. 빈칸 = 기본값을 써요(칸 안의 흐린 숫자). 연결표가 다 채워지지 않았거나 점수가 없으면 순환(로테이션)으로 대신해요.')),
      field('rankRatios', '순위별 목표 비율', ratios, '순위 1 = 점수가 가장 낮은 요소'),
      field('elementsInRanking', '순위를 매길 요소', elems, '정보처리속도는 순위에서 제외'),
      field('activitiesPerDay', '하루 활동 수', numInput('activitiesPerDay', () => p().activitiesPerDay ?? null, (v) => set('activitiesPerDay', v), String(defaults.activitiesPerDay))),
      field('minutesPerActivity', '활동당 분', minutes, '기본 = 활동 시간 예산의 목표 시간'),
      field('startupDays', '시작 기간 (일)', numInput('startupDays', () => p().startupDays ?? null, (v) => set('startupDays', v), '0'), '자료가 쌓이기 전 순환만 하는 날 수'),
      field('recomputePolicy', '순위 다시 계산', policy, '기본: 한 번만(처음 배정하는 날 순위를 정해 계속 써요)'),
      field('avoidConsecutiveDays', '연속된 날 같은 활동', consecutive, '같은 활동을 하루에 두 번은 절대 안 줘요'),
      field('weeklyCapPerActivity', '활동별 주당 상한', numInput('weeklyCapPerActivity', () => p().constraints?.weeklyCapPerActivity ?? null, (v) => {
        const c = { ...(p().constraints ?? {}) }; if (v === null) delete c.weeklyCapPerActivity; else c.weeklyCapPerActivity = v; set('constraints', Object.keys(c).length ? c : null);
      }, '없음'), '비우면 상한 없음'),
      field('activityScoreInfluence', '활동 점수 영향 λ', numInput('activityScoreInfluence', () => p().activityScoreInfluence ?? null, (v) => set('activityScoreInfluence', v), '0'), '0 = 끔. 클수록 같은 요소를 맡은 활동 중 점수가 낮은 활동을 더 선호'),
      field('tiebreak', '동점일 때 순서', tie, '활동 ID를 쉼표로'),
      field('activityScoreWindowDays', '활동 점수·누적 노출 기간 (일)', numInput('activityScoreWindowDays', () => p().activityScoreWindowDays ?? null, (v) => set('activityScoreWindowDays', v), '7'), '배정 날짜 직전 n일 안의 기록만 써요 (1 이상의 정수)'),
      field('minExposure', '활동별 최소 노출 (횟수)', minimums, '기본 1 = 기간 안에 한 번은 · 0 = 보장 없음'),
      field('minExposureWindowDays', '최소 노출 기간 (일)', numInput('minExposureWindowDays', () => p().minExposureWindowDays ?? null, (v) => set('minExposureWindowDays', v), '7'), '활동 점수 기간과는 따로예요'),
      field('minExposureMode', '최소 노출 방식', minMode, '기본: 예약'),
      minBox,
      scheduleBox);
  }

  return {
    NAV,
    state: view,
    async showHome(page = 'weights') { // old page ids (values / indicators / elements / score) now mean a stage tab inside 활동별 가중치·연결
      await load(); view.part = 'common';
      if (STAGES.some(([id]) => id === page)) { view.page = 'weights'; view.stage = page; } else view.page = page;
      await show();
    },
    get draft() { return draft; },
    isEmpty: () => isAllUnset(draft),
  };
}

export { MAP_KINDS };
