// The counselor subject frame (old desktop layout): PURE model functions. No DOM, no storage, no fetch, no clock.
// Everything is computed now from the raw records + the settings document the counselor picked (scores are never stored).
// Terms: a "day session" (하루 세션) = one daily-flow record with its activity sessions (or one old single session without a flow record).
import { DEFAULT_MIN_ITEMS, reportSettingsOf } from '../../designer/reportSettings.js';
import { ACTIVITY_NAMES, APPROX_TIME_ACTIVITIES, TAG_DICTIONARY, elementName } from '../../designer/dictionary.js';
import { MAIN_ELEMENT_IDS } from '../../designer/allocation.js';
import { hasExample } from '../../designer/example.js';
import { describeTimes, elementResults, evaluateSession, isCompleted, sessionFacts, tagLabel } from '../../report/buildReport.js';
import { parseTag } from '../../scoring_v3/index.js';
import { trialDetails } from '../data.js';
import { foldRecords } from '../../flow/resume.js';

export const OFFSET_MIN = 540;
export const STATUS_LABEL = Object.freeze({ completed: '완료', interrupted: '중단', in_progress: '진행 중' });
export const SMALL_N = Object.freeze({ threshold: DEFAULT_MIN_ITEMS, provisional: true });
/** The 문항 수 경고 기준 of a settings document (older documents without the key fall back to the default). */
export function smallNOf(settings) { const r = reportSettingsOf(settings); return { threshold: r.minItemCount, provisional: r.minItemProvisional }; }
const CORRECT = new Set(['HIT', 'COR', 'CRJ']);
const nameOf = (id) => ACTIVITY_NAMES[id] ?? id;
const round = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
export const dayOf = (iso) => new Date(Date.parse(iso) + OFFSET_MIN * 60000).toISOString().slice(0, 10);
const isCorrect = (u) => u.tags.some((t) => CORRECT.has(parseTag(t).code));

// ---------------------------------------------------------------- 1. day sessions (the left list)
/**
 * @returns {Array<{id, kind: 'flow'|'single', day, startedAt, status, label, partial, flow, sessions, plan}>} oldest first. Regular records only.
 * label = "MM/DD-n" (n = which one of that day). status: completed | interrupted | in_progress. partial = not everything was completed.
 */
export function groupDaySessions(records) {
  const reg = foldRecords(records).filter((r) => (r.mode ?? 'regular') === 'regular'); // a continued day is one day; superseded sessions are left out
  const flows = reg.filter((r) => r.kind === 'flow');
  const sess = reg.filter((r) => r.kind === 'session');
  const bySession = new Map();
  for (const f of flows) for (const p of f.data?.plan ?? []) if (p.sessionId) bySession.set(p.sessionId, f.id);
  const members = new Map(flows.map((f) => [f.id, []]));
  const orphans = [];
  for (const s of sess) {
    const fid = s.data?.flow?.dailySessionId ?? bySession.get(s.sessionId);
    if (fid && members.has(fid)) members.get(fid).push(s); else orphans.push(s);
  }
  const order = (s) => s.data?.flow?.order ?? 99;
  const byTime = (a, b) => (order(a) - order(b)) || (a.recordedAt < b.recordedAt ? -1 : 1);
  const flowStatus = (st) => (st === 'completed' ? 'completed' : st === 'in_progress' ? 'in_progress' : 'interrupted');
  const out = [];
  for (const f of flows) {
    const list = members.get(f.id).sort(byTime);
    const startedAt = f.data?.startedAt ?? f.recordedAt;
    const plan = (f.data?.plan ?? []).map((p) => ({ order: p.order, activityId: p.activityId, name: p.name ?? nameOf(p.activityId), status: p.status, participation: p.participation ?? null }));
    const status = flowStatus(f.data?.status);
    out.push({ id: f.id, kind: 'flow', day: dayOf(startedAt), startedAt, status, flow: f, sessions: list, plan, partial: status !== 'completed' || plan.some((p) => p.status !== 'completed') || list.some((s) => !isCompleted(s)) });
  }
  for (const s of orphans) {
    const status = s.data?.status === 'in_progress' ? 'in_progress' : (isCompleted(s) ? 'completed' : 'interrupted');
    out.push({ id: s.id, kind: 'single', day: dayOf(s.recordedAt), startedAt: s.recordedAt, status, flow: null, sessions: [s], plan: [], partial: status !== 'completed' });
  }
  out.sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : (a.id < b.id ? -1 : 1)));
  const seen = new Map();
  for (const g of out) { const n = (seen.get(g.day) ?? 0) + 1; seen.set(g.day, n); g.label = `${g.day.slice(5, 7)}/${g.day.slice(8, 10)}-${n}`; }
  return out;
}
export const groupTitle = (g) => `${g.day} ${g.startedAt ? new Date(Date.parse(g.startedAt) + OFFSET_MIN * 60000).toISOString().slice(11, 16) : ''} [${STATUS_LABEL[g.status]}]`.replace('  ', ' ');

