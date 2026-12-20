// 「개별 설계」 탭: 설계자는 자기 참가자만 본다(사용자번호; 이름은 설계자에게 공개되지 않는다). 참가자를 열면 그 참가자가 받을 활동을 고르고(후보 풀을 줄이는 필터),
// 같은 주 요소 묶음에서 쓸 규칙을 정하고, 새 버전으로 저장한 뒤 「사용 지정」을 눌러야 적용된다(덧붙이기만, 지우지 않음). 배정 엔진은 그대로다.
import { h } from '../ui/dom.js';
import { ACTIVITY_IDS, ACTIVITY_NAMES, elementName } from './dictionary.js';
import { personalizationOf, resolveAllocationSettings } from './allocation.js';
import { DIFFICULTY_SCALE, difficultyOf } from './difficulty.js';
import { PLAN_RULES, PLAN_RULE_LABEL, PLAN_SCHEMA_VERSION, elementGroups, poolWithPlan, validatePlan } from './individual.js';

export const INDIVIDUAL_TEXT = Object.freeze({
  title: '개별 설계', noStore: '서버에 로그인한 설계자만 쓸 수 있는 화면이에요. 지금 모드에서는 쓸 수 없어요.',
  listNote: '내 참가자만 보여요. 이름은 설계자에게 공개되지 않아서 사용자번호만 보여요.', none: '아직 개별 선택이 없어요. 지금은 모든 활동이 후보예요(공통 설계의 배정 그대로).',
  readOnly: '관리자는 읽기만 할 수 있어요. 저장과 사용 지정은 담당 설계자만 해요.',
});

