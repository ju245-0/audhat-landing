// The counselor mode, redesigned: 참가자 목록 (Results) -> one participant with two top tabs (Brief Report | 상세 기록) and the Today Memo panel on the right.
// SELF-CONTAINED: it needs only `frame(...nodes)` (the host puts the nodes on the screen) and a data object (src/counselor/serverData.js). It does not assume it is the only
// screen, so a host can mount it inside a container (containerFrame) next to other roles' screens. There is NO role tab bar here.
// Counselors read only: they can add memos (Today Memo = append-only consultation records, the older 상담가 메모) and exclusion marks; nothing here edits or deletes a record.
// Every number is computed now from the raw records and the settings in force; nothing is stored.
import { h } from '../../ui/dom.js';
import { ACTIVITY_NAMES, elementName } from '../../designer/dictionary.js';
import { MAIN_ELEMENT_IDS } from '../../designer/allocation.js';
import cardTexts from '../../config/flowResultTexts.json';
import { scoreText } from '../../flow/resultCards.js';
import { MARKER_NAME, colorOf, lineChart, markerOf } from '../../results/charts.js';
import { evaluateGroups, groupDaySessions } from '../frame/model.js';
import { createSubjectDetail } from '../frame/screens.js';
import * as M from './model.js';
import { MEMO_LABELS, createTodayMemo } from './todayMemo.js';

export const TEXT = Object.freeze({
  title: 'Results', search: '이름, 생년월일, 사용자번호로 찾기', open: '열기', noSubjects: '아직 연결된 참가자가 없어요. 설계자나 관리자가 참가자를 연결하면 여기에 나타나요.', noMatch: '찾는 참가자가 없어요.',
  cols: ['이름', '생년월일', '사용자번호', '지난 상담 일자'], tabs: { brief: '요약', detail: '상세', trend: '추이' }, account: '계정 선택',
  lastConsult: '지난 상담 일자', lastMemo: '지난 상담 메모', noLastMemo: '지난 상담 기록이 없습니다.', noDays: '기간에 해당하는 날이 없습니다.',
  elementChange: '지난 상담 대비 요소 점수 변화', counts: '활동별 완료·중단 횟수', answers: '하루 평가·불편감 응답', inner: { activity: '활동별', element: '요소별' }, labels: { activity: '활동 종류', element: '요소 종류' },
});
const HALF = { done: '완료', resumed: '중단 후 완료', aborted: '중단', none: '미참여' };
const PER_ROW = 14;
const dateText = (d) => (d ? d : M.DASH);
const kindIds = (store) => Object.keys(ACTIVITY_NAMES).filter((a) => store.has(a));

/** A host that shows the screens inside one container element. */
export const containerFrame = (container) => (...nodes) => container.replaceChildren(...nodes.flat().filter(Boolean));
export const settingsLabel = (u) => (!u || u.ownerType === 'CONFIG' || u.version === null || u.version === undefined ? '내장 기본값' : `${({ DESIGNER: '설계자', SYSTEM: '시스템' })[u.ownerType] ?? u.ownerType} 설정 버전 ${u.version}`);

const newDetailUi = () => ({ top: 'detail', tab: 'records', groupId: null, activity: 'all', section: 'overview', which: 0, trial: 0, vt: 0, view: 'active', period: 'all', month: null, sub: 'element', on: {}, pivot: {} });
const newUi = () => ({ tab: 'brief', inner: 'activity', quick: 'since', from: null, to: null, on: {}, detail: newDetailUi(), st: { applyExclusions: true, reasonFor: null, message: '' } });

/**
 * @param {object} o
 * @param {Function} o.frame  (...nodes) => void   puts the screen on the page
 * @param {object} o.data     createServerCounselorData
 * @param {() => string} o.now  ISO time
 * @param {Function} [o.print]
 * @param {Function} [o.back]  leave the counselor area (to the role chooser) or null
 * @param {() => boolean} [o.hasBack]
 */