// ---------------------------------------------------------------- 2. evaluation of day sessions (settings picked by the counselor)
const sameSettings = (u, sel) => !u || !sel || (u.version === sel.version && u.ownerType === sel.ownerType);
/**
 * Evaluates every kept session once. `selectedUsed` = the settings entry picked ({ownerType, version}); a record stamped with a different one is "이전 기록".
 * @returns {Array} groups with: evals (per kept session), excluded (record ids left out), corrected, earlier, scores {activityId: {status,value,n}}, elements {elementId: {status,value}}, rt {activityId: median}
 */
export function evaluateGroups(groups, { settings = null, excludedIds = [], selectedUsed = null } = {}) {
  const skip = new Set(excludedIds);
  return groups.map((g) => {
    const kept = g.sessions.filter((s) => !skip.has(s.id));
    const evals = kept.map((r) => { const s = evaluateSession(r, settings); s.elementRes = elementResults(settings, s); return s; });
    const scores = {}; const rt = {}; const elVals = Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => [e, []]));
    for (const a of new Set(evals.map((s) => s.record.activityId))) {
      const mine = evals.filter((s) => s.record.activityId === a);
      const ok = mine.map((s) => s.ev?.activityScore).filter((x) => x?.status === 'ok' && Number.isFinite(x.value)).map((x) => x.value);
      const unset = mine.some((s) => s.ev?.activityScore?.status === 'unset');
      scores[a] = ok.length ? { status: 'ok', value: round(mean(ok), 2), n: ok.length } : { status: unset ? 'unset' : 'none', value: null, n: 0 };
      rt[a] = describeTimes(mine.flatMap((s) => s.counted.map((u) => u.measures?.rt_ms))).median;
    }
    for (const s of evals) for (const e of MAIN_ELEMENT_IDS) if (s.elementRes[e].status === 'ok') elVals[e].push(s.elementRes[e].value);
    const elements = Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => [e, elVals[e].length ? { status: 'ok', value: round(mean(elVals[e]), 2) } : { status: evals.length ? 'unset' : 'none', value: null }]));
    return {
      ...g, evals, excluded: g.sessions.filter((s) => skip.has(s.id)).map((s) => s.id), corrected: g.sessions.some((s) => skip.has(s.id)),
      earlier: kept.some((r) => !sameSettings(r.settingsUsed, selectedUsed)), scores, elements, rt,
    };
  });
}

// ---------------------------------------------------------------- 3. trend (the 추이 tab)
export const TREND_TABS = Object.freeze([
  { id: 'total', label: '세션 총점' }, { id: 'activity', label: '활동별 점수' }, { id: 'element', label: '청각 요소별' },
]);
/** The session-total tab: the current scoring rules define NO total over activities (legacy = plain mean of activity scores). Kept, but not drawn. */
export const TOTAL_UNAVAILABLE = '현재 채점 규칙에는 활동 점수를 합친 "세션 총점"이 정해져 있지 않아요. 활동끼리 합산하거나 순위를 매기지 않아요. 규칙이 정해지면 여기에 그려요.';
export const monthsOf = (egroups) => [...new Set(egroups.map((g) => g.day.slice(0, 7)))].sort();

