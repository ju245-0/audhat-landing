// 보호자 모드 screen: READ-ONLY and FINAL RESULTS ONLY. It draws what GET /guardian/results sends (src/guardian/results.js: scores, reaction-time medians, participation, per-trial outcome in four plain classes
// with the user's input and the expected answer) and asks the server for nothing else: no records, no settings, no memo, no tags, no weights. 요약 | 상세 (세션 기록 only) | 추이, with a 날짜 선택.
import { h } from '../ui/dom.js';
import { ACTIVITY_NAMES, elementName } from '../designer/dictionary.js';
import { MAIN_ELEMENT_IDS } from '../designer/allocation.js';
import { messageOf } from '../storage/index.js';
import { addDays, chunk, daysBetween, kstDay, md } from '../counselor/consult/model.js';
import { chartWithTable } from '../counselor/frame/screens.js';
import { trendChart } from '../counselor/frame/trendChart.js';
import { KIND_STYLE, markLegend } from '../counselor/frame/timelineChart.js';

export const GUARDIAN_TABS = Object.freeze([{ id: 'brief', label: '요약' }, { id: 'detail', label: '상세' }, { id: 'trend', label: '추이' }]);
const STATE = Object.freeze({ done: '완료', resumed: '중단 후 완료', aborted: '중단', none: '미참여' });
const SYMBOL = Object.freeze({ right: '●', wrong: '✕', late: '▲', none: '□' });
const COLOR = Object.freeze({ right: KIND_STYLE.right.color, wrong: KIND_STYLE.wrong.color, late: KIND_STYLE.late.color, none: KIND_STYLE.none.color });
const LABEL = Object.freeze({ right: '맞음', wrong: '틀림', late: '늦음', none: '없음' });
const DASH = '기록 없음';
const nameOf = (a) => ACTIVITY_NAMES[a] ?? a;
const scoreText = (v) => (Number.isFinite(v) ? `${Math.round(v)}점` : DASH);
const msText = (v) => (Number.isFinite(v) ? `${Math.round(v)} ms` : DASH);
const table = (head, rows, cls = '') => h('div', { class: 'frame-table-wrap' }, h('table', { class: `frame-table ${cls}`.trim() }, h('thead', {}, h('tr', {}, head.map((t) => h('th', { scope: 'col' }, t)))),
  h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))));
/** The result as shape + colour + word (colour is never the only cue). */
export const outcomeBadge = (o) => h('span', { class: `outcome outcome-${o}`, 'data-outcome': o, style: `color:${COLOR[o]};font-weight:600` }, `${SYMBOL[o]} ${LABEL[o]}`);

/** Per calendar day: done / resumed / aborted from the day records (any finished one makes the day finished; an unfinished one besides makes it 중단 후 완료). */
export function dayStates(days) {
  const by = new Map();
  for (const g of days) by.set(g.day, [...(by.get(g.day) ?? []), g.state]);
  return new Map([...by].map(([day, st]) => [day, !st.some((s) => s !== 'aborted') ? 'aborted' : (st.some((s) => s !== 'done') ? 'resumed' : 'done')]));
}

