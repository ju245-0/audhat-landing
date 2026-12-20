// The counselor subject frame, following the old desktop app (docs/legacy_counselor_ui_reference.md), now laid out as 상세 (세션 기록 | 결과 | 비교) and 추이.
// Pure drawing: the numbers come from ./model.js (buildReport helpers). Nothing here stores a score; sections the web data cannot support stay in the
// navigation marked "준비 중" with a one-line reason. The day picker is built here but placed by the caller (the top bar shared by all tabs).
import { h } from '../../ui/dom.js';
import { ACTIVITY_NAMES } from '../../designer/dictionary.js';
import { EXAMPLE_NOTE } from '../../designer/evaluate.js';
import { barChart, lineChart } from '../../results/charts.js';
import { participationText } from '../data.js';
import { dayOptionText } from '../consult/model.js';
import { ELEMENT_BARS, EMPTY_ELEMENT_NOTICE, STATUS_LABEL, TREND_TABS, blockStats, elementsEmpty, evaluateGroups, exampleUsed, flagText, groupDaySessions, monthsOf, rawTable, smallNOf, seriesTable, sessionKpis, sessionsOfActivity, tagDistribution, trendSeries, trialTable, weeklyActivityTrend } from './model.js';
import { MARKER_LEGEND, dashOf, lineColor, trendChart } from './trendChart.js';
import { instructionItems, songItems, timelineChart, voiceItems } from './timelineChart.js';
import { recordDrawing } from './recordViews.js';
import { createComparePanel } from './comparePanel.js';
import { createPivotPanel } from './pivotPanel.js';
import { countsText, rawDataRows, resultText } from './rawData.js';
import { NO_DOCUMENT_NOTE, READ_ONLY_NOTE, weightsStatus } from './weightsStatus.js';
import { PREDICATE_NOTE, SONG_PRESS_KINDS, WORD_STATE_LABEL, instructionTable, songTable, visualFor, voiceTable } from './visuals.js';

/** 상세 tab: its three sub-tabs. (요약 and 추이 are the other top tabs of the counselor screen; see consult/screens.js.) */
export const DETAIL_TABS = Object.freeze([{ id: 'records', label: '세션 기록' }, { id: 'results', label: '결과' }, { id: 'compare', label: '비교' }]);
/** 상세 > 결과: the sub-tabs (the old left menu, same ids and same panels). `ready:false` sections stay in the list with the reason. */
export const RESULT_TABS = Object.freeze([
  { id: 'overview', label: '개요', ready: true }, { id: 'raw', label: 'raw data', ready: true }, { id: 'blocks', label: '블록별 수행', ready: true }, { id: 'errors', label: '오류 유형 분포', ready: true },
  { id: 'traits', label: '수행 특성', ready: false, why: '수행 특성을 말로 풀어 주는 문구 틀이 아직 정해지지 않았어요. 문구는 해석 가드를 통과한 것만 쓸 수 있어요.' },
  { id: 'list', label: '문항 목록', ready: true }, { id: 'detail', label: '문항 상세', ready: true }, { id: 'deep', label: '세부 분석', ready: true }, { id: 'quality', label: '데이터 품질', ready: true },
  { id: 'period', label: '기간별 추이', ready: true }, { id: 'memo', label: '상담가 메모', ready: true }, { id: 'draft', label: '채점 결과 (참고용 초안)', ready: true },
]);
const LIMITS = '이 화면의 수치는 이 기록 하나에서 계산한 참고 값이에요. 진단·판단의 근거가 아니고, 문항 수가 적으면 우연의 영향이 커요. 난이도와 환경에 따라 달라질 수 있어요.';
const DISCLAIMER = '이 화면은 기록된 원자료를 정리해 보여 줘요. 장애를 확정하거나 치료 효과를 입증하지 않아요.';
const MS = (v) => (v === null || v === undefined ? '자료 없음' : `${Math.round(v)} ms`);
const DURATION = (ms) => (ms === null || ms === undefined ? '자료 없음' : (ms >= 60000 ? `약 ${Math.round(ms / 60000)}분` : `약 ${Math.round(ms / 1000)}초`));
const PCT = (v) => (v === null || v === undefined ? '자료 없음' : `${Math.round(v * 100)}%`);
const nameOf = (id) => ACTIVITY_NAMES[id] ?? id;
const notReady = (label, why) => h('div', { class: 'frame-notready', role: 'status' }, h('strong', {}, `${label} · 준비 중`), h('span', {}, ` ${why}`));
const table = (head, rows, cls = '') => h('div', { class: 'frame-table-wrap' }, h('table', { class: `frame-table ${cls}`.trim() }, h('thead', {}, h('tr', {}, head.map((t) => h('th', { scope: 'col' }, t)))),
  h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))));
const tile = (label, value, cls = '') => h('div', { class: `frame-kpi ${cls}`.trim() }, h('span', { class: 'frame-kpi-label' }, label), h('strong', { class: 'frame-kpi-value' }, value));

/** A chart with a table toggle and (while the chart shows) a visually hidden table for screen readers. */
export function chartWithTable({ chart, head, rows, caption, cls = '' }) {
  let showTable = false;
  const build = typeof chart === 'function' ? chart : () => chart;
  let lastW = 0; let slot = null;
  const fit = () => { const w = Math.max(240, Math.floor(slot?.clientWidth || 0) || 600); if (Math.abs(w - lastW) < 8 && slot?.firstChild) return; lastW = w; slot?.replaceChildren(build(w)); };
  const holder = h('div', { class: `chart-box frame-chart ${cls}`.trim() });
  const toggle = h('button', { type: 'button', class: 'chart-table-toggle link', 'aria-pressed': 'false', onclick: () => { showTable = !showTable; draw(); } }, '표로 보기');
  const tbl = (hidden) => h('div', { class: hidden ? 'vh' : 'frame-table-wrap' }, h('table', { class: 'frame-table chart-table' }, h('caption', {}, caption),
    h('thead', {}, h('tr', {}, head.map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))));
  function draw() {
    toggle.textContent = showTable ? '그래프로 보기' : '표로 보기'; toggle.setAttribute('aria-pressed', String(showTable));
    if (showTable) { slot = null; holder.replaceChildren(tbl(false)); return; }
    slot = h('div', { class: 'chart-scroll' }); lastW = 0;
    holder.replaceChildren(slot, tbl(true)); fit();
    if (typeof globalThis.ResizeObserver === 'function') new globalThis.ResizeObserver(fit).observe(slot);
  }
  draw();
  return h('div', { class: 'frame-chart-wrap' }, h('div', { class: 'frame-chart-bar' }, toggle), holder);
}