function daysBetween(from, to) {
  const out = []; for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
/** x positions: 'active' = one per day session; 'all' = every calendar day of the period (a day without activity = one "활동 없음" slot). */
export function trendAxis(egroups, { view = 'active', month = null } = {}) {
  const list = egroups.filter((g) => !month || g.day.startsWith(month));
  if (view === 'active') return list.map((g) => ({ key: g.id, label: g.label, day: g.day, group: g, empty: false }));
  if (!list.length && !month) return [];
  const from = month ? `${month}-01` : list[0].day;
  const to = month ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10) : list.at(-1).day;
  const xs = [];
  for (const d of daysBetween(from, to)) {
    const here = list.filter((g) => g.day === d);
    if (here.length) here.forEach((g) => xs.push({ key: g.id, label: g.label, day: d, group: g, empty: false }));
    else xs.push({ key: `empty:${d}`, label: `${d.slice(5, 7)}/${d.slice(8, 10)}`, day: d, group: null, empty: true });
  }
  return xs;
}

const flagsOf = (g) => ({ partial: g.partial, corrected: g.corrected, earlier: g.earlier });
export const flagText = (f) => [f.partial ? '일부 완료' : null, f.corrected ? '정정 반영' : null, f.earlier ? '이전 기록(다른 설정으로 계산한 기록 포함)' : null].filter(Boolean);
function seriesFrom(xs, ids, nameFn, pick, unit) {
  return ids.map((id) => {
    const points = []; let unset = false; let any = false;
    xs.forEach((x, i) => {
      if (!x.group) return;
      const r = pick(x.group, id);
      if (r === undefined) return;
      any = true;
      if (r.status === 'unset') unset = true;
      if (r.status === 'ok' && Number.isFinite(r.value)) points.push({ i, value: r.value, flags: flagsOf(x.group), tip: `${x.label} · ${nameFn(id)} ${unit === 'ms' ? `${Math.round(r.value)} ms` : `${Math.round(r.value)}점`}${flagText(flagsOf(x.group)).length ? ` · ${flagText(flagsOf(x.group)).join(' · ')}` : ''}` });
    });
    return { id, name: nameFn(id), points, hasRecords: any, unset: points.length === 0 && unset };
  });
}
/** @returns {{xs, activity: Series[], element: Series[], reaction: Series[]}} (series = {id, name, points:[{i,value,flags,tip}], hasRecords, unset}) */
export function trendSeries(egroups, opts = {}) {
  const xs = trendAxis(egroups, opts);
  const acts = [...new Set(egroups.flatMap((g) => Object.keys(g.scores)))].sort();
  const withScore = (g, a) => g.scores[a];
  return {
    xs,
    activity: seriesFrom(xs, acts, nameOf, withScore, ''),
    element: seriesFrom(xs, MAIN_ELEMENT_IDS, elementName, (g, e) => g.elements[e], ''),
    reaction: seriesFrom(xs, acts, (a) => `${nameOf(a)}${APPROX_TIME_ACTIVITIES.includes(a) ? ' (근사값)' : ''}`, (g, a) => (g.rt[a] === undefined ? undefined : (g.rt[a] === null ? { status: 'none', value: null } : { status: 'ok', value: g.rt[a] })), 'ms'),
  };
}
export const EMPTY_ELEMENT_NOTICE = '요소 점수가 아직 없습니다. 가중치 미설정 또는 자료 없음';
/** True when no element has a single point (then the screen shows one notice line instead of an empty grid). */
export const elementsEmpty = (series) => series.every((s) => s.points.length === 0);