export function createIndividualPage({ planStore, getSettings, canWrite = () => true, rerender = () => {}, now = () => new Date() }) {
  const st = { code: null, draft: null, message: '', day: 2 };
  const settings = () => getSettings() ?? {};

  async function list() {
    let rows;
    try { rows = await planStore.listSubjects(); } catch (e) { return h('p', { class: 'error-fact', role: 'alert' }, e.message); }
    return h('div', { class: 'individual-list' }, h('h2', {}, INDIVIDUAL_TEXT.title), h('p', { class: 'note' }, INDIVIDUAL_TEXT.listNote),
      rows.length === 0 ? h('p', { class: 'empty' }, '담당하는 참가자가 아직 없어요.') : h('div', { class: 'table-wrap' }, h('table', { class: 'individual-subjects' },
        h('thead', {}, h('tr', {}, ['사용자번호', '기록 수', '마지막 활동', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, rows.map((r) => h('tr', { 'data-code': r.code }, h('th', { scope: 'row' }, r.code), h('td', {}, String(r.recordCount ?? 0)), h('td', {}, r.lastRecordAt ? String(r.lastRecordAt).slice(0, 10) : '-'),
          h('td', {}, h('button', { type: 'button', class: 'individual-open', 'data-user': r.code, onclick: () => { st.code = r.code; st.draft = null; st.message = ''; rerender(); } }, '열기')))))))); }

  async function detail(code) {
    let versions; let active;
    try { [versions, active] = await Promise.all([planStore.listVersions(code), planStore.getActive(code)]); } catch (e) { return h('div', {}, back(), h('p', { class: 'error-fact', role: 'alert' }, e.message)); }
    if (!st.draft) st.draft = active.document ? { activities: new Set(active.document.activities), rule: active.document.rule ?? 'none' } : { activities: new Set(ACTIVITY_IDS), rule: 'none' };
    const d = st.draft; const writable = canWrite();
    const doc = () => ({ schemaVersion: PLAN_SCHEMA_VERSION, activities: ACTIVITY_IDS.filter((a) => d.activities.has(a)), rule: d.rule });
    const groups = elementGroups(settings(), ACTIVITY_IDS); const grouped = new Set(Object.values(groups).flat());
    const row = (a) => h('li', { class: 'plan-row', 'data-act': a }, h('label', {}, h('input', { type: 'checkbox', class: 'plan-act', 'data-act': a, checked: d.activities.has(a), disabled: !writable,
      onchange: (e) => { if (e.target.checked) d.activities.add(a); else d.activities.delete(a); drawPreview(); } }), ` ${ACTIVITY_NAMES[a]}`),
      h('small', { class: 'plan-diff' }, ` · 난이도 ${difficultyOf(settings(), a) ?? '미정'}`));
    const groupBlocks = [...Object.entries(groups).map(([e, acts]) => h('section', { class: 'plan-group', 'data-element': e }, h('h4', {}, `주 요소: ${elementName(e)}`), h('ul', { class: 'plan-list' }, acts.map(row)))),
      ACTIVITY_IDS.some((a) => !grouped.has(a)) ? h('section', { class: 'plan-group', 'data-element': 'none' }, h('h4', {}, '주 요소 없음'), h('p', { class: 'note' }, '활동–요소 연결이 비어 있는 활동이에요.'), h('ul', { class: 'plan-list' }, ACTIVITY_IDS.filter((a) => !grouped.has(a)).map(row))) : null];
    const preview = h('p', { class: 'plan-preview', role: 'status' }, '');
    const dayInput = h('input', { type: 'number', min: '1', max: '999', class: 'plan-day', value: String(st.day), 'aria-label': '며칠째', onchange: (e) => { st.day = Math.max(1, Math.floor(Number(e.target.value)) || 1); drawPreview(); } });
    function drawPreview() {
      const s = settings(); const startup = resolveAllocationSettings(personalizationOf(s), {}).startupDays;
      const plan = { ...doc() };
      const pool = poolWithPlan(ACTIVITY_IDS, plan.activities.length ? plan : null, s, { dayIndex: st.day, startupDays: startup });
      preview.textContent = `${st.day}일째 후보: ${pool.map((a) => ACTIVITY_NAMES[a]).join(', ')} (${pool.length}개). 이 후보 안에서 공통 설계의 배정이 오늘 활동을 골라요.`;
    }
    const status = h('p', { class: 'plan-status', role: 'status' }, st.message);
    const note = h('input', { type: 'text', class: 'plan-note', maxlength: 200, placeholder: '이번 저장의 한 줄 메모', 'aria-label': '선택 저장 메모', disabled: !writable });
    const verRows = versions.slice().reverse().map((v) => h('tr', { 'data-version': v.version, class: v.active ? 'is-active' : '' }, h('td', {}, String(v.version)), h('td', {}, v.savedAt), h('td', { class: 'wrap' }, v.note), h('td', {}, v.active ? h('strong', { class: 'active-marker' }, '사용 중') : '-'),
      h('td', {}, h('button', { type: 'button', class: 'link plan-load', onclick: async () => { const x = await planStore.getVersion(code, v.version); if (x) { st.draft = { activities: new Set(x.document.activities), rule: x.document.rule ?? 'none' }; st.message = `버전 ${v.version}을 불러왔어요(저장하면 새 버전이 돼요).`; rerender(); } } }, '불러오기'),
        writable && !v.active ? h('button', { type: 'button', class: 'plan-activate', onclick: async () => { try { await planStore.activate(code, v.version); st.message = `버전 ${v.version}을 사용 지정했어요.`; } catch (e) { st.message = e.message; } rerender(); } }, '사용 지정') : null)));
    const el = h('div', { class: 'individual-detail', 'data-code': code }, back(), h('h2', {}, `${INDIVIDUAL_TEXT.title} · ${code}`),
      !writable ? h('p', { class: 'note' }, INDIVIDUAL_TEXT.readOnly) : null,
      h('p', { class: 'plan-current' }, active.document ? `지금 쓰는 선택: 버전 ${active.version}` : INDIVIDUAL_TEXT.none),
      h('h3', {}, '받을 활동'), h('p', { class: 'note' }, '고른 활동만 후보가 돼요. 같은 주 요소(활동–요소 연결에서 가장 큰 요소)를 쓰는 활동끼리 묶어 보여요.'), ...groupBlocks,
      h('label', { class: 'plan-rule-wrap' }, '규칙 ', h('select', { class: 'plan-rule', disabled: !writable, onchange: (e) => { d.rule = e.target.value; drawPreview(); } }, PLAN_RULES.map((r) => h('option', { value: r, selected: d.rule === r }, PLAN_RULE_LABEL[r])))),
      h('p', { class: 'note' }, `난이도 규칙은 묶음의 모든 활동에 난이도(1~5: ${Object.entries(DIFFICULTY_SCALE).map(([k, t]) => `${k} ${t}`).join(' / ')})가 정해져 있을 때만 적용돼요. 하나라도 미정이면 그 묶음은 그대로예요. 난이도는 공통 설계의 「활동 난이도」에서 입력해요.`),
      h('p', {}, '미리보기 ', dayInput, '일째'), preview,
      writable ? h('div', { class: 'save-row' }, note, h('button', { type: 'button', class: 'plan-save', onclick: async () => {
        const v = validatePlan({ ...doc(), note: note.value.trim() });
        if (!v.document) { st.message = v.errors.join(' / '); status.textContent = st.message; return; }
        try { const r = await planStore.saveVersion(code, doc(), note.value.trim()); st.message = `버전 ${r.version}으로 저장했어요. 아직 사용 중이 아니에요. 「사용 지정」을 눌러야 적용돼요.`; st.draft = null; } catch (e) { st.message = e.message; }
        rerender();
      } }, '저장 (새 버전)')) : null, status,
      h('h3', {}, '버전 기록'), versions.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'plan-versions' }, h('thead', {}, h('tr', {}, ['버전', '저장 시각', '메모', '상태', ''].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, verRows))) : h('p', { class: 'empty' }, '저장된 버전이 아직 없어요.'));
    drawPreview(); void now;
    return el;
  }
  const back = () => h('button', { type: 'button', class: 'back link individual-back', onclick: () => { st.code = null; st.draft = null; st.message = ''; rerender(); } }, '← 참가자 목록');

  return { async render() { if (!planStore) return h('div', {}, h('h2', {}, INDIVIDUAL_TEXT.title), h('p', { class: 'note individual-nostore' }, INDIVIDUAL_TEXT.noStore)); return st.code ? detail(st.code) : list(); }, state: st };
}