/**
 * The detail view of one participant: 상세 (세션 기록 | 결과 | 비교) and 추이. It has no participant list, no test / demo tabs and no settings picker:
 * the day is chosen in the 「날짜 선택」 box (one option per DAY; `dayPick`, placed by the caller in the shared top bar) and the scores use the settings in force.
 * Returns { root, dayPick, show(top) }: show('detail' | 'trend') picks what the root shows and returns the root (the caller mounts it).
 * @param {object} o  { code, bundle: {records, log, settings}, st, ui, hooks: { again, print, exclude, revoke, addNote, settingsLabel } }
 */
export function createSubjectDetail({ code, bundle, st, ui, hooks }) {
  const { records, log, settings } = bundle;
  const groups = groupDaySessions(records);
  const excludedIds = st.applyExclusions ? log.excludedRecordIds : [];
  const selectedUsed = settings.selected.settingsUsed;
  const egroups = evaluateGroups(groups, { settings: settings.selected.document, excludedIds, selectedUsed });
  const doc = settings.selected.document;
  const smallN = smallNOf(doc);
  const ensure = () => {
    if (!egroups.some((g) => g.id === ui.groupId)) ui.groupId = egroups.at(-1)?.id ?? null; // newest first by default
    if (ui.top !== 'trend') ui.top = 'detail';
    if (ui.tab !== 'records' && ui.tab !== 'results' && ui.tab !== 'compare') ui.tab = 'records';
    if (ui.activity !== 'all' && ui.activity !== 'weights' && !(ui.activity in ACTIVITY_NAMES)) ui.activity = 'all';
  };
  const cur = () => egroups.find((g) => g.id === ui.groupId) ?? null;
  const exInfo = new Map();
  for (const n of log.notes) if (n.entryType === 'exclusion') exInfo.set(n.recordId, n); else if (n.entryType === 'exclusion_revoked') exInfo.delete(n.recordId);
  const excludedSet = new Set(log.excludedRecordIds);

  const root = h('div', { class: 'frame-root' });

  // ---- 날짜 선택: ONE full-width select, one option per DAY (a day with resumed parts is one option); newest first
  const left = h('div', { class: 'cx-day-pick' });
  function drawLeft() {
    const rev = egroups.slice().reverse();
    const sessSelect = h('select', { id: 'cx-day-select', class: 'frame-session-select cx-day-select', onchange: (e) => { ui.groupId = e.target.value; drawAll(); } },
      rev.length ? rev.map((g) => h('option', { value: g.id, selected: g.id === ui.groupId }, dayOptionText(records, g))) : h('option', { value: '' }, '(기록 없음)'));
    left.replaceChildren(h('label', { for: 'cx-day-select' }, '날짜 선택'), sessSelect);
  }

  // ---- right
  const rightTabs = h('div', { class: 'frame-right-tabs', role: 'tablist', 'aria-label': '상세 보기' });
  const body = h('div', { class: 'frame-body' });
  function drawRightTabs() {
    rightTabs.hidden = ui.top === 'trend';
    rightTabs.replaceChildren(...DETAIL_TABS.map((t) => h('button', { type: 'button', class: `frame-tab right-tab right-${t.id}`, role: 'tab', 'aria-selected': String(ui.tab === t.id), onclick: () => { ui.tab = t.id; drawAll(); } }, t.label)));
  }

  // ---------------------------------------------------------------- 세션 기록
  function excludeControls(s) {
    const isEx = excludedSet.has(s.record.id);
    const msg = h('span', { class: 'reason-msg', role: 'alert' });
    if (isEx) return h('span', { class: 'row-actions' }, h('button', { type: 'button', class: 'unexclude', onclick: async () => { try { await hooks.revoke(s.record.id); } catch (e) { msg.textContent = e.message; } } }, '제외 취소'), msg);
    if (st.reasonFor === s.record.id) {
      const reason = h('input', { type: 'text', class: 'reason-input', maxlength: 500, placeholder: '제외하는 이유 (필수)', 'aria-label': '제외 사유' });
      return h('span', { class: 'row-actions reason-form' }, reason,
        h('button', { type: 'button', class: 'exclude-confirm', onclick: async () => { if (!reason.value.trim()) { msg.textContent = '제외 사유를 적어 주세요.'; return; } try { st.reasonFor = null; await hooks.exclude(s.record.id, reason.value.trim()); } catch (e) { msg.textContent = e.message; } } }, '제외하기'),
        h('button', { type: 'button', class: 'exclude-cancel link', onclick: () => { st.reasonFor = null; drawAll(); } }, '취소'), msg);
    }
    return h('span', { class: 'row-actions' }, h('button', { type: 'button', class: 'exclude', onclick: () => { st.reasonFor = s.record.id; drawAll(); } }, '리포트에서 제외'));
  }
  function recordsPanel(g) {
    if (!g) return h('div', {}, h('p', { class: 'empty' }, '세션을 골라 주세요.'), h('h3', {}, '상담가 메모'), memoPanel());
    const all = g.sessions;
    const evals = new Map(g.evals.map((s) => [s.record.id, s]));
    return h('div', { class: 'frame-records' },
      h('p', { class: 'frame-session-head' }, dayOptionText(records, g)),
      g.corrected ? h('p', { class: 'note' }, `정정 ${g.excluded.length}건 반영: 제외 표시한 활동은 아래 표에는 보이지만 점수에는 들어가지 않아요.`) : null,
      all.length === 0 ? h('p', { class: 'empty' }, '이 세션에는 활동 기록이 없어요.') : all.map((r, i) => {
        const s = evals.get(r.id) ?? { record: r };
        const rows = trialTable(r);
        const part = r.data?.evaluation?.participation ?? g.plan.find((p) => p.activityId === r.activityId)?.participation ?? null;
        return h('section', { class: `frame-activity-rec${excludedSet.has(r.id) ? ' is-excluded' : ''}`, 'data-activity': r.activityId },
          h('h3', {}, `[${r.data?.flow?.order ?? i + 1}] ${nameOf(r.activityId)} - ${STATUS_LABEL[r.data?.status === 'in_progress' ? 'in_progress' : (r.partial || (r.data?.status && r.data.status !== 'completed') ? 'interrupted' : 'completed')]}${excludedSet.has(r.id) ? ' · 제외됨' : ''}`),
          excludedSet.has(r.id) ? h('p', { class: 'excluded-badge note' }, `제외됨 · ${exInfo.get(r.id)?.counselorCode ?? '-'} · ${(exInfo.get(r.id)?.createdAt ?? '').replace('T', ' ').slice(0, 16)} · ${exInfo.get(r.id)?.reason ?? ''}`) : null,
          excludeControls({ record: r }),
          recordDrawing(r, { chartWithTable }), // the 5 timeline activities get their own drawing above the trial table (practice items are not drawn)
          rows.length ? table(['번호', '블록', '자극', '응답', '반응시간(ms)', '결과', '값', '태그', '비고'], rows.map((x) => [x.n, x.block, x.stimulus, x.response, x.rt, x.result, x.value, x.tags, x.note]), 'raw-trials') : h('p', { class: 'empty' }, '문항 기록이 없어요.'),
          h('p', { class: 'frame-participation' }, `참여도 평가: ${participationText(part)}`));
      }),
      g.flow ? h('p', { class: 'frame-daily-eval' }, `오늘의 활동 평가: ${g.flow.data?.dailyEvaluation?.text ? g.flow.data.dailyEvaluation.text : '-'}`) : null,
      h('h3', {}, '상담가 메모'), memoPanel());
  }

  // ---------------------------------------------------------------- 활동별 결과
  const activityPills = (g) => {
    const present = new Set(g?.evals.map((s) => s.record.activityId) ?? []);
    const planned = g?.plan.map((p) => p.activityId) ?? [];
    const ids = [...new Set([...Object.keys(ACTIVITY_NAMES)])];
    return [{ id: 'all', label: '전체' }, { id: 'weights', label: '가중치 현황' },
      ...ids.map((a) => ({ id: a, label: nameOf(a), has: present.has(a) || planned.includes(a) }))];
  };
  function resultsHeader(g) {
    const first = egroups[0]?.day ?? '-'; const last = egroups.at(-1)?.day ?? '-';
    return h('div', { class: 'frame-results-head' },
      h('p', {}, h('strong', {}, `${code}`), ` · 훈련 기간 ${first} ~ ${last}`),
      h('button', { type: 'button', class: 'save-pdf no-print', onclick: () => hooks.print() }, '리포트 저장 (PDF)'));
  }
  function pillsRow(g) {
    return h('div', { class: 'frame-pills no-print', role: 'tablist', 'aria-label': '활동' }, activityPills(g).map((p) => h('button', {
      type: 'button', class: `frame-pill pill-${p.id}`, role: 'tab', 'aria-selected': String(ui.activity === p.id), disabled: p.disabled === true, title: p.why ?? null, 'data-activity': p.id,
      onclick: () => { ui.activity = p.id; ui.section = p.id === 'all' || p.id === 'weights' ? 'overview' : ui.section; drawAll(); },
    }, p.label)));
  }
  function overviewAll(g) {
    if (!g) return h('p', { class: 'empty' }, '세션을 골라 주세요.');
    const rows = g.plan.length ? g.plan.map((p) => { const s = g.evals.find((x) => x.record.activityId === p.activityId); return [p.order ?? '-', p.name, STATUS_LABEL[p.status] ?? p.status, s ? s.counted.length : '-', scoreText(g, p.activityId, doc)]; })
      : g.sessions.map((r, i) => { const s = g.evals.find((x) => x.record.id === r.id); return [i + 1, nameOf(r.activityId), r.partial ? '중단' : '완료', s ? s.counted.length : '-', scoreText(g, r.activityId, doc)]; });
    return h('div', { class: 'frame-all' }, h('h3', {}, '전체'), h('p', { class: 'note' }, '활동 점수는 활동마다 따로 봐요. 활동끼리 합산하거나 순위를 매기지 않아요.'),
      table(['순번', '활동', '상태', '시행 수', '활동 점수(참고)'], rows), exampleNoteFor(g, doc));
  }
  function exampleNoteFor(g, d) { return g.evals.some((s) => exampleUsed(d, s.record.activityId)) ? h('p', { class: 'note example-note' }, EXAMPLE_NOTE) : null; }
  function scoreText(g, a, d) { const v = g.scores[a]; if (!v || v.status === 'none') return '기록 없음'; if (v.status === 'unset') return '가중치 미설정'; return `${Math.round(v.value)}점${exampleUsed(d, a) ? ' (예시 가중치로 계산됨)' : ''}`; }

  function resultTabsRow() {
    return h('div', { class: 'frame-right-tabs result-tabs', role: 'tablist', 'aria-label': '결과 항목' }, RESULT_TABS.map((t) => h('button', {
      type: 'button', class: `frame-tab frame-side-item side-${t.id}`, role: 'tab', 'data-section': t.id, 'aria-selected': String(ui.section === t.id), 'aria-current': String(ui.section === t.id), title: t.ready ? null : t.why,
      onclick: () => { ui.section = t.id; drawAll(); },
    }, t.ready ? t.label : `${t.label} (준비 중)`)));
  }

  function activityPanel(g, activityId) {
    const list = sessionsOfActivity(g, activityId);
    if (list.length === 0) return h('p', { class: 'empty frame-no-record' }, `${nameOf(activityId)}: 기록 없음`);
    if (ui.which >= list.length) ui.which = 0;
    const s = list[ui.which];
    const picker = list.length > 1 ? h('label', { class: 'frame-which' }, '이 세션의 활동 기록 ', h('select', { class: 'which-select', onchange: (e) => { ui.which = Number(e.target.value); drawAll(); } }, list.map((x, i) => h('option', { value: i, selected: i === ui.which }, `${i + 1}번째 · ${x.record.recordedAt.slice(11, 16)}`)))) : null;
    const sec = RESULT_TABS.find((x) => x.id === ui.section) ?? RESULT_TABS[0];
    const panel = sec.ready ? sectionPanel(g, s, sec.id) : notReady(sec.label, sec.why);
    return h('div', { class: 'frame-section', 'data-section': sec.id }, h('h3', {}, `${nameOf(activityId)} · ${sec.label}`), picker, panel);
  }

  function sectionPanel(g, s, id) {
    const k = sessionKpis(s, g, smallN);
    const trials = () => trialTable(s.record);
    if (id === 'overview') return overviewPanel(g, s, k);
    if (id === 'raw') return rawPanel(s.record);
    if (id === 'list') { const rows = trials(); return rows.length ? table(['번호', '블록', '자극', '응답', '반응시간(ms)', '결과', '태그', '비고'], rows.map((x) => [x.n, x.block, x.stimulus, x.response, x.rt, x.result, x.tags, x.note])) : h('p', { class: 'empty' }, '문항 기록이 없어요.'); }
    if (id === 'detail') return detailPanel(s);
    if (id === 'blocks') return blocksPanel(s);
    if (id === 'errors') return errorsPanel(s);
    if (id === 'deep') return deepPanel(s);
    if (id === 'quality') return qualityPanel(s, k);
    if (id === 'period') return periodPanel(s.record.activityId);
    if (id === 'memo') return memoPanel(s);
    if (id === 'draft') return draftPanel(g, s);
    return null;
  }

  function overviewPanel(g, s, k) {
    const bars = ELEMENT_BARS(s);
    const aScore = g.scores[s.record.activityId];
    return h('div', { class: 'frame-overview' },
      k.aborted ? h('p', { class: 'frame-warn', role: 'status' }, '끝까지 진행되지 않아 일부 문항만 기록됨') : null,
      k.invalid ? h('p', { class: 'frame-warn', role: 'status' }, `무효 문항 ${k.invalid}개는 점수에서 빠졌어요.`) : null,
      k.small ? h('p', { class: 'frame-warn small-n', role: 'status' }, `문항 수가 적어 참고용입니다(n=${k.smallN}). 수치는 경향을 보는 용도로만 참고하세요.${k.provisional ? ` (기준 ${k.threshold}문항 미만 · 임시 기본값이에요)` : ''}`) : null,
      h('div', { class: 'frame-kpis' }, tile('완료 문항 / 전체 문항', `${k.completedTrials} / ${k.totalTrials}`), tile('세션 완료 여부', k.statusLabel), tile('총 소요 시간', DURATION(k.durationMs)),
        tile('평균 문항 수행 시간', MS(k.meanRt)), tile('활동 완료율', PCT(k.completionRate))),
      h('h4', {}, '평가 영역별 결과'),
      chartWithTable({ chart: (width) => barChart({ items: bars.map((b) => (b.status === 'ok' ? { label: `${b.name}`, value: b.value } : { label: b.name, value: null, valueText: '해석 불가 · 가중치 미설정 또는 자료 없음' })), title: '평가 영역별 결과', width }), head: ['요소', '결과'], rows: bars.map((b) => [b.name, b.status === 'ok' ? `${Math.round(b.value)}점` : '해석 불가 · 가중치 미설정 또는 자료 없음']), caption: '평가 영역별 결과' }),
      h('p', { class: 'note' }, `활동 점수(참고): ${scoreText(g, s.record.activityId, doc)}`), exampleNoteFor(g, doc),
      h('h4', {}, '데이터 품질 요약'), qualitySummary(k),
      h('details', { class: 'frame-limits' }, h('summary', {}, '이 활동의 해석 한계 보기'), h('p', {}, LIMITS)),
      h('p', { class: 'note frame-disclaimer' }, DISCLAIMER));
  }
  const qualitySummary = (k) => h('ul', { class: 'frame-quality' }, [`무효 문항 ${k.invalid}개`, `건너뜀 ${k.facts.skips}회`, `다시 시작 ${k.facts.interruptions}회`, `창 이탈 ${k.facts.focusLosses}회`, `창을 벗어남 ${k.facts.pageAways}회`, k.facts.speechAnswers ? `음성 인식 오류 ${k.facts.speechErrors}회` : null].filter(Boolean).map((t) => h('li', {}, t)));

  function detailPanel(s) {
    const rows = trialTable(s.record);
    if (!rows.length) return h('p', { class: 'empty' }, '문항 기록이 없어요.');
    if (ui.trial >= rows.length) ui.trial = 0;
    const t = rows[ui.trial]; const d = t.detail;
    const pick = h('label', {}, '문항 ', h('select', { class: 'trial-select', onchange: (e) => { ui.trial = Number(e.target.value); drawAll(); } }, rows.map((x, i) => h('option', { value: i, selected: i === ui.trial }, `${x.n}번 · ${x.result}`))));
    const a = d.answer;
    return h('div', { class: 'frame-trial-detail' }, pick,
      visualPanel(s, t.trialId),
      table(['항목', '내용'], [['블록', t.block], ['자극', t.stimulus], ['응답', t.response], ['반응시간', t.value], ['결과', t.result], ['태그', t.tags], ['비고', t.note]]),
      d.presses.length ? h('div', {}, h('h4', {}, '입력 시점'), table(['키', '첫 소리부터(ms)'], d.presses.map((p) => [p.name, p.atMs ?? '-']))) : null,
      d.sounds.length ? h('div', {}, h('h4', {}, '소리'), table(['소리', '시작(ms)'], d.sounds.map((x) => [x.roleKo, x.atMs ?? '-']))) : null,
      a ? h('div', {}, h('h4', {}, '말한 내용 / 판정'), table(['항목', '내용'], [['입력 방식', a.inputModeKo], ['받아쓴 글', a.text || '-'], a.original ? ['원문', a.original] : null, a.questionText ? ['질문', a.questionText] : null, a.match ? ['판정', `${a.match.status} ${a.match.errorType ?? ''}`.trim()] : null, a.errors?.length ? ['오류', a.errors.map((e) => `${e.type}${e.subType ? `/${e.subType}` : ''}: ${e.original ?? ''} → ${e.said ?? ''}`).join(' · ')] : null].filter(Boolean))) : null);
  }

  // 결과 > raw data: per-activity compact table (사용자 입력 | 정답 | 정오답 결과 | RT), grouped by block / trial with the tag counts in each group header; the old event list stays below.
  function rawPanel(record) {
    const d = rawDataRows(record);
    const events = rawTable(record);
    const eventList = events.length ? h('details', { class: 'frame-raw-events' }, h('summary', {}, `원자료 사건 목록 (${events.length}개)`), h('p', { class: 'note' }, '분석 정보(태그·오류 유형)는 보이지 않는 원자료예요.'), table(['순번', '시각(ms)', '종류', '내용'], events.map((r) => [r.n, r.at, r.type, r.detail]))) : null;
    if (!d.available) return h('div', {}, h('p', { class: 'empty' }, '원자료 기록이 없어요(합성·옛 기록이면 비어 있을 수 있어요).'), eventList);
    return h('div', { class: 'frame-raw' },
      h('p', { class: 'frame-raw-head' }, h('strong', {}, `${nameOf(record.activityId)} · 전체 ${d.rows.length}개`), ` — ${countsText(d.rows)}`),
      d.groups.map((g) => h('section', { class: 'frame-raw-group', 'data-group': g.group },
        h('h4', {}, `${g.group} · ${g.rows.length}개`), h('p', { class: 'note frame-raw-counts' }, countsText(g.rows)),
        table(['번호', '사용자 입력', '정답', '정오답 결과', 'RT(ms)'], g.rows.map((r) => [r.trialId, r.input, r.expected, resultText(r.tags), r.rtMs ?? '-'])))),
      eventList);
  }

  function blocksPanel(s) {
    const b = blockStats(s);
    if (!b.rows.length) return h('p', { class: 'empty' }, '문항 기록이 없어요.');
    const tbl = table(['블록', '시행 수', '정답 수', '정답률', '평균 반응시간(ms)'], b.rows.map((r) => [r.block, r.n, r.correct, PCT(r.accuracy), r.meanRt ?? '-']));
    if (!b.hasBlocks) return h('div', {}, h('p', { class: 'note' }, '이 기록에는 블록 번호가 없어 전체를 한 블록으로 묶었어요.'), tbl);
    if (b.rows.length === 1) return h('div', {}, tbl, h('p', { class: 'note' }, '블록이 1개라 블록별 추이 그래프는 표시하지 않음'));
    const days = b.rows.map((r) => String(r.block));
    return h('div', {}, tbl, chartWithTable({ chart: (width) => lineChart({ days, series: [{ id: 'acc', name: '블록별 정답률', points: b.rows.filter((r) => r.accuracy !== null).map((r) => ({ day: String(r.block), value: r.accuracy * 100 })) }], title: '블록별 정답률(%)', width }), head: ['블록', '정답률'], rows: b.rows.map((r) => [r.block, PCT(r.accuracy)]), caption: '블록별 정답률' }));
  }

  function errorsPanel(s) {
    const dist = tagDistribution(s);
    const lv = s.record.data?.level ?? s.record.data?.settings?.level ?? null;
    if (!dist.length) return h('p', { class: 'empty' }, '문항 기록이 없어요.');
    return h('div', {}, h('h4', {}, '오류 유형 분포'),
      chartWithTable({ chart: (width) => barChart({ items: dist.map((d) => ({ label: `${d.label} (${d.tag}) · ${d.count}개`, value: d.ratio * 100, valueText: PCT(d.ratio) })), title: '오류 유형 분포', width }), head: ['태그', '개수', '비율', '구분'], rows: dist.map((d) => [`${d.label} (${d.tag})`, d.count, PCT(d.ratio), { correct: '정답', aux: '보조', error: '오류' }[d.kind]]), caption: '오류 유형 분포' }),
      h('p', { class: 'note' }, `난이도 레벨: ${lv ?? '이 기록에는 난이도 레벨이 없어요'}. 난이도 효과와 함께 해석해야 해요.`));
  }

  // ---- activity-specific views (노래 시간축 / 입력 시점 지도 / 지시키 타임라인 / 받아 말하기 단어 칩): models in ./visuals.js
  const SYMBOLS = { hit: '●', late: '▲', repeat: '◆', stray: '✕', other: '□' };
  function wordChips(t) {
    return h('div', { class: 'word-chips', 'data-trial': t.trialId },
      h('p', { class: 'note' }, `원문: ${t.original}`), h('p', { class: 'note' }, `받아 말한 글: ${t.said || '-'}`),
      h('ul', { class: 'chip-list', 'aria-label': '원문 단어' }, t.words.map((w) => h('li', { class: `word-chip chip-${w.state}`, 'data-state': w.state }, w.text, w.state === 'ok' ? null : h('span', { class: 'chip-state' }, ` ${WORD_STATE_LABEL[w.state] ?? w.state}`)))),
      t.inserted.length ? h('ul', { class: 'chip-list', 'aria-label': '끼어든 말' }, t.inserted.map((w) => h('li', { class: 'word-chip chip-insertion', 'data-state': 'insertion' }, w.text, h('span', { class: 'chip-state' }, ` ${WORD_STATE_LABEL.insertion}`)))) : null);
  }
  function visualPanel(s, onlyTrialId = null) {
    const v = visualFor(s.record.activityId, s.record);
    if (!v) return null;
    if (!v.available) return h('p', { class: 'frame-notice visual-unavailable', role: 'status' }, v.notice);
    const all = v.trials;
    const list = onlyTrialId === null ? all : all.filter((t) => t.trialId === onlyTrialId);
    if (!list.length) return null;
    if (ui.vt >= list.length) ui.vt = 0;
    const pick = onlyTrialId === null && list.length > 1 ? h('label', { class: 'frame-which' }, '문제 ', h('select', { class: 'visual-trial-select', onchange: (e) => { ui.vt = Number(e.target.value); drawAll(); } }, list.map((t, i) => h('option', { value: i, selected: i === ui.vt }, `${i + 1}번 · ${t.trialId}`)))) : null;
    const t = onlyTrialId === null ? list[ui.vt] : list[0];
    if (v.kind === 'dictation') {
      const dist = v.positions;
      return h('div', { class: 'visual visual-dictation' }, h('h4', {}, '단어별 결과'), pick, wordChips(t),
        h('p', { class: 'note' }, `상태: ${Object.entries(WORD_STATE_LABEL).map(([k, x]) => `${x}`).join(' · ')}`),
        onlyTrialId === null ? [h('h4', {}, '오류 위치 분포(앞 · 가운데 · 뒤)'), v.errorCount === 0 ? h('p', { class: 'empty' }, '오류가 없어요.') : chartWithTable({ chart: (width) => barChart({ items: dist.map((d) => ({ label: d.label, value: d.count, valueText: `${d.count}개` })), max: Math.max(1, ...dist.map((d) => d.count)), title: '오류 위치 분포', width }), head: ['위치', '오류 수'], rows: dist.map((d) => [d.label, d.count]), caption: '오류 위치 분포' })] : null);
    }
    const spec = v.kind === 'song' ? songItems(t) : (v.kind === 'voice' ? voiceItems(t) : instructionItems(t));
    const tbl = v.kind === 'song' ? songTable(t) : (v.kind === 'voice' ? voiceTable(t) : instructionTable(t));
    const title = v.kind === 'song' ? `노래 시간축 · 찾을 단어 ${t.targetWord}` : (v.kind === 'voice' ? '입력 시점 지도' : `입력 타임라인 · ${t.dsl}`);
    const legend = v.kind === 'song' ? h('ul', { class: 'marker-legend visual-legend' }, Object.entries(SONG_PRESS_KINDS).map(([k, x]) => h('li', {}, h('span', { class: 'mk', 'aria-hidden': 'true' }, SYMBOLS[k]), ` ${x}`)), h('li', {}, h('span', { class: 'mk', 'aria-hidden': 'true' }, '▮'), ' 초록 = 제때 구간, 주황 = 늦은 구간'))
      : h('p', { class: 'note' }, v.kind === 'voice' ? '파란 칸 = 화자가 바뀐 발화, ▲ = 첫 반응 시점, 속이 빈 표식 = 정답 키가 아닌 키' : '● = 누른 키, 속이 빈 ● = 시행 밖에서 누름, 점선 = 지시 끝, 맨 오른쪽 점선 = 시행 끝');
    return h('div', { class: `visual visual-${v.kind}` }, h('h4', {}, title), pick, legend,
      chartWithTable({ chart: (width) => timelineChart({ width, title, lengthMs: t.lengthMs, rows: spec.rows, items: spec.items }), head: tbl.head, rows: tbl.rows, caption: title }),
      h('p', { class: 'scroll-hint' }, '차트가 좁은 화면보다 넓으면 좌우로 밀어서 볼 수 있어요.'),
      v.kind === 'instruction' ? h('p', { class: 'note predicate-note' }, PREDICATE_NOTE) : null);
  }

  function deepPanel(s) {
    const a = s.record.activityId; const units = s.counted;
    const rts = units.map((u) => u.measures?.rt_ms).filter(Number.isFinite);
    const bins = [[0, 300], [300, 600], [600, 900], [900, 1200], [1200, 1500], [1500, 2000], [2000, 3000], [3000, Infinity]];
    const hist = bins.map(([from, to]) => ({ label: `${from}~${to === Infinity ? '' : to} ms`, n: rts.filter((x) => x >= from && x < to).length }));
    const press = units.filter((u) => u.attrs?.pressed || u.attrs?.pressCount !== undefined).length;
    return h('div', { class: 'frame-deep' }, visualPanel(s),
      rts.length ? [h('h4', {}, '반응시간 분포'), chartWithTable({ chart: (width) => barChart({ items: hist.map((x) => ({ label: x.label, value: x.n, valueText: `${x.n}개` })), max: Math.max(1, ...hist.map((x) => x.n)), title: '반응시간 분포', width }), head: ['구간', '개수'], rows: hist.map((x) => [x.label, x.n]), caption: '반응시간 분포' })] : h('p', { class: 'empty' }, '반응시간 자료가 없어요.'),
      press ? h('p', { class: 'note' }, `키 입력이 기록된 문항 ${press}개`) : null);
  }

  function qualityPanel(s, k) {
    const bad = s.units.filter((u) => u.invalid && !u.practice);
    return h('div', {}, h('h4', {}, '데이터 품질 요약'), qualitySummary(k),
      h('h4', {}, '주의가 필요한 문항'), bad.length ? table(['문항', '이슈'], bad.map((u) => [String(u.id), '무효 처리됨(점수에서 빠짐)'])) : h('p', { class: 'empty' }, '주의가 필요한 문항이 없어요.'));
  }

  function periodPanel(activityId) {
    const w = weeklyActivityTrend(egroups, activityId);
    if (!w.weeks.length) return h('p', { class: 'empty' }, '주차별로 그릴 점수가 아직 없어요.');
    const days = w.weeks.map((x) => `${x.week}주차`);
    return h('div', {}, w.excludedEarlier ? h('p', { class: 'note' }, `다른 설정으로 계산한 기록 ${w.excludedEarlier}개는 제외했어요(같은 설정만 비교).`) : null,
      chartWithTable({ chart: (width) => lineChart({ days, series: [{ id: 'w', name: `${nameOf(activityId)} 주차별 평균`, points: w.weeks.map((x) => ({ day: `${x.week}주차`, value: x.value })) }], title: '주차별 평균 점수', width }), head: ['주차', '평균 점수', '세션 수'], rows: w.weeks.map((x) => [`${x.week}주차`, `${Math.round(x.value)}점`, x.n]), caption: '주차별 평균 점수' }),
      h('p', { class: 'note' }, w.change !== null && w.sessions >= 3 ? `1주차 → ${w.weeks.at(-1).week}주차 변화: ${w.change > 0 ? '+' : ''}${w.change}점` : '세션이 3개 이상이면 변화량을 보여요.'));
  }

  function memoPanel() {
    const notes = log.notes.filter((n) => n.entryType === 'note');
    const box = h('textarea', { class: 'note-input', rows: 3, maxlength: 5000, 'aria-label': '새 메모' });
    const msg = h('span', { class: 'note-msg', role: 'alert' });
    return h('div', { class: 'counselor-notes' },
      h('div', { class: 'note-add no-print' }, box, h('button', { type: 'button', class: 'note-save', onclick: async () => { if (!box.value.trim()) { msg.textContent = '메모 내용을 적어 주세요.'; return; } try { await hooks.addNote(box.value.trim()); } catch (e) { msg.textContent = e.message; } } }, '메모 저장'), msg),
      h('h4', {}, '이전 메모 이력'), notes.length ? h('ul', { class: 'list notes' }, notes.slice().reverse().map((n) => h('li', { class: 'card note-row' }, h('strong', {}, n.createdAt.replace('T', ' ').slice(0, 16)), ' ', h('span', { class: 'wrap' }, n.text)))) : h('p', { class: 'empty' }, '아직 저장된 메모가 없습니다.'),
      log.notes.some((n) => n.entryType !== 'note') ? h('details', { class: 'exclusion-log' }, h('summary', {}, '제외 표시 기록(연결된 상담가 모두에게 같아요)'), h('ul', { class: 'list' }, log.notes.filter((n) => n.entryType !== 'note').slice().reverse().map((n) => h('li', { class: 'card' }, `${n.createdAt.replace('T', ' ').slice(0, 16)} · ${n.counselorCode} · ${n.entryType === 'exclusion' ? '제외' : '제외 취소'}${n.reason ? ` · ${n.reason}` : ''}`)))) : null);
  }

  function draftPanel(g, s) {
    const dist = tagDistribution(s);
    const bars = ELEMENT_BARS(s);
    return h('div', { class: 'frame-draft' }, h('p', { class: 'frame-warn', role: 'status' }, '채점 결과(참고용 초안): 기록으로 지금 계산한 참고 값이에요. 저장하지 않아요.'),
      h('p', {}, `원자료 ${s.units.length}건 (점수에 쓴 시행 ${s.counted.length}개)`),
      h('h4', {}, '오류 분포'), dist.length ? table(['태그', '개수', '비율'], dist.map((d) => [`${d.label} (${d.tag})`, d.count, PCT(d.ratio)])) : h('p', { class: 'empty' }, '시행이 없어요.'),
      h('h4', {}, '요소별'), table(['요소', '값'], bars.map((b) => [b.name, b.status === 'ok' ? `${Math.round(b.value)}점` : '가중치 미설정 또는 자료 없음'])),
      h('p', {}, `활동 점수(참고): ${scoreText(g, s.record.activityId, doc)}`), exampleNoteFor(g, doc),
      notReady('상담가 정정/확정', '웹에서는 원본을 바꾸지 않고 "리포트에서 제외"만 남길 수 있어요(세션 기록 탭).'));
  }

  // ---------------------------------------------------------------- 가중치 현황 (READ-ONLY): no inputs, no buttons that change anything
  function weightsPanel(g) {
    const lab = hooks.settingsLabel ?? ((u) => (u ? `${u.ownerType} ${u.version ?? ''}`.trim() : '-'));
    const sessionLabels = [...new Set((g?.sessions ?? []).map((r) => (r.settingsUsed ? lab(r.settingsUsed) : null)).filter(Boolean))];
    const st = weightsStatus(doc, { active: lab(settings.active), selected: lab(selectedUsed), session: sessionLabels.length ? sessionLabels.join(', ') : null });
    const SOURCE = { designer: '설계자 설정 값', provisional: '임시(예시) 가중치', unset: '가중치 미설정' };
    return h('div', { class: 'frame-weights' }, h('h3', {}, '가중치 현황'),
      h('p', { class: 'note weights-readonly' }, READ_ONLY_NOTE),
      table(['구분', '설정 버전'], st.versions.map((v) => [v.title, v.label]), 'weights-versions'),
      st.hasDocument ? null : h('p', { class: 'note', role: 'status' }, NO_DOCUMENT_NOTE),
      st.anyExample ? h('p', { class: 'note example-note', role: 'status' }, `${EXAMPLE_NOTE} (${st.exampleActivities.map(nameOf).join(', ')})`) : null,
      h('h4', {}, '활동 점수 가중치'),
      h('p', { class: 'note' }, '미정은 아직 정하지 않은 값이에요(0이 아니에요). 0은 "관계 없음"이 아니라 이 표에서는 감점이 가장 커지는 값이에요.'),
      st.scoreWeights.map((a) => h('div', { class: 'weights-activity', 'data-activity': a.activityId },
        h('h5', {}, a.name, ' ', h('span', { class: `provisional-badge weights-source source-${a.source}` }, SOURCE[a.source])),
        table(a.rows.map((r) => r.label), [a.rows.map((r) => r.text)], 'weights-table'))),
      h('h4', {}, '요소와 활동의 연결'),
      table(['요소', '연결된 활동 (가중치)'], st.elements.map((e) => [e.name, e.linkedCount ? e.links.filter((l) => typeof l.value === 'number' && l.value > 0).map((l) => `${l.name} ${l.text}`).join(' · ') : '연결 없음(미정 또는 0)']), 'weights-elements'),
      h('h4', {}, '반응 창·판정 기준값'),
      h('p', { class: 'note' }, '노래 속 단어 찾기의 "HIT 창 끝"·"LAT 창 끝" 등이 여기 있어요. 재정의가 없으면 내장 기본값이에요.'),
      h('p', { class: 'note' }, '판정 기준은 저장된 기록에도 다시 적용되고, 진행 설정은 새 세션부터 적용돼요.'),
      table(['활동 · 항목', '값', '구분'], st.windows.map((w) => [`${w.name} · ${w.label}`, `${w.valueText}${w.overridden ? ` (재정의, 기본 ${w.default ?? '-'})` : ' (기본값)'}`, w.kindShort]), 'weights-windows'),
      h('h4', {}, '리포트 설정'),
      table(['항목', '값'], [
        ['격차 기준', `${Math.round(st.report.gapThreshold * 100)}%p${st.report.gapProvisional ? ' (임시 기본값)' : ''}`],
        ['문항 수 경고 기준', `${st.report.minItemCount}문항 미만${st.report.minItemProvisional ? ' (임시 기본값)' : ''}`],
        ['짝 활동', `${st.report.pairs.map((p) => p.label ?? `${nameOf(p.left)} - ${nameOf(p.right)}`).join(' / ')}${st.report.pairsProvisional ? ' (임시 기본값)' : ''}`],
      ], 'weights-report'));
  }

  function resultsPanel(g) {
    return h('div', { class: 'frame-results' }, resultsHeader(g), pillsRow(g),
      ui.activity === 'all' ? h('div', { class: 'frame-results-main' }, overviewAll(g))
        : ui.activity === 'weights' ? h('div', { class: 'frame-results-main' }, weightsPanel(g))
        : h('div', { class: 'frame-results-main' }, resultTabsRow(), g ? activityPanel(g, ui.activity) : h('p', { class: 'empty' }, '세션을 골라 주세요.')));
  }

  // ---------------------------------------------------------------- 추이
  function trendPanel() {
    const months = monthsOf(egroups);
    if (ui.month && !months.includes(ui.month)) ui.month = months.at(-1) ?? null;
    const period = ui.period === 'month' ? ui.month : null;
    const tr = trendSeries(egroups, { view: ui.view, month: period });
    const seg = (cur, val, label, set, cls) => h('button', { type: 'button', class: `seg ${cls}`, 'aria-pressed': String(cur === val), onclick: () => { set(val); drawAll(); } }, label);
    const mIdx = months.indexOf(ui.month);
    const controls = h('div', { class: 'frame-trend-controls no-print' },
      h('div', { class: 'frame-ctrl' }, h('strong', {}, '보기:'), seg(ui.view, 'active', '활동한 날만 보기', (v) => { ui.view = v; }, 'view-active'), seg(ui.view, 'all', '전부 보기', (v) => { ui.view = v; }, 'view-all')),
      h('div', { class: 'frame-ctrl' }, h('strong', {}, '기간:'), seg(ui.period, 'all', '처음부터', (v) => { ui.period = v; }, 'period-all'), seg(ui.period, 'month', '월별', (v) => { ui.period = v; ui.month = ui.month ?? months.at(-1) ?? null; }, 'period-month'),
        ui.period === 'month' && months.length ? [h('button', { type: 'button', class: 'month-prev', disabled: mIdx <= 0, onclick: () => { ui.month = months[mIdx - 1]; drawAll(); } }, '◀ 이전 달'),
          h('select', { class: 'month-select', 'aria-label': '년/월', onchange: (e) => { ui.month = e.target.value; drawAll(); } }, months.map((m) => h('option', { value: m, selected: m === ui.month }, m.replace('-', '년 ') + '월'))),
          h('button', { type: 'button', class: 'month-next', disabled: mIdx >= months.length - 1, onclick: () => { ui.month = months[mIdx + 1]; drawAll(); } }, '다음 달 ▶')] : null),
      h('div', { class: 'frame-ctrl frame-subtabs', role: 'tablist', 'aria-label': '추이 종류' }, TREND_TABS.map((t) => h('button', { type: 'button', class: `frame-tab sub-tab sub-${t.id}`, role: 'tab', 'aria-selected': String(ui.sub === t.id), onclick: () => { ui.sub = t.id; drawAll(); } }, t.label))));
    const legend = h('ul', { class: 'marker-legend', 'aria-label': '표식 설명' }, MARKER_LEGEND.map((m) => h('li', {}, h('span', { class: 'mk', 'aria-hidden': 'true' }, m.symbol), ` ${m.text}`)));
    const noGroups = egroups.length === 0;
    let content;
    if (noGroups) content = h('p', { class: 'empty' }, '이 참가자에게는 아직 기록이 없어요.');
    else if (tr.xs.length === 0) content = h('p', { class: 'empty' }, '이 기간에는 점수가 있는 세션이 없어요.');
    else {
      const inPeriod = period ? egroups.filter((g) => g.day.startsWith(period)) : egroups;
      const pivotBlock = createPivotPanel({ egroups: inPeriod, links: doc?.activityElementLinks ?? null, ui, chartWithTable, redraw: () => drawAll() });
      content = ui.sub === 'activity' ? activityTrend(tr, pivotBlock) : ui.sub === 'date' ? dateTrend(tr, pivotBlock, inPeriod) : elementBlock(tr, pivotBlock);
    }
    return h('div', { class: 'frame-trend' }, controls, legend, content);
  }
  function lineBlock(tr, series, title, kind, yMax, unit) {
    const on = ui.on[kind] ?? (ui.on[kind] = new Set(series.map((s) => s.id)));
    const holder = h('div', { class: 'frame-chart-slot' });
    const draw = () => {
      const shown = series.filter((s) => on.has(s.id));
      const t = seriesTable(tr.xs, shown, unit);
      holder.replaceChildren(chartWithTable({ chart: (width) => trendChart({ xs: tr.xs, series: shown, yMax, title, unit, width, colorIndex: (s) => series.indexOf(series.find((q) => q.id === s.id)) }), head: t.head, rows: t.rows, caption: title }));
    };
    const legend = h('ul', { class: 'chart-legend frame-series-list' }, series.map((s, i) => h('li', {}, h('label', {},
      h('input', { type: 'checkbox', class: 'line-toggle', 'data-series': s.id, checked: on.has(s.id), onchange: (e) => { if (e.target.checked) on.add(s.id); else on.delete(s.id); draw(); } }),
      h('span', { class: 'legend-name', style: `border-bottom:3px ${dashOf(i) ? 'dashed' : 'solid'} ${lineColor(i)}` }, ` ${s.name}`),
      s.unset ? h('span', { class: 'legend-tag' }, '가중치 미설정') : (s.points.length === 0 ? h('span', { class: 'legend-tag' }, '점수 없음') : null)))));
    draw();
    return h('section', { class: `frame-trend-block trend-${kind}` }, h('h3', {}, title), legend, holder);
  }
  function elementBlock(tr, pivotBlock) {
    const approx = tr.reaction.some((s) => s.name.includes('근사값'));
    const noElements = elementsEmpty(tr.element);
    return h('div', { class: 'frame-element-trend' }, noElements ? h('p', { class: 'frame-notice element-empty', role: 'status' }, EMPTY_ELEMENT_NOTICE) : lineBlock(tr, tr.element, '청각 요소별 점수(정확도형, 높을수록 좋음)', 'element', 100, ''),
      h('p', { class: 'note' }, '정보처리속도(반응시간)는 비율 점수와 섞지 않고 아래 따로 그려요.'),
      pivotBlock({ kind: 'element-rt', title: '요소별 반응시간', defaults: { row: 'day', col: 'element', measure: 'median' } }),
      approx ? h('p', { class: 'note' }, '(근사값) 표시 활동은 반응시간이 소리 길이 등으로 다듬어진 값이에요.') : null);
  }
  function activityTrend(tr, pivotBlock) {
    return h('div', { class: 'frame-activity-trend' }, lineBlock(tr, tr.activity, '활동별 점수', 'activity', 100, ''),
      lineBlock(tr, tr.reaction.filter((s) => s.hasRecords), '반응시간(ms) · 활동별 중앙값', 'reaction', Math.max(1000, ...tr.reaction.flatMap((s) => s.points.map((p) => p.value))), ' ms'),
      pivotBlock({ kind: 'activity-rt', title: '활동별 반응시간 비교', defaults: { row: 'activity', col: 'none', measure: 'median' } }));
  }
  function dateTrend(tr, pivotBlock, inPeriod) {
    const acts = tr.activity.map((s) => s.id);
    const weekly = acts.map((a) => ({ a, w: weeklyActivityTrend(inPeriod, a).weeks }));
    const nWeeks = Math.max(0, ...weekly.flatMap((x) => x.w.map((q) => q.week)));
    const xs = Array.from({ length: nWeeks }, (_, i) => ({ label: `${i + 1}주차`, empty: false }));
    const series = weekly.map((x) => ({ id: x.a, name: nameOf(x.a), hasRecords: x.w.length > 0, unset: false, points: x.w.map((q) => ({ i: q.week - 1, value: q.value, flags: {}, tip: `${q.week}주차 · ${nameOf(x.a)} ${Math.round(q.value)}점 (${q.n}일 평균)` })) }));
    return h('div', { class: 'frame-date-trend' }, nWeeks ? lineBlock({ xs }, series, '주차별 활동 점수(그 주의 평균)', 'date-score', 100, '') : h('p', { class: 'empty' }, '이 기간에는 점수가 있는 주가 없어요.'),
      h('p', { class: 'note' }, '같은 설정으로 계산한 기록만 주차로 묶어 평균 냈어요. 활동끼리 합산하지 않아요.'),
      pivotBlock({ kind: 'date-rt', title: '날짜별 반응시간', defaults: { row: 'week', col: 'activity', measure: 'median' } }));
  }

  // ---------------------------------------------------------------- the whole screen
  const comparePanel = createComparePanel({ egroups, ui, cur, drawAll: () => drawAll(), chartWithTable, lineBlock });
  function drawBody() {
    const g = cur();
    body.replaceChildren(ui.top === 'trend' ? trendPanel() : ui.tab === 'records' ? recordsPanel(g) : ui.tab === 'results' ? resultsPanel(g) : comparePanel());
  }
  function drawAll() { ensure(); drawLeft(); drawRightTabs(); drawBody(); }

  // 제외 표시 반영하기 stays (the counselor's own control); everything else of the old top bar (report / CSV / print buttons, settings picker, 정정 line) is gone
  const exclusionToggle = h('label', { class: 'toggle no-print' }, h('input', { type: 'checkbox', class: 'toggle-exclusions', checked: st.applyExclusions, onchange: (e) => { st.applyExclusions = e.target.checked; hooks.again(); } }), ' 제외 표시 반영하기');
  root.append(exclusionToggle, h('div', { class: 'cx-detail-main' }, h('div', { class: 'frame-right' }, rightTabs, body)));
  drawAll();
  return { root, dayPick: left, show: (top) => { ui.top = top === 'trend' ? 'trend' : 'detail'; drawAll(); return root; } };
}
