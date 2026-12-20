// 상세 > 세션 기록: the drawing of one activity record (the 5 timeline activities). Pure drawing over the models of ./visuals.js; a field a model does not have is simply not shown.
// Each chart goes through chartWithTable (the caller passes it), so every chart has its 표로 보기 table. Practice items are never drawn.
import { h } from '../../ui/dom.js';
import { OUTCOME_LABEL, flagsItems, instructionItems, markLegend, shapeItems, songRowItems, timelineChart, voiceProblemItems } from './timelineChart.js';
import { flagsTable, flagsTimeline, instructionRows, instructionTable, instructionTimeline, outcomeOf, shapeTable, shapeTimeline, songRowsTable, songSummary, songTimeline, voiceMap, voiceTable } from './visuals.js';
import { textDrawing } from './textViews.js';
import { KEY_NAMES } from '../../ui/keyImages.js';

export const DRAWN_ACTIVITIES = Object.freeze(['song_word', 'voice_reaction', 'instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'recall_answer', 'listening_in_noise', 'dictation']);
const keyName = (k) => KEY_NAMES[k] ?? String(k);
const secs = (ms) => `${(ms / 1000).toFixed(1)}초`;
const RESULT_LEGEND = Object.freeze([{ kind: 'right', label: `${OUTCOME_LABEL.right} (● 초록)` }, { kind: 'wrong', label: `${OUTCOME_LABEL.wrong} (✕ 주황)` }, { kind: 'late', label: `${OUTCOME_LABEL.late} (▲ 노랑)` }, { kind: 'none', label: `${OUTCOME_LABEL.none} / 없음 (□ 속이 빈 회색)` }]);
const SCROLL_HINT = '차트가 좁은 화면보다 넓으면 좌우로 밀어서 볼 수 있어요.';

const chart = (chartWithTable, { title, spec, lengthMs, tbl }) => chartWithTable({ chart: (width) => timelineChart({ width, title, lengthMs, rows: spec.rows, items: spec.items }), head: tbl.head, rows: tbl.rows, caption: title });
const wrap = (activityId, ...kids) => h('div', { class: `frame-drawing drawing-${activityId}`, 'data-drawing': activityId }, ...kids.filter(Boolean));
const plain = (head, rows) => h('div', { class: 'frame-table-wrap' }, h('table', { class: 'frame-table drawing-table' }, h('thead', {}, h('tr', {}, head.map((t) => h('th', { scope: 'col' }, t)))),
  h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))));

function songView(record, { chartWithTable }) {
  const m = songTimeline(record); if (!m.available || !m.trials.length) return null;
  const sum = songSummary(m.trials); const spec = songRowItems(m.trials);
  return wrap('song_word',
    h('p', { class: 'drawing-summary' }, h('strong', {}, `맞춘 횟수 ${sum.hit} / 전체 제시어 횟수 ${sum.total}`), sum.late ? ` · 늦게 누른 횟수 ${sum.late}` : null),
    markLegend([{ kind: 'target', label: '제시어가 나온 시각 (◆)' }, { kind: 'hit', label: '제때 누름 (●)' }, { kind: 'late', label: '늦게 누름 (▲)' }, { kind: 'repeat', label: '같은 구간에서 또 누름 (◆ 파랑)' }, { kind: 'stray', label: '구간 밖 누름 (✕)' }, { kind: 'none', label: '누르지 못함 (□)' }]),
    h('p', { class: 'note' }, '초록 칸 = 제때 구간, 노랑 칸 = 늦은 구간. 한 줄이 한 노래이고, 줄 이름은 그 노래의 제시어예요.'),
    chart(chartWithTable, { title: '노래 속 단어 찾기 · 노래별 시간축', spec, lengthMs: spec.lengthMs, tbl: songRowsTable(m.trials) }), h('p', { class: 'scroll-hint' }, SCROLL_HINT));
}

function voiceView(record, { chartWithTable }) {
  const m = voiceMap(record); if (!m.available || !m.trials.length) return null;
  return wrap('voice_reaction',
    markLegend([{ kind: 'right', label: '맞게 누름 (●)' }, { kind: 'wrong', label: '틀리게 누름 (✕)' }, { kind: 'late', label: '늦게 누름 (▲)' }, { kind: 'none', label: '누르지 못함 / 그 밖의 누름 (□)' }]),
    h('p', { class: 'note' }, '칸 색이 화자(A·B·C…)예요. 초록·노랑 칸은 화자가 바뀐 곳의 정답 구간이고, 칸 안의 O / X가 맞는 키예요.'),
    m.trials.map((t, i) => {
      const spec = voiceProblemItems(t);
      return h('section', { class: 'drawing-problem' }, h('h4', {}, `문제 ${i + 1}`), h('p', { class: 'drawing-summary' }, `문제 길이 ${secs(t.problemLengthMs)} · 화자 바뀜 ${t.speakerChanges}회 · 화자 ${spec.speakers.join(', ')}`),
        chart(chartWithTable, { title: `목소리 반응하기 · 문제 ${i + 1}`, spec, lengthMs: t.lengthMs, tbl: voiceTable(t) }));
    }), h('p', { class: 'scroll-hint' }, SCROLL_HINT));
}