/** Table rows of a chart (for the table toggle and the hidden accessible table). Consecutive "활동 없음" days become ONE row ("활동 없음 (12/04 ~ 12/31)"); the chart data is not touched. */
export function seriesTable(xs, series, unit = '') {
  const rows = [];
  for (let i = 0; i < xs.length; i += 1) {
    const x = xs[i];
    if (x.empty) {
      let j = i; while (j + 1 < xs.length && xs[j + 1].empty) j += 1;
      rows.push([i === j ? `활동 없음 (${x.label})` : `활동 없음 (${x.label} ~ ${xs[j].label})`, ...series.map(() => '-')]);
      i = j; continue;
    }
    rows.push([x.label, ...series.map((s) => { const p = s.points.find((q) => q.i === i); return p ? `${Math.round(p.value)}${unit}` : '-'; })]);
  }
  return { head: ['세션', ...series.map((s) => s.name)], rows };
}

// ---------------------------------------------------------------- 4. one activity session (the 활동별 결과 sidebar sections)
/** The evaluated sessions of one activity in a day session (usually one). */
export const sessionsOfActivity = (eg, activityId) => eg.evals.filter((s) => s.record.activityId === activityId);
const trialOf = (u) => u.attrs?.trialId ?? String(u.id).split(':')[0];
const spanMs = (record) => {
  const ts = [...(record.data?.raw ?? []).map((r) => r.timeStamp), ...(record.data?.presented ?? []).map((p) => p.onsetPerfMs)].filter(Number.isFinite);
  return ts.length > 1 ? Math.max(...ts) - Math.min(...ts) : null;
};
export function blockStats(s) {
  const key = (u) => u.attrs?.block ?? u.attrs?.blockIndex ?? null;
  const units = s.counted;
  const has = units.some((u) => key(u) !== null);
  const by = new Map();
  for (const u of units) { const k = has ? (key(u) ?? '?') : 1; if (!by.has(k)) by.set(k, []); by.get(k).push(u); }
  const rows = [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, us]) => ({ block: has ? k : 1, n: us.length, correct: us.filter(isCorrect).length, accuracy: us.length ? round(us.filter(isCorrect).length / us.length, 3) : null, meanRt: round(mean(us.map((u) => u.measures?.rt_ms).filter(Number.isFinite)), 0) }));
  return { hasBlocks: has, rows };
}
export function tagDistribution(s) {
  const dict = TAG_DICTIONARY[s.record.activityId];
  const counts = new Map();
  for (const u of s.counted) for (const t of u.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  const n = s.counted.length;
  return [...counts.entries()].map(([tag, count]) => ({ tag, label: tagLabel(tag), count, ratio: n ? round(count / n, 3) : null, kind: dict?.correct.includes(tag) ? 'correct' : (dict?.aux.includes(tag) ? 'aux' : 'error') })).sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : 1));
}
/** KPI tiles of one session (nothing is invented: a missing source = "자료 없음"). */
export function sessionKpis(s, g, smallN = SMALL_N) {
  const r = s.record; const units = s.counted; const all = s.units.filter((u) => !u.practice);
  const planned = g.plan.find((p) => p.activityId === r.activityId);
  const span = spanMs(r);
  const rts = units.map((u) => u.measures?.rt_ms).filter(Number.isFinite);
  const status = r.data?.status === 'in_progress' ? 'in_progress' : (isCompleted(r) ? 'completed' : 'interrupted');
  const facts = sessionFacts(s);
  return {
    status, statusLabel: STATUS_LABEL[status], completedTrials: units.length, totalTrials: all.length, invalid: facts.invalidUnits,
    durationMs: span, meanRt: round(mean(rts), 0), completionRate: all.length ? round(units.length / all.length, 3) : null,
    plannedStatus: planned?.status ?? null, small: units.length < smallN.threshold, smallN: units.length, threshold: smallN.threshold, provisional: smallN.provisional,
    aborted: status !== 'completed', facts,
  };
}
export const ELEMENT_BARS = (s) => MAIN_ELEMENT_IDS.map((e) => ({ id: e, name: elementName(e), ...s.elementRes[e] }));
export const exampleUsed = (settings, activityId) => { try { return hasExample(settings, activityId, 'any'); } catch { return false; } };

