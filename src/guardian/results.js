// 보호자 results: what a guardian may see, computed ON THE SERVER from the stored records (server/services.js guardianResults) and nothing else.
// FINAL RESULTS ONLY: scores (0-100), reaction-time medians, participation, and per-trial outcome in four plain classes with the user's input and the expected answer.
// It never carries tag names or codes, weights, the activity->element links, windows / thresholds, settings fields or the scoring version.
// Pure (no DOM, no storage): shared by the Node server and the Cloudflare Worker. A score the settings cannot give is null (the screen says 기록 없음), never 0.
import { describeTimes, elementResults, evaluateSession, isCompleted } from '../report/buildReport.js';
import { foldRecords } from '../flow/resume.js';
import { MAIN_ELEMENT_IDS } from '../designer/allocation.js';
import { ACTIVITY_NAMES } from '../designer/dictionary.js';
import { rawDataRows } from '../counselor/frame/rawData.js';
import { outcomeOf } from '../counselor/frame/visuals.js';

export const OUTCOMES = Object.freeze(['right', 'wrong', 'late', 'none']);
const OFFSET_MIN = 540;
const dayOf = (iso) => new Date(Date.parse(iso) + OFFSET_MIN * 60000).toISOString().slice(0, 10);
const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const num = (r) => (r?.status === 'ok' && Number.isFinite(r.value) ? r1(r.value) : null);

/** One row's class. A sentence (받아 말하기) is right only when every part is right; no input at all is none. */
function outcomeOfRow(activityId, row) {
  if (activityId === 'dictation') {
    if (row.input === '-' || row.tags.length === 0) return 'none';
    return row.tags.every((t) => t === 'COR') ? 'right' : 'wrong';
  }
  return outcomeOf(row.tags) ?? 'none';
}

function activityView(s, document) {
  const r = s.record; const a = r.activityId;
  const rows = rawDataRows(r).rows.map((x, i) => ({ n: i + 1, group: x.group, input: x.input, expected: x.expected, outcome: outcomeOfRow(a, x), rtMs: x.rtMs }));
  const el = elementResults(document, s);
  const counts = Object.fromEntries(OUTCOMES.map((o) => [o, rows.filter((x) => x.outcome === o).length]));
  return {
    activityId: a, order: Number.isFinite(r.data?.flow?.order) ? r.data.flow.order : null, completed: isCompleted(r),
    score: num(s.ev?.activityScore), elements: Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => [e, num(el[e])])),
    rtMedianMs: describeTimes(s.counted.map((u) => u.measures?.rt_ms)).median ?? null, counts, trials: rows,
  };
}

/** @param {Array} records  the client's stored records, the counselor's excluded ones already removed; @param {object} document  the settings document in force (used here, never sent) */
export function buildGuardianResults(records, document) {
  const reg = foldRecords(records).filter((r) => (r.mode ?? 'regular') === 'regular');
  const flows = reg.filter((r) => r.kind === 'flow'); const sess = reg.filter((r) => r.kind === 'session');
  const bySession = new Map();
  for (const f of flows) for (const p of f.data?.plan ?? []) if (p.sessionId) bySession.set(p.sessionId, f.id);
  const members = new Map(flows.map((f) => [f.id, []])); const orphans = [];
  for (const s of sess) { const fid = s.data?.flow?.dailySessionId ?? bySession.get(s.sessionId); if (fid && members.has(fid)) members.get(fid).push(s); else orphans.push(s); }
  const groups = [];
  for (const f of flows) {
    const startedAt = f.data?.startedAt ?? f.recordedAt; const status = f.data?.status;
    groups.push({ id: f.id, startedAt, state: status === 'completed' ? ((f.data?.chainIds?.length ?? 1) > 1 ? 'resumed' : 'done') : 'aborted', flow: f, sessions: members.get(f.id) });
  }
  for (const s of orphans) groups.push({ id: s.id, startedAt: s.recordedAt, state: isCompleted(s) ? 'done' : 'aborted', flow: null, sessions: [s] });
  groups.sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : (a.id < b.id ? -1 : 1)));
  const days = groups.map((g) => {
    const evals = g.sessions.map((r) => evaluateSession(r, document)).sort((a, b) => (a.record.data?.flow?.order ?? 99) - (b.record.data?.flow?.order ?? 99) || (a.record.recordedAt < b.record.recordedAt ? -1 : 1));
    const activities = evals.map((s) => activityView(s, document));
    const ids = [...new Set(activities.map((a) => a.activityId))];
    const avg = (pick) => Object.fromEntries(ids.map((id) => [id, r1(mean(activities.filter((a) => a.activityId === id).map(pick).filter(Number.isFinite)))]));
    const plan = (g.flow?.data?.plan ?? []).map((p) => ({ order: p.order ?? null, activityId: p.activityId, done: p.status === 'completed', resumed: (p.previousSessionIds ?? []).length > 0, participation: Number.isInteger(p.participation) ? p.participation : null }));
    const text = g.flow?.data?.dailyEvaluation?.text;
    return {
      id: g.id, day: dayOf(g.startedAt), state: g.state, plan, evaluationText: typeof text === 'string' && text.trim() ? text.trim() : null, activities,
      scores: avg((a) => a.score), rt: avg((a) => a.rtMedianMs),
      elements: Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => [e, r1(mean(activities.map((a) => a.elements[e]).filter(Number.isFinite)))])),
    };
  });
  return { activityIds: Object.keys(ACTIVITY_NAMES), days };
}