function instructionView(record, { chartWithTable }) {
  const m = instructionTimeline(record); if (!m.available) return null;
  const trials = m.trials.filter((t) => !t.practice); if (!trials.length) return null;
  const holder = h('div', { class: 'drawing-instruction-chart' });
  let at = 0;
  const draw = () => {
    const t = trials[at];
    holder.replaceChildren(chartWithTable({ chart: (width) => timelineChart({ width, title: `입력 타임라인 · ${t.dsl}`, lengthMs: t.lengthMs, ...instructionItems(t) }), head: instructionTable(t).head, rows: instructionTable(t).rows, caption: `입력 타임라인 · ${t.dsl}` }));
  };
  const pick = trials.length > 1 ? h('label', { class: 'frame-which' }, '문장 ', h('select', { class: 'visual-trial-select', onchange: (e) => { at = Number(e.target.value); draw(); } }, trials.map((t, i) => h('option', { value: i }, `${i + 1}번 · ${t.dsl}`)))) : null;
  draw();
  const rows = instructionRows(trials);
  return wrap('instruction_key', h('h4', {}, '문장별 기대와 누른 키'), plain(rows.head, rows.rows), h('h4', {}, '문장 하나의 입력 타임라인'), pick, holder,
    h('p', { class: 'note' }, '● = 누른 키, 속이 빈 ● = 시행 밖에서 누름, 점선 = 지시 끝, 맨 오른쪽 점선 = 시행 끝. 들려준 문장 글은 기록에 없어서, 지시 표기에서 말로 풀어 적었어요.'), h('p', { class: 'scroll-hint' }, SCROLL_HINT));
}

function blocksView(activityId, model, { chartWithTable }, { itemsOf, tableOf, titleOf, note, legend }) {
  const m = model; if (!m.available) return null;
  const blocks = m.trials.filter((t) => !t.practice); if (!blocks.length) return null;
  return wrap(activityId, markLegend(legend), h('p', { class: 'note' }, note),
    blocks.map((t, i) => h('section', { class: 'drawing-block' }, h('h4', {}, `블록 ${i + 1}`),
      chart(chartWithTable, { title: titleOf(i), spec: itemsOf(t), lengthMs: t.lengthMs, tbl: tableOf(t) }))), h('p', { class: 'scroll-hint' }, SCROLL_HINT));
}

/** The drawing of one activity record, or null (no model for the activity, or the record has no data for it). */
export function recordDrawing(record, ctx) {
  const id = record?.activityId;
  if (id === 'recall_answer' || id === 'listening_in_noise' || id === 'dictation') return textDrawing(record, ctx);
  if (id === 'song_word') return songView(record, ctx);
  if (id === 'voice_reaction') return voiceView(record, ctx);
  if (id === 'instruction_key') return instructionView(record, ctx);
  if (id === 'cheongbaek_flags') {
    return blocksView(id, flagsTimeline(record), ctx, { itemsOf: (t) => flagsItems(t, outcomeOf, keyName), tableOf: flagsTable, titleOf: (i) => `청기백기 · 블록 ${i + 1}`, legend: RESULT_LEGEND,
      note: '한 줄이 지시 하나예요. 칸 = 그 지시의 답할 시간, 칸 안의 글 = 맞는 키, 표식 위의 글 = 실제로 누른 키예요.' });
  }
  if (id === 'shape_direction_switch') {
    return blocksView(id, shapeTimeline(record), ctx, { itemsOf: (t) => shapeItems(t, outcomeOf, keyName), tableOf: shapeTable, titleOf: (i) => `모양 방향 바꾸기 · 블록 ${i + 1}`,
      legend: [...RESULT_LEGEND, { kind: 'cue', label: '단서가 나온 시각 (■ 파랑)' }, { kind: 'target', label: '보여 준 자극 (◆ 검정)' }],
      note: '한 줄이 한 문제이고 줄 이름의 모양 / 방향이 그때의 규칙이에요. 연한 칸 = 문제 시간, 색 칸 = 답할 시간(칸 안의 글 = 맞는 키)이에요.' });
  }
  return null;
}