export function createCounselorModule({ frame, data, now = () => new Date().toISOString(), print = () => globalThis.print?.(), back = null, hasBack = () => true, debounceMs, retryMs, timers }) {
  const uis = new Map(); const memos = new Map(); const knowns = new Map(); // code -> Map(consultDate -> current version)
  const uiOf = (code) => { if (!uis.has(code)) uis.set(code, newUi()); return uis.get(code); };
  const today = () => M.kstDay(now());

  // ------------------------------------------------------------ leaving the page saves the Today Memo (best effort: the request may not finish)
  const leave = () => { for (const m of memos.values()) m.flush(); };
  const onVisibility = () => { if (globalThis.document?.visibilityState === 'hidden') leave(); };
  globalThis.addEventListener?.('pagehide', leave); globalThis.addEventListener?.('beforeunload', leave); globalThis.document?.addEventListener?.('visibilitychange', onVisibility);
  const destroy = () => { globalThis.removeEventListener?.('pagehide', leave); globalThis.removeEventListener?.('beforeunload', leave); globalThis.document?.removeEventListener?.('visibilitychange', onVisibility); for (const m of memos.values()) m.destroy(); memos.clear(); };

  const failure = (e, retry, backFn) => frame(
    backFn ? h('button', { type: 'button', class: 'back link', onclick: backFn }, '← 돌아가기') : null,
    h('p', { class: 'error-fact', role: 'alert' }, e?.message || '불러오지 못했어요'),
    h('button', { type: 'button', class: 'retry', onclick: retry }, '다시 시도'));

  // ============================================================ 1. the list
  async function showList() {
    leave();
    let subjects;
    try { subjects = await data.subjects(); } catch (e) { failure(e, showList, hasBack() ? back : null); return; }
    const state = { query: '' };
    const tbody = h('tbody', {});
    const empty = h('p', { class: 'empty counselor-empty cx-empty', role: 'status' }, '');
    const drawRows = () => {
      const shown = subjects.filter((s) => M.matchesQuery(s, state.query));
      tbody.replaceChildren(...shown.map((s) => { const r = M.listRow(s); return h('tr', { class: 'participant', 'data-code': s.code },
        h('td', { class: 'c-name' }, r.name), h('td', { class: 'c-birth' }, r.birthDate), h('td', { class: 'c-code' }, r.userNumber), h('td', { class: 'c-last' }, r.lastConsult),
        h('td', { class: 'c-open' }, h('button', { type: 'button', class: 'participant-open', 'data-user': s.code, onclick: () => showSubject(s.code) }, TEXT.open))); }));
      empty.textContent = shown.length === 0 ? TEXT.noMatch : '';
    };
    const search = h('input', { type: 'search', class: 'cx-search', id: 'cx-search', placeholder: TEXT.search, autocomplete: 'off', 'aria-label': TEXT.search, oninput: (e) => { state.query = e.target.value; drawRows(); } });
    frame(
      back && hasBack() ? h('button', { type: 'button', class: 'back link', onclick: back }, '← 다른 화면으로') : null,
      h('h2', {}, TEXT.title),
      subjects.length === 0 ? h('p', { class: 'empty counselor-empty' }, TEXT.noSubjects) : [
        search,
        h('div', { class: 'frame-table-wrap' }, h('table', { class: 'frame-table cx-list participants' },
          h('thead', {}, h('tr', {}, ...TEXT.cols.map((t) => h('th', { scope: 'col' }, t)), h('th', { scope: 'col', 'aria-label': TEXT.open }))), tbody)),
        empty]);
    if (subjects.length) drawRows();
  }

  // ============================================================ 2. one participant
  async function showSubject(code, { fresh = false } = {}) {
    const u = uiOf(code);
    let loaded;
    try {
      const [records, log, settings, consults, subjects] = await Promise.all([data.records(code, { fresh }), data.log(code), data.settings(code, null), data.consultations(code), data.subjects()]);
      loaded = { records, log, settings, consults, subject: subjects.find((s) => s.code === code) ?? { code, profile: null }, subjects };
    } catch (e) { failure(e, () => showSubject(code, { fresh }), showList); return; }
    const { records, log, settings, consults, subject, subjects } = loaded;
    const again = () => showSubject(code);
    if (!knowns.has(code)) knowns.set(code, new Map());
    const known = knowns.get(code); // kept up to date when the memo saves (the brief report reads it)
    for (const c of consults.current) known.set(c.consultDate, c);
    const memo = memos.get(code) ?? createTodayMemo({ code, data, today: today(), current: consults.current, debounceMs, retryMs, timers, onSaved: (r) => { if (r?.consultDate && r.memo) known.set(r.consultDate, r); } });
    memos.set(code, memo);
    memo.setCurrent(consults.current);
    const setCurrent = () => [...known.values()].sort((a, b) => (a.consultDate < b.consultDate ? -1 : 1));

    const groups = groupDaySessions(records);
    const doc = settings.selected.document;
    const egroups = evaluateGroups(groups, { settings: doc, excludedIds: u.st.applyExclusions ? log.excludedRecordIds : [], selectedUsed: settings.selected.settingsUsed });
    const scores = M.dayScores(egroups); const reaction = M.dayReaction(egroups); const dayInfo = M.dayMap(groups);

    const body = h('div', { class: 'cx-body' });
    const drawBody = () => { tabs.replaceChildren(...tabButtons()); body.replaceChildren(u.tab === 'brief' ? brief() : view.show(u.tab)); };
    const setTab = async (t) => { await memo.flush(); u.tab = t; drawBody(); };
    const tabButton = (id) => h('button', { type: 'button', class: `frame-tab top-tab top-${id}`, role: 'tab', 'aria-selected': String(u.tab === id), onclick: () => setTab(id) }, TEXT.tabs[id]);
    const tabButtons = () => [tabButton('brief'), tabButton('detail'), tabButton('trend')];
    const tabs = h('div', { class: 'frame-top-tabs cx-top-tabs', role: 'tablist', 'aria-label': '보기' });

    // ---------------------------------------------------------- 상세 (세션 기록 | 결과 | 비교) and 추이: one view, its 날짜 선택 sits in the top bar shared by all tabs
    const view = createSubjectDetail({
      code, bundle: { records, log, settings }, st: u.st, ui: u.detail,
      hooks: { again, print: () => print(), settingsLabel,
        exclude: async (recordId, reason) => { await data.exclude(code, recordId, reason); await again(); }, revoke: async (recordId) => { await data.revoke(code, recordId); await again(); }, addNote: async (text) => { await data.addNote(code, text); await again(); } },
    });

    // ---------------------------------------------------------- Brief Report
    function brief() {
      const t = today(); const current = setCurrent();
      const last = M.lastConsultOnOrBefore(current, t); const ref = M.referenceDate(current, t);
      const period = M.summaryPeriod({ reference: ref, today: t, firstDay: M.firstDayOf(groups) });
      const refConsult = ref ? M.consultOf(current, ref) : null;
      const list = M.participationDays(period.days, dayInfo);

      const head = h('section', { class: 'cx-section cx-head' },
        h('dl', { class: 'cx-facts' },
          h('div', {}, h('dt', {}, '이름'), h('dd', { class: 'f-name' }, subject.profile?.name ?? M.DASH)),
          h('div', {}, h('dt', {}, '사용자번호'), h('dd', { class: 'f-code' }, code)),
          h('div', {}, h('dt', {}, TEXT.lastConsult), h('dd', { class: 'f-last' }, dateText(last))),
          h('div', {}, h('dt', {}, '요약 기간'), h('dd', { class: 'f-period' }, period.days.length ? `${period.from} ~ ${period.to}` : M.DASH))));

      const lastMemo = h('section', { class: 'cx-section cx-last-memo' }, h('h3', {}, TEXT.lastMemo),
        refConsult ? h('dl', { class: 'cx-memo-read' }, ['story', 'opinion', 'prescription'].map((f) => h('div', {}, h('dt', {}, MEMO_LABELS[f]), h('dd', { class: `read-${f}` }, refConsult.memo[f] || M.DASH))))
          : h('p', { class: 'empty' }, TEXT.noLastMemo));

      const bar = list.length === 0 ? h('p', { class: 'empty cx-no-days' }, TEXT.noDays) : h('div', {},
        h('div', { class: 'cx-bar', role: 'list', 'aria-label': '참여 현황' }, M.chunk(list, PER_ROW).map((row) => h('div', { class: 'cx-bar-row', style: `grid-template-columns: repeat(${Math.min(list.length, PER_ROW)}, minmax(0, 1fr))` },
          row.map((d) => h('div', { class: `cx-seg cx-seg-${d.status}`, role: 'listitem', 'data-day': d.day, 'data-status': d.status }, h('span', { class: 'cx-seg-date' }, M.md(d.day)), h('span', { class: 'cx-seg-status' }, HALF[d.status])))))),
        h('p', { class: 'cx-m-of-n' }, `${M.participationM(list)}/${list.length}`));
      const participation = h('section', { class: 'cx-section cx-participation' }, h('h3', {}, '참여 현황'), bar);

      const changes = M.elementChanges(scores.element, { reference: ref, from: period.from, to: period.to });
      const scoreAt = (x, r) => (x ? `${scoreText({ status: 'ok', value: x.value })} (${M.md(x.day)})` : (r.unset ? cardTexts.weightsNotSet : M.DASH));
      const change = h('section', { class: 'cx-section cx-change' }, h('h3', {}, TEXT.elementChange),
        table(['요소', '지난 상담 시점', '최근', '변화'], changes.map((c) => [elementName(c.id), scoreAt(c.before, c), scoreAt(c.after, c), c.mark]), 'cx-change-table'),
        h('p', { class: 'note cx-def' }, '지난 상담 시점 = 지난 상담 일자 이전(그날 포함)에 그 요소 점수가 계산된 가장 최근 참여일의 점수예요. 최근 = 요약 기간 안에서 점수가 계산된 가장 최근 참여일의 점수예요. 변화 = 두 점수(화면에 보이는 정수)의 차이로, 오르면 ▲, 내리면 ▼, 같으면 0이에요. 둘 중 하나라도 없으면 「-」예요. 점수는 지금 쓰는 설정으로 다시 계산한 값이에요.'));

      const counts = M.activityCounts(groups, period.days);
      const countSection = h('section', { class: 'cx-section cx-counts' }, h('h3', {}, TEXT.counts),
        counts.length === 0 ? h('p', { class: 'empty' }, '기간 안에 활동 기록이 없어요.')
          : table(['활동', '완료', '중단 후 완료', '중단'], counts.map((c) => [ACTIVITY_NAMES[c.activityId] ?? c.name, c.done, c.resumed, c.aborted]), 'cx-counts-table'));

      const a = M.dailyAnswers(groups, period.days);
      const answers = h('section', { class: 'cx-section cx-answers' }, h('h3', {}, TEXT.answers),
        h('p', { class: 'cx-rating' }, `참여도 평가(활동마다 1~5): ${a.ratingCount ? `${a.ratingCount}회 · 평균 ${a.ratingMean} / 5` : M.DASH}`),
        h('p', { class: 'cx-eval' }, `하루 평가(글): ${a.texts.length}일`),
        a.texts.length ? h('ul', { class: 'cx-eval-list' }, a.texts.map((x) => h('li', {}, h('strong', {}, `${x.day} `), x.text))) : null,
        h('p', { class: 'cx-discomfort' }, '불편감 질문 — 없음: -, 있음: -'),
        h('p', { class: 'note' }, '이 앱에는 하루 불편감을 묻는 질문이 없어서 저장된 값이 없어요. 있다면 위의 하루 평가 글에서 직접 확인해 주세요.'));

      return h('div', { class: 'cx-brief' }, head, lastMemo, participation, change, scoresSection({ period, ref }), countSection, answers);
    }

    // ---- 활동별 | 요소별 : period picker, the trend graph, the score table
    function rangeOf(period, ref) {
      const yesterday = M.addDays(today(), -1);
      if (u.quick === 'week') return { from: M.addDays(yesterday, -6), to: yesterday };
      if (u.quick === 'custom') return { from: u.from, to: u.to };
      void ref; return { from: period.from, to: period.to };
    }
    function scoresSection({ period, ref }) {
      const tabsBox = h('div', { class: 'frame-right-tabs cx-inner-tabs', role: 'tablist', 'aria-label': '점수 보기' });
      const panel = h('div', { class: 'cx-inner' });
      const draw = () => {
        tabsBox.replaceChildren(...['activity', 'element'].map((id) => h('button', { type: 'button', class: `frame-tab inner-tab inner-${id}`, role: 'tab', 'aria-selected': String(u.inner === id), onclick: () => { u.inner = id; draw(); } }, TEXT.inner[id])));
        panel.replaceChildren(innerPanel(period, ref, draw));
      };
      draw();
      return h('section', { class: 'cx-section cx-scores' }, tabsBox, panel);
    }
    function innerPanel(period, ref, redraw) {
      const r = rangeOf(period, ref);
      const days = M.daysBetween(r.from, r.to);
      const quick = (id, label) => h('button', { type: 'button', class: `seg quick quick-${id}`, 'aria-pressed': String(u.quick === id), onclick: () => { u.quick = id; redraw(); } }, label);
      const dateInput = (key, label) => h('label', { class: 'cx-date' }, label, ' ', h('input', { type: 'date', class: `range-${key}`, value: r[key] ?? '', 'aria-label': label,
        onchange: (e) => { u.quick = 'custom'; u.from = key === 'from' ? e.target.value : (r.from ?? ''); u.to = key === 'to' ? e.target.value : (r.to ?? ''); redraw(); } }));
      const picker = h('div', { class: 'cx-picker no-print' }, dateInput('from', '시작일'), ' ~ ', dateInput('to', '종료일'), quick('since', '지난 상담 이후'), quick('week', '일주일'));
      const element = u.inner === 'element';
      const store = element ? scores.element : scores.activity;
      const ids = element ? MAIN_ELEMENT_IDS : kindIds(store);
      const name = (id) => (element ? elementName(id) : (ACTIVITY_NAMES[id] ?? id));
      const kind = element ? 'element' : 'activity';
      if (days.length === 0) return h('div', {}, picker, h('p', { class: 'empty cx-no-days' }, r.from && r.to && r.from > r.to ? '기간을 확인해 주세요. 시작일이 종료일보다 늦어요.' : TEXT.noDays));
      if (ids.length === 0) return h('div', {}, picker, h('p', { class: 'empty' }, '점수가 있는 활동이 아직 없어요.'));
      const series = ids.map((id) => ({ id, name: name(id), points: M.pointsOf(store, id, days), unset: M.pointsOf(store, id, days).length === 0 && [...(store.get(id)?.values() ?? [])].some((x) => x.status === 'unset') }));
      const rows = M.scoreRows(store, ids, days).map((row) => [name(row.id), ...row.cells.map(cellText)]);
      const kids = [picker, trendBlock({ kind, days, series, yMax: 100, unit: '', tip: (p) => `${p.day.slice(5).replace('-', '/')} · ${Math.round(p.value)}점` }),
        table([element ? '요소' : '활동', ...days.map(M.md)], rows, 'cx-score-table')];
      if (element) { // 정보처리속도 (ms) stays apart from the 0-100 scores
        const rids = kindIds(reaction);
        if (rids.length) {
          const rseries = rids.map((id) => ({ id, name: ACTIVITY_NAMES[id] ?? id, points: M.pointsOf(reaction, id, days) }));
          const yMax = Math.max(1000, ...rseries.flatMap((s) => s.points.map((p) => p.value)));
          kids.push(h('section', { class: 'cx-ms' }, h('h3', {}, '정보처리속도 (ms)'), h('p', { class: 'note' }, '비율 점수와 섞지 않고 따로 보여요. 활동마다 그날 반응시간의 중앙값이에요.'),
            trendBlock({ kind: 'reaction', days, series: rseries, yMax, unit: ' ms', title: '정보처리속도(ms)', tip: (p) => `${p.day.slice(5).replace('-', '/')} · ${Math.round(p.value)} ms`, noLabel: true }),
            table(['활동', ...days.map(M.md)], M.scoreRows(reaction, rids, days).map((row) => [ACTIVITY_NAMES[row.id] ?? row.id, ...row.cells.map((c) => (c?.status === 'ok' ? `${Math.round(c.value)} ms` : M.DASH))]), 'cx-ms-table')));
        }
      }
      return h('div', { class: 'cx-inner-body', 'data-kind': kind }, kids);
    }
    const cellText = (c) => (c?.status === 'ok' ? scoreText({ status: 'ok', value: c.value }) : (c?.status === 'unset' ? cardTexts.weightsNotSet : M.DASH));

    /** The participant's 추이 graph (same chart code and classes, checkboxes and tooltip), larger, left-aligned, with EVERY date of the period on the x axis. */
    function trendBlock({ kind, days, series, yMax, unit, tip, title = null, noLabel = false }) {
      const on = u.on[kind] ?? (u.on[kind] = new Set(series.map((s) => s.id)));
      const holder = h('div', { class: 'chart-holder cx-chart' });
      const tipBox = h('div', { class: 'chart-tip', role: 'status', hidden: true });
      let lastW = 0;
      const draw = () => {
        const W = Math.max(320, Math.min(980, Math.floor(holder.clientWidth || 800))); lastW = W;
        tipBox.hidden = true;
        holder.replaceChildren(lineChart({ days, series: series.filter((s) => on.has(s.id)), yMax, title: title ?? TEXT.labels[kind] ?? kind, unit, colorIndex: (s) => series.indexOf(series.find((q) => q.id === s.id)), large: true, width: W, pointTip: tip, labelMax: Math.max(6, Math.floor(W / 52)) }), tipBox);
      };
      const show = (e) => {
        const point = e.target.closest?.('.chart-point'); if (!point) return;
        tipBox.textContent = point.getAttribute('data-tip'); tipBox.hidden = false;
        try { const svg = point.ownerSVGElement; const box = svg.getBoundingClientRect(); const hold = holder.getBoundingClientRect(); const vb = svg.viewBox.baseVal; const k = box.width / vb.width;
          tipBox.style.left = `${Math.round(box.left - hold.left + Number(point.getAttribute('data-x')) * k)}px`; tipBox.style.top = `${Math.round(box.top - hold.top + Number(point.getAttribute('data-y')) * k)}px`; } catch { /* no layout (tests): the text is still there */ }
      };
      const hide = (e) => { if (e.target.closest?.('.chart-point')) tipBox.hidden = true; };
      holder.addEventListener('mouseover', show); holder.addEventListener('focusin', show); holder.addEventListener('mouseout', hide); holder.addEventListener('focusout', hide);
      const legend = h('ul', { class: 'chart-legend' }, series.map((s, i) => h('li', {}, h('label', {},
        h('input', { type: 'checkbox', class: 'line-toggle', 'data-series': s.id, checked: on.has(s.id), onchange: (e) => { if (e.target.checked) on.add(s.id); else on.delete(s.id); draw(); } }),
        h('span', { class: 'legend-mark', style: `color:${colorOf(i)}`, 'aria-hidden': 'true' }, MARKER_NAME[markerOf(i)]), ` ${s.name}`,
        s.points.length === 0 ? h('span', { class: 'legend-tag' }, s.unset ? ` ${cardTexts.weightsNotSet}` : ' 점수 없음') : null))));
      draw();
      if (typeof globalThis.ResizeObserver === 'function') new globalThis.ResizeObserver(() => { const w = Math.max(320, Math.min(980, Math.floor(holder.clientWidth || 800))); if (Math.abs(w - lastW) >= 16) draw(); }).observe(holder);
      return h('div', { class: `cx-trend trend-${kind}` }, noLabel ? null : h('p', { class: 'legend-title' }, TEXT.labels[kind]), legend, holder);
    }

    // ---------------------------------------------------------- the screen
    const backButton = h('button', { type: 'button', class: 'back link', onclick: async () => { await memo.flush(); showList(); } }, '← 참가자 목록');
    // 계정 선택: one select of the linked participants (the open one included); a new choice opens that participant (the Today Memo is saved first)
    const accountPick = h('div', { class: 'cx-account-pick' }, h('label', { for: 'cx-account-select' }, TEXT.account),
      h('select', { id: 'cx-account-select', class: 'cx-account-select', onchange: async (e) => { await memo.flush(); showSubject(e.target.value); } },
        (subjects.some((x) => x.code === code) ? subjects : [subject, ...subjects]).map((x) => h('option', { value: x.code, selected: x.code === code }, x.profile?.name ? `${x.profile.name} (${x.code})` : x.code))));
    const root = h('div', { class: 'frame-root cx-root', 'data-code': code },
      h('div', { class: 'cx-top' }, backButton, h('h2', { class: 'cx-name' }, M.nameOfSubject(subject)), accountPick, view.dayPick),
      h('div', { class: 'cx-layout' }, h('div', { class: 'cx-main' }, tabs, body), memo.el));
    drawBody();
    frame(root);
  }

  return { showList, showSubject, flush: () => Promise.all([...memos.values()].map((m) => m.flush())), destroy, memos, uis };
}

/** A table of text cells; the first cell of a row is its header. */
function table(head, rows, cls = '') {
  return h('div', { class: 'frame-table-wrap' }, h('table', { class: `frame-table ${cls}`.trim() }, h('thead', {}, h('tr', {}, head.map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))));
}
