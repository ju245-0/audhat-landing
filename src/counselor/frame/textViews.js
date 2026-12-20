// 상세 > 세션 기록: the drawings of the 3 text activities (기억하고 답변하기 / 소음 속 듣기 / 받아 말하기). Pure drawing over the models of ./visuals.js.
// A field a model does not have is not shown. Every result carries a SHAPE and a word as well as a colour (● 맞음 / ✕ 틀림 / ▲ 늦음 / □ 없음).
import { h } from '../../ui/dom.js';
import { barChart } from '../../results/charts.js';
import { KIND_STYLE, OUTCOME_FILL, OUTCOME_LABEL, markLegend, timelineChart } from './timelineChart.js';
import { WORD_STATE_LABEL, dictationChips, outcomeOf, storyTimeline } from './visuals.js';
import { tagLabel } from '../../report/buildReport.js';

export const TEXT_ACTIVITIES = Object.freeze(['recall_answer', 'listening_in_noise', 'dictation']);
const SYMBOL = Object.freeze({ right: '●', wrong: '✕', late: '▲', none: '□' });
const secs = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)}초` : null);
const KIND_OF = Object.freeze({ right: 'right', wrong: 'wrong', late: 'late', none: 'none' });

/** [{ outcome, symbol, text }] for the tag cell: one badge (shape + word + colour) and the tag names. Null outcome (no tag) -> a dash. */
export function outcomeBadge(tags) {
  const o = outcomeOf(tags);
  if (!o) return h('span', { class: 'outcome outcome-none-tag' }, '-');
  const color = KIND_STYLE[KIND_OF[o]].color;
  return h('span', { class: `outcome outcome-${o}`, 'data-outcome': o, style: `color:${color};font-weight:600` }, `${SYMBOL[o]} ${OUTCOME_LABEL[o]}`, (tags.map(tagLabel).join(', ') === OUTCOME_LABEL[o] ? null : h('span', { class: 'outcome-tags', style: 'color:#333;font-weight:400' }, ` (${tags.map(tagLabel).join(', ')})`)));
}

const expectedText = (e) => `${e.canonical}${e.accepted.length ? ` (허용: ${e.accepted.join(', ')})` : ''}`;
const timeText = (q) => {
  const w = q.answerWindow; const a = q.answer;
  const parts = [Number.isFinite(w?.lengthMs) ? `답할 시간 ${secs(w.lengthMs)}` : null, secs(a?.firstKeyMs) ? `첫 입력 ${secs(a.firstKeyMs)}` : null,
    a?.keyMs?.length ? `입력 ${a.keyMs.filter(Number.isFinite).length}번` : null, secs(a?.submitMs) ? `제출 ${secs(a.submitMs)}${a.autoSubmitted ? ' (시간 끝)' : ''}` : null, Number.isFinite(q.rtMs) ? `반응 ${q.rtMs}ms` : null];
  return parts.filter(Boolean).join(' · ') || '-';
};

/** The chart spec of one story: row 0 = the story (ONE band: from its onset to the first question's beep; the clip length is not saved), then one row per question. */
export function storyChartSpec(t) {
  const items = []; const rows = ['이야기', ...t.questions.map((q, i) => `질문 ${i + 1}`)];
  const q0 = t.questions[0]; const end = q0?.beepAtMs ?? q0?.atMs;
  if (Number.isFinite(t.story.atMs) && Number.isFinite(end) && end > t.story.atMs) items.push({ type: 'band', row: 0, from: t.story.atMs, to: end, fill: '#cde4f5', label: '이야기', tip: '이야기 소리 시작부터 첫 질문 전까지' });
  t.questions.forEach((q, i) => {
    const row = i + 1; const o = outcomeOf(q.tags) ?? 'none'; const w = q.answerWindow;
    if (Number.isFinite(q.atMs) && Number.isFinite(q.endMs) && q.endMs > q.atMs) items.push({ type: 'band', row, from: q.atMs, to: q.endMs, fill: '#e8e8e8', label: '질문', tip: '질문 소리' });
    if (Number.isFinite(w?.openMs) && Number.isFinite(w?.endMs)) items.push({ type: 'band', row, from: w.openMs, to: w.endMs, fill: OUTCOME_FILL[o], label: '답할 시간', tip: `답할 시간 · ${OUTCOME_LABEL[o]}` });
    const keys = (q.answer?.keyMs ?? []).filter(Number.isFinite);
    for (const k of keys) items.push({ type: 'mark', row, at: k, kind: 'key', tip: `입력 ${secs(k)}` });
    if (Number.isFinite(q.answer?.submitMs)) items.push({ type: 'mark', row, at: q.answer.submitMs, kind: KIND_OF[o], tip: `제출 ${secs(q.answer.submitMs)} · ${OUTCOME_LABEL[o]}` });
  });
  return { rows, items };
}

function storyBlock(activityId, t, i, { chartWithTable }) {
  const spec = storyChartSpec(t);
  const reveal = (label, make) => {
    const box = h('div', { class: 'reveal-box', hidden: true }, make());
    const btn = h('button', { type: 'button', class: 'reveal-btn', 'aria-expanded': 'false', onclick: () => { box.hidden = !box.hidden; btn.setAttribute('aria-expanded', String(!box.hidden)); } }, label);
    return [btn, box];
  };
  const noise = t.noise ? Object.entries({ '목표 SNR(dB)': t.noise.snrDbTarget, '잰 SNR(dB)': t.noise.snrDbMeasured, '말하는 사람 수': t.noise.talkers, '소음 앞 여유(ms)': t.noise.leadInMs, '소음 뒤 여유(ms)': t.noise.tailMs, '목표 소리 크기(dBFS)': t.noise.targetRmsDbfs, '소음 소리 수': Array.isArray(t.noise.babble) ? t.noise.babble.length : null, '소음 시드': t.noise.seed }).filter(([, v]) => v !== null && v !== undefined) : [];
  const rows = t.questions.map((q, k) => [`Q${k + 1}`, h('span', {}, q.questionText || '-'), q.answer ? (q.answer.text || '(빈 답)') : '답 기록 없음', q.expected.length ? q.expected.map(expectedText).join(' / ') : '-', outcomeBadge(q.tags), timeText(q)]);
  const textRows = t.questions.map((q) => [q.answer?.text ?? '-', q.expected.map(expectedText).join(' / ') || '-', q.tags.map(tagLabel).join(', ') || '-', timeText(q)]);
  const tbl = h('div', { class: 'frame-table-wrap' }, h('table', { class: 'frame-table drawing-table story-answers' }, h('thead', {}, h('tr', {}, ['질문', '질문 글', '내 답', '정답', '결과', '시간'].map((x) => h('th', { scope: 'col' }, x)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, n) => (n === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))));
  return h('section', { class: 'drawing-story', 'data-story': t.storyId },
    h('h4', {}, `이야기 ${i + 1}`), h('p', { class: 'note' }, t.note),
    h('div', { class: 'reveal-row' }, reveal('지문 보기', () => h('p', { class: 'story-text' }, t.text || '지문 글이 기록에 없어요.')), activityId === 'listening_in_noise' && noise.length ? reveal('소음 보기', () => h('dl', { class: 'noise-settings' }, noise.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, String(v))]))) : null),
    tbl,
    chartWithTable({ chart: (width) => timelineChart({ width, title: `이야기 ${i + 1} 시간축`, lengthMs: t.lengthMs, rows: spec.rows, items: spec.items }), head: ['질문', '내 답', '정답', '결과', '시간'], rows: textRows.map((r, k) => [`Q${k + 1}`, ...r]), caption: `이야기 ${i + 1} 시간축` }));
}

function storyView(activityId, record, ctx) {
  const m = storyTimeline(activityId, record); if (!m.available || !m.trials.length) return null;
  return h('div', { class: `frame-drawing drawing-${activityId}`, 'data-drawing': activityId },
    markLegend([{ kind: 'right', label: '맞음 (● 초록)' }, { kind: 'wrong', label: '틀림 (✕ 주황)' }, { kind: 'late', label: '늦음 (▲ 노랑)' }, { kind: 'none', label: '답 없음 (□ 속이 빈 회색)' }, { kind: 'key', label: '글자 입력 시각 (●)' }]),
    m.trials.map((t, i) => storyBlock(activityId, t, i, ctx)));
}

/** Words of what was said, each with the state the scorer gave the matching error (ok when none matches). */
export function saidWords(t) {
  const left = t.errors.filter((e) => e.said).map((e) => ({ ...e }));
  const missing = t.errors.filter((e) => e.type === 'transposition').map((e) => e.text);
  return (t.said || '').split(/\s+/).filter(Boolean).map((w) => {
    const i = left.findIndex((e) => e.said === w);
    if (i >= 0) { const e = left.splice(i, 1)[0]; return { text: w, state: e.type }; }
    const j = missing.indexOf(w); if (j >= 0) { missing.splice(j, 1); return { text: w, state: 'transposition' }; }
    return { text: w, state: 'ok' };
  });
}
const chip = (text, state) => h('li', { class: `word-chip chip-${state}`, 'data-state': state }, text, state === 'ok' ? null : h('span', { class: 'chip-state' }, ` ${WORD_STATE_LABEL[state] ?? state}`));

function dictationView(record, { chartWithTable }) {
  const v = dictationChips(record); if (!v.available || !v.trials.length) return null;
  const dist = v.positions;
  return h('div', { class: 'frame-drawing drawing-dictation', 'data-drawing': 'dictation' },
    h('p', { class: 'note' }, `칸마다 상태를 글로도 적어요: ${Object.values(WORD_STATE_LABEL).join(' · ')}. 빠뜨린 단어는 제시문 줄에만 보여요.`),
    v.trials.map((t, i) => h('section', { class: 'drawing-sentence', 'data-trial': t.trialId },
      h('h4', {}, `문장 ${i + 1}`),
      h('p', { class: 'chip-line-label' }, '제시문(정답)'), h('ul', { class: 'chip-list chip-line-original', 'aria-label': '제시문' }, t.words.map((w) => chip(w.text, w.state))),
      h('p', { class: 'chip-line-label' }, '입력문'), t.said ? h('ul', { class: 'chip-list chip-line-said', 'aria-label': '입력문' }, saidWords(t).map((w) => chip(w.text, w.state))) : h('p', { class: 'empty' }, '입력한 글이 없어요.'))),
    h('h4', {}, '오류 위치 분포(앞 · 가운데 · 뒤)'),
    v.errorCount === 0 ? h('p', { class: 'empty' }, '오류가 없어요.') : chartWithTable({ chart: (width) => barChart({ items: dist.map((d) => ({ label: d.label, value: d.count, valueText: `${d.count}개` })), max: Math.max(1, ...dist.map((d) => d.count)), title: '오류 위치 분포', width }), head: ['위치', '오류 수'], rows: dist.map((d) => [d.label, d.count]), caption: '오류 위치 분포' }));
}

/** The drawing of one text-activity record, or null. */
export function textDrawing(record, ctx) {
  const id = record?.activityId;
  if (id === 'recall_answer' || id === 'listening_in_noise') return storyView(id, record, ctx);
  if (id === 'dictation') return dictationView(record, ctx);
  return null;
}