// ---------------------------------------------------------------- 5. the raw tables
const dash = (v) => (v === null || v === undefined || v === '' ? '-' : String(v));
/** 세션 기록 / 문항 목록 rows: 번호, 블록, 자극, 응답, 반응시간(ms), 결과, 값, 태그, 비고. */
export function trialTable(record) {
  let list = [];
  try { list = trialDetails(record); } catch { list = []; }
  return list.map((t, i) => {
    const u = t.units[0];
    const stim = t.sounds.filter((x) => !x.placeholder).map((x) => x.roleKo).join(', ') || (u ? dash(record.data?.units?.find((x) => x.id === u.id)?.attrs?.itemId) : '-');
    const said = t.answer?.text ? t.answer.text : t.presses.map((p) => p.name).join(' ');
    const rt = t.units.map((x) => record.data?.units?.find((q) => q.id === x.id)?.measures?.rt_ms).find(Number.isFinite);
    const tags = t.units.flatMap((x) => x.tags);
    const note = [t.practice ? '연습' : null, ...t.events.map((e) => ({ skipped: '건너뜀', interruption: '다시 시작', focusLoss: '창 이탈' }[e.type] ?? e.type))].filter(Boolean).join(', ');
    const block = t.units.map((x) => record.data?.units?.find((q) => q.id === x.id)?.attrs?.block ?? record.data?.units?.find((q) => q.id === x.id)?.attrs?.blockIndex).find((b) => b !== undefined && b !== null);
    return { n: i + 1, trialId: t.trialId, block: block === undefined ? '-' : block, stimulus: dash(stim), response: dash(said), rt: Number.isFinite(rt) ? Math.round(rt) : '-', result: tags.length ? tags.map(tagLabel).join(', ') : '-', value: Number.isFinite(rt) ? `${Math.round(rt)} ms` : '-', tags: tags.join(' ') || '-', note: dash(note), detail: t };
  });
}
/** 원자료 보기: the raw events, no analysis (no tags, no badges). */
export function rawTable(record) {
  const SKIP = new Set(['type', 'timeStamp']);
  return (record.data?.raw ?? []).map((r, i) => ({
    n: i + 1, at: Number.isFinite(r.timeStamp) ? Math.round(r.timeStamp) : '-', type: r.type ?? '-',
    detail: Object.entries(r).filter(([k, v]) => !SKIP.has(k) && v !== null && v !== undefined && typeof v !== 'object').map(([k, v]) => `${k}=${v}`).join(' ').slice(0, 140) || '-',
  }));
}

/** Weekly mean of one activity's score (same settings only): the 기간별 추이 section. Points keyed by the week's first day. */
export function weeklyActivityTrend(egroups, activityId) {
  const byWeek = new Map();
  const mine = egroups.filter((g) => g.scores[activityId]?.status === 'ok');
  const same = mine.filter((g) => !g.earlier);
  const t0 = same.length ? Date.parse(`${same[0].day}T00:00:00Z`) : null;
  for (const g of same) { const w = Math.floor((Date.parse(`${g.day}T00:00:00Z`) - t0) / (7 * 86400000)); if (!byWeek.has(w)) byWeek.set(w, []); byWeek.get(w).push(g.scores[activityId].value); }
  const weeks = [...byWeek.entries()].sort((a, b) => a[0] - b[0]).map(([w, v]) => ({ week: w + 1, value: round(mean(v), 1), n: v.length }));
  return { weeks, excludedEarlier: mine.length - same.length, change: weeks.length >= 2 ? round(weeks.at(-1).value - weeks[0].value, 1) : null, sessions: same.length };
}
