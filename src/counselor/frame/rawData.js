// 상세 > 결과 > raw data: one compact row per scored item for ONE activity record: 사용자 입력 | 정답 | 정오답 결과(태그) | RT, grouped by block / trial.
// PURE. Everything comes from the models of ./visuals.js (which reuse the scorers' own tags); nothing is classified or scored here. Practice items are left out;
// a field the record does not have is a dash, never a guess.
import { KEY_NAMES } from '../../ui/keyImages.js';
import { tagLabel } from '../../report/buildReport.js';
import { rescoreUnits as dictationUnits } from '../../activities/dictation/activity.js';
import { dictationChips, flagsTimeline, instructionTimeline, shapeTimeline, songTimeline, storyTimeline, voiceMap } from './visuals.js';

const keyName = (k) => KEY_NAMES[k] ?? String(k);
const DASH = '-';
const join = (list, sep = ', ') => (list.length ? list.join(sep) : DASH);
const rtOf = (v) => (Number.isFinite(v) ? Math.round(v) : null);
const row = (group, trialId, input, expected, tags, rtMs) => ({ group, trialId, input, expected, tags: tags ?? [], rtMs: rtOf(rtMs) });

function songRows(record) {
  const m = songTimeline(record); if (!m.available) return null;
  return m.trials.flatMap((t) => t.targets.map((x) => {
    const pressed = (x.tags ?? []).some((g) => g === 'HIT' || g === 'LAT');
    return row(t.trialId, `${t.trialId} · ${x.index + 1}번째`, pressed ? '스페이스 누름' : '누르지 않음', `제시어 "${t.targetWord}" (${(x.atMs / 1000).toFixed(1)}초)`, x.tags, x.rtMs);
  }));
}
function voiceRows(record) {
  const m = voiceMap(record); if (!m.available) return null;
  return m.trials.flatMap((t) => t.utterances.filter((u) => u.correctAnswer !== null).map((u) => row(t.trialId, `${t.trialId} · ${u.index + 1}번째 발화`, u.answer ?? '누르지 않음', u.correctAnswer, u.tags, u.rtMs)));
}
function instructionRows(record) {
  const m = instructionTimeline(record); if (!m.available) return null;
  return m.trials.filter((t) => !t.practice).flatMap((t) => t.instructions.map((ins, k) => row(t.trialId, `${t.trialId} · 지시 ${k + 1}`,
    k === 0 ? join(t.presses.filter((p) => p.inTrial).map((p) => p.name)) : '(문장 전체 입력은 첫 줄에)', ins.negated ? `${ins.keyName} 누르지 않기` : `${ins.keyName} ${ins.count}번`, ins.tags, ins.rtMs)));
}
function flagsRows(record) {
  const m = flagsTimeline(record); if (!m.available) return null;
  return m.trials.filter((t) => !t.practice).flatMap((t) => t.items.map((it, i) => row(t.trialId, `${t.trialId} · ${i + 1}번`, join(t.presses.filter((p) => p.itemIndex === i).map((p) => p.name)),
    it.expected.length ? it.expected.map(keyName).join(' → ') : '누르지 않기', it.tags, it.rtMs)));
}
function shapeRows(record) {
  const m = shapeTimeline(record); if (!m.available) return null;
  return m.trials.filter((t) => !t.practice).flatMap((t) => t.items.map((it, i) => row(t.trialId, `${t.trialId} · ${i + 1}번`,
    join(t.presses.filter((p) => p.atMs >= it.windowStartMs && p.atMs < it.windowEndMs).map((p) => p.name)), it.correctKey ? keyName(it.correctKey) : DASH, it.tags, it.rtMs)));
}
function storyRows(activityId, record) {
  const m = storyTimeline(activityId, record); if (!m.available) return null;
  return m.trials.flatMap((t) => t.questions.map((q, k) => row(t.storyId, `${t.storyId} · 질문 ${k + 1}`, q.answer ? (q.answer.text || '(빈 답)') : DASH, join(q.expected.map((e) => e.canonical), ' / '), q.tags, q.rtMs)));
}
function dictationRows(record) {
  const m = dictationChips(record); if (!m.available) return null;
  let units = []; try { units = dictationUnits(record); } catch { units = []; }
  return m.trials.map((t) => {
    const mine = units.filter((u) => u.attrs?.trialId === t.trialId);
    return row(t.trialId, t.trialId, t.said || DASH, t.original, [...new Set(mine.flatMap((u) => u.tags))], mine.map((u) => u.measures?.rt_ms).find(Number.isFinite));
  });
}

/** Tag -> how many rows carry it (a row with 2 tags counts for both). [{ tag, label, count }] sorted by count. */
export function tagCounts(rows) {
  const c = new Map();
  for (const r of rows) for (const g of new Set(r.tags)) c.set(g, (c.get(g) ?? 0) + 1);
  return [...c.entries()].map(([tag, count]) => ({ tag, label: tagLabel(tag), count })).sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : 1));
}
/** The result cell: tag names with the codes, or a dash. */
export const resultText = (tags) => (tags.length ? tags.map((t) => `${tagLabel(t)} (${t})`).join(', ') : DASH);
export const countsText = (rows) => { const c = tagCounts(rows); return c.length ? c.map((x) => `${x.label} ${x.count}`).join(' · ') : '태그 없음'; };

/** { available, rows, groups: [{ group, rows, counts }], counts } for one record (rows have group, trialId, input, expected, tags, rtMs). available = false when the record has no raw data for its activity. */
export function rawDataRows(record) {
  const id = record?.activityId;
  let rows = null;
  try {
    if (id === 'song_word') rows = songRows(record);
    else if (id === 'voice_reaction') rows = voiceRows(record);
    else if (id === 'instruction_key') rows = instructionRows(record);
    else if (id === 'cheongbaek_flags') rows = flagsRows(record);
    else if (id === 'shape_direction_switch') rows = shapeRows(record);
    else if (id === 'recall_answer' || id === 'listening_in_noise') rows = storyRows(id, record);
    else if (id === 'dictation') rows = dictationRows(record);
  } catch { rows = null; }
  if (!rows || !rows.length) return { available: false, rows: [], groups: [], counts: [] };
  const order = [...new Set(rows.map((r) => r.group))];
  return { available: true, rows, groups: order.map((g) => { const mine = rows.filter((r) => r.group === g); return { group: g, rows: mine, counts: tagCounts(mine) }; }), counts: tagCounts(rows) };
}