export function createGuardianScreens({ frame, api, now = () => new Date().toISOString() }) {
  const ui = { tab: 'brief', dayId: null };

  async function show() {
    let res;
    try { res = await api.get('/guardian/results'); } catch { res = { ok: false, status: 0, body: null }; }
    if (!res.ok) { frame(h('h2', {}, '보호자'), h('p', { class: 'error-fact', role: 'alert' }, messageOf(res, '결과를 불러오지 못했어요')), h('button', { type: 'button', class: 'retry', onclick: show }, '다시 시도')); return; }
    const data = res.body;
    if (!data.subject || !data.days.length) { frame(h('h2', {}, '보호자'), h('p', { class: 'empty', role: 'status' }, data.subject ? '아직 기록된 활동이 없어요.' : '연결된 내담자의 결과를 아직 볼 수 없어요.')); return; }
    draw(data);
  }

  function draw(data) {
    const days = data.days; // oldest first
    if (!days.some((g) => g.id === ui.dayId)) ui.dayId = days.at(-1).id;
    const body = h('div', { class: 'cx-body' }); const tabs = h('div', { class: 'frame-top-tabs cx-top-tabs', role: 'tablist', 'aria-label': '보기' });
    const daySelect = h('select', { id: 'cx-day-select', class: 'frame-session-select cx-day-select', onchange: (e) => { ui.dayId = e.target.value; redraw(); } },
      days.slice().reverse().map((g) => h('option', { value: g.id, selected: g.id === ui.dayId }, `${g.day} [${STATE[g.state]}]`)));
    const redraw = () => {
      tabs.replaceChildren(...GUARDIAN_TABS.map((t) => h('button', { type: 'button', class: `frame-tab top-tab top-${t.id}`, role: 'tab', 'aria-selected': String(ui.tab === t.id), onclick: () => { ui.tab = t.id; redraw(); } }, t.label)));
      body.replaceChildren(ui.tab === 'brief' ? brief(data) : ui.tab === 'detail' ? detail(data) : trend(data));
    };
    redraw();
    frame(h('div', { class: 'frame-root cx-root', 'data-code': data.subject.code },
      h('div', { class: 'cx-top' }, h('h2', { class: 'cx-name' }, data.subject.code), h('div', { class: 'cx-day-pick' }, h('label', { for: 'cx-day-select' }, '날짜 선택'), daySelect)),
      h('div', { class: 'cx-layout' }, h('div', { class: 'cx-main' }, tabs, body))));
  }

  // ---------------------------------------------------------------- 요약
  function brief(data) {
    const days = data.days; const today = kstDay(now());
    const from = days[0].day > addDays(today, -27) ? days[0].day : addDays(today, -27);
    const list = daysBetween(from, today); const states = dayStates(days);
    const inPeriod = days.filter((g) => g.day >= from);
    const bar = h('div', { class: 'cx-bar', role: 'list', 'aria-label': '참여 현황' }, chunk(list, 14).map((row) => h('div', { class: 'cx-bar-row', style: `grid-template-columns: repeat(${Math.min(list.length, 14)}, minmax(0, 1fr))` },
      row.map((d) => { const st = states.get(d) ?? 'none'; return h('div', { class: `cx-seg cx-seg-${st}`, role: 'listitem', 'data-day': d, 'data-status': st }, h('span', { class: 'cx-seg-date' }, md(d)), h('span', { class: 'cx-seg-status' }, STATE[st])); }))));
    const counts = new Map();
    for (const g of inPeriod) for (const p of g.plan) { const c = counts.get(p.activityId) ?? { done: 0, resumed: 0, aborted: 0 }; counts.set(p.activityId, c); if (!p.done) c.aborted += 1; else if (p.resumed) c.resumed += 1; else c.done += 1; }
    const recent = inPeriod.slice(-7);
    const cols = recent.map((g) => md(g.day));
    const scoreRows = (ids, label, pick, fmt) => ids.map((id) => [label(id), ...recent.map((g) => fmt(pick(g, id)))]);
    const actIds = data.activityIds.filter((a) => recent.some((g) => g.scores[a] !== undefined));
    const ratings = inPeriod.flatMap((g) => g.plan.map((p) => p.participation)).filter(Number.isInteger);
    const texts = inPeriod.filter((g) => g.evaluationText);
    return h('div', { class: 'cx-brief' },
      h('section', { class: 'cx-section cx-head' }, h('dl', { class: 'cx-facts' }, h('div', {}, h('dt', {}, '사용자번호'), h('dd', { class: 'f-code' }, data.subject.code)), h('div', {}, h('dt', {}, '요약 기간'), h('dd', { class: 'f-period' }, `${from} ~ ${today}`)))),
      h('section', { class: 'cx-section cx-participation' }, h('h3', {}, '참여 현황'), bar, h('p', { class: 'cx-m-of-n' }, `${list.filter((d) => states.has(d)).length}/${list.length}`)),
      h('section', { class: 'cx-section cx-counts' }, h('h3', {}, '활동별 참여 횟수'), counts.size ? table(['활동', '완료', '중단 후 완료', '중단'], [...counts].map(([a, c]) => [nameOf(a), c.done, c.resumed, c.aborted]), 'cx-counts-table') : h('p', { class: 'empty' }, '기간 안에 활동 기록이 없어요.')),
      h('section', { class: 'cx-section cx-scores' }, h('h3', {}, '활동 점수'), actIds.length ? table(['활동', ...cols], scoreRows(actIds, nameOf, (g, a) => g.scores[a], scoreText), 'cx-score-table') : h('p', { class: 'empty' }, DASH)),
      h('section', { class: 'cx-section cx-elements' }, h('h3', {}, '청각 요소 점수'), table(['요소', ...cols], scoreRows(MAIN_ELEMENT_IDS, elementName, (g, e) => g.elements[e], scoreText), 'cx-element-table')),
      h('section', { class: 'cx-section cx-ms' }, h('h3', {}, '반응시간 (활동마다 그날의 중앙값)'), actIds.length ? table(['활동', ...cols], scoreRows(actIds, nameOf, (g, a) => g.rt[a], msText), 'cx-ms-table') : h('p', { class: 'empty' }, DASH)),
      h('section', { class: 'cx-section cx-answers' }, h('h3', {}, '하루 평가'), h('p', { class: 'cx-rating' }, `참여도 평가(활동마다 1~5): ${ratings.length ? `${ratings.length}회 · 평균 ${Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10} / 5` : DASH}`),
        texts.length ? h('ul', { class: 'cx-eval-list' }, texts.map((g) => h('li', {}, h('strong', {}, `${g.day} `), g.evaluationText))) : null));
  }

  // ---------------------------------------------------------------- 상세 > 세션 기록
  function detail(data) {
    const g = data.days.find((x) => x.id === ui.dayId);
    return h('div', { class: 'frame-records' }, h('p', { class: 'frame-session-head' }, `${g.day} · ${STATE[g.state]}`),
      markLegend([{ kind: 'right', label: '맞음 (● 초록)' }, { kind: 'wrong', label: '틀림 (✕ 주황)' }, { kind: 'late', label: '늦음 (▲ 노랑)' }, { kind: 'none', label: '없음 (□ 속이 빈 회색)' }]),
      g.activities.length === 0 ? h('p', { class: 'empty' }, '이 날에는 활동 기록이 없어요.') : g.activities.map((a, i) => h('section', { class: 'frame-activity-rec', 'data-activity': a.activityId },
        h('h3', {}, `[${a.order ?? i + 1}] ${nameOf(a.activityId)} - ${a.completed ? '완료' : '중단'}`),
        h('p', { class: 'drawing-summary' }, ['right', 'wrong', 'late', 'none'].map((o) => `${SYMBOL[o]} ${LABEL[o]} ${a.counts[o]}`).join(' · '), ` · 활동 점수 ${scoreText(a.score)} · 반응시간 중앙값 ${msText(a.rtMedianMs)}`),
        a.trials.length ? table(['번호', '내가 한 것', '맞는 답', '결과', '반응시간(ms)'], a.trials.map((t) => [t.n, t.input, t.expected, outcomeBadge(t.outcome), Number.isFinite(t.rtMs) ? t.rtMs : '-']), 'raw-trials') : h('p', { class: 'empty' }, '문항 기록이 없어요.'))));
  }

  // ---------------------------------------------------------------- 추이: final scores and reaction times per day record
  function trend(data) {
    const xs = data.days.map((g, i) => ({ label: data.days.filter((x) => x.day === g.day).length > 1 ? `${md(g.day)}-${data.days.filter((x, j) => x.day === g.day && j <= i).length}` : md(g.day), empty: false }));
    const block = (title, ids, name, pick, yMax, unit) => {
      const series = ids.map((id) => ({ id, name: name(id), points: data.days.flatMap((g, i) => (Number.isFinite(pick(g, id)) ? [{ i, value: pick(g, id), flags: {}, tip: `${xs[i].label} · ${name(id)} ${Math.round(pick(g, id))}${unit}` }] : [])) })).filter((s) => s.points.length);
      if (!series.length) return h('section', { class: 'frame-trend-block' }, h('h3', {}, title), h('p', { class: 'empty' }, DASH));
      return h('section', { class: 'frame-trend-block' }, h('h3', {}, title), chartWithTable({ chart: (width) => trendChart({ xs, series, yMax, title, unit, width }), head: ['날짜', ...series.map((s) => s.name)],
        rows: xs.map((x, i) => [x.label, ...series.map((s) => { const p = s.points.find((q) => q.i === i); return p ? `${Math.round(p.value)}${unit}` : DASH; })]), caption: title }));
    };
    const rtMax = Math.max(1000, ...data.days.flatMap((g) => Object.values(g.rt).filter(Number.isFinite)));
    return h('div', { class: 'frame-trend' },
      block('활동별 점수', data.activityIds, nameOf, (g, a) => g.scores[a], 100, ''), block('청각 요소별 점수', MAIN_ELEMENT_IDS, elementName, (g, e) => g.elements[e], 100, ''),
      block('반응시간(ms) · 활동마다 그날의 중앙값', data.activityIds, nameOf, (g, a) => g.rt[a], rtMax, ' ms'));
  }

  return { show };
}
