// Counselor redesign: PURE model functions (no DOM, no storage, no fetch, no clock: "today" is always passed in).
// Everything here is DERIVED from the stored records and consultation records when the screen opens; nothing is stored.
// Days are Korea-time calendar days (YYYY-MM-DD), like the rest of the counselor area.
import { MAIN_ELEMENT_IDS } from '../../designer/allocation.js';
import { groupDaySessions } from '../frame/model.js';

export const OFFSET_MIN = 540;
const DAY_MS = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (s) => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const kstDay = (iso) => new Date(Date.parse(iso) + OFFSET_MIN * 60000).toISOString().slice(0, 10);
export const kstTime = (iso) => new Date(Date.parse(iso) + OFFSET_MIN * 60000).toISOString().slice(11, 16);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** Every date from `from` to `to`, both included ([] when either is missing or from is after to; at most 3660 days). */
export function daysBetween(from, to) {
  if (!isDay(from) || !isDay(to) || from > to) return [];
  const out = [];
  for (let d = from; d <= to && out.length < 3660; d = addDays(d, 1)) out.push(d);
  return out;
}
export const md = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

// ---------------------------------------------------------------- 1. the list
export const DASH = '-';
const nonEmpty = (v) => (v === null || v === undefined || v === '' ? DASH : String(v));
export const nameOfSubject = (s) => s?.profile?.name || s?.code || DASH;
/** One list row: exactly the four fields of the redesign. */
export const listRow = (s) => ({ code: s.code, name: nonEmpty(s.profile?.name), birthDate: nonEmpty(s.profile?.birthDate), userNumber: s.code, lastConsult: nonEmpty(s.lastConsultDate) });
/**
 * The search box: a row stays when the typed text is in the name, in the birth date (typed with or without hyphens) or in the 사용자번호 (partial, any case).
 * A text of only digits / hyphens is also compared with the birth date's digits ("20150305", "2015-03", "0305").
 */
export function matchesQuery(s, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (q === '') return true;
  const name = String(s.profile?.name ?? '').toLowerCase();
  const birth = String(s.profile?.birthDate ?? '');
  const code = String(s.code ?? '').toLowerCase();
  if (name.includes(q) || code.includes(q) || code.replace(/-/g, '').includes(q.replace(/-/g, '')) || birth.includes(q)) return true;
  if (/^[\d-]+$/.test(q)) { const d = q.replace(/-/g, ''); return d !== '' && birth.replace(/-/g, '').includes(d); }
  return false;
}

// ---------------------------------------------------------------- 2. consultation dates and the summary period
/** `current` = the current version of each consult date ([{ consultDate, memo, ... }], as the server gives it). */
export const lastConsultOnOrBefore = (current, today) => current.map((c) => c.consultDate).filter((d) => d <= today).sort().at(-1) ?? null;
/** The reference date of the Brief Report: the latest consult date STRICTLY before today (a memo written today does not move the period until tomorrow). */
export const referenceDate = (current, today) => current.map((c) => c.consultDate).filter((d) => d < today).sort().at(-1) ?? null;
export const consultOf = (current, day) => current.find((c) => c.consultDate === day) ?? null;
/** The day after the reference date (or the first participation day) through yesterday. days = [] when nothing falls in it. */
export function summaryPeriod({ reference, today, firstDay }) {
  const to = addDays(today, -1);
  const from = reference ? addDays(reference, 1) : (firstDay ?? null);
  const days = from ? daysBetween(from, to) : [];
  return { from, to, days };
}

// ---------------------------------------------------------------- 3. days of the participant (regular records only, a resumed day = ONE day)
export const DAY_STATUS = Object.freeze({ done: '완료', resumed: '중단 후 완료', aborted: '중단', none: '미참여' });
const chainLength = (g) => g.flow?.data?.chainIds?.length ?? 1;
/** done = finished in one go; resumed = interrupted and then finished; aborted = interrupted and never finished. */
export const groupStatus = (g) => (g.status === 'completed' ? (chainLength(g) > 1 ? 'resumed' : 'done') : 'aborted');
/**
 * @returns {Map<string, { status: 'done'|'resumed'|'aborted', groups: Array }>} per day that has any record. Several day records of one day: any finished one makes the day
 * finished, and an unfinished one on the same day makes it 「중단 후 완료」.
 */
export function dayMap(groups) {
  const byDay = new Map();
  for (const g of groups) byDay.set(g.day, [...(byDay.get(g.day) ?? []), g]);
  const out = new Map();
  for (const [day, list] of byDay) {
    const states = list.map(groupStatus);
    const finished = states.some((s) => s !== 'aborted');
    out.set(day, { status: !finished ? 'aborted' : (states.some((s) => s !== 'done') ? 'resumed' : 'done'), groups: list });
  }
  return out;
}
export const firstDayOf = (groups) => groups.map((g) => g.day).sort()[0] ?? null;
/** One entry per day of the period: { day, status } with 'none' (미참여) for a day without a record. */
export const participationDays = (days, map) => days.map((day) => ({ day, status: map.get(day)?.status ?? 'none' }));
/** M of 「M/N」: the days with any record (완료, 중단 후 완료 and 중단 all count). */
export const participationM = (list) => list.filter((d) => d.status !== 'none').length;
export const chunk = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

// ---------------------------------------------------------------- 4. scores per day (from the evaluated groups of frame/model.js evaluateGroups)
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const NONE = Object.freeze({ status: 'none', value: null });
function combine(list) {
  const ok = list.filter((r) => r?.status === 'ok' && Number.isFinite(r.value)).map((r) => r.value);
  if (ok.length) return { status: 'ok', value: mean(ok) };
  return list.some((r) => r?.status === 'unset') ? { status: 'unset', value: null } : NONE;
}
/** { activity: Map(day -> result), element: Map(day -> result) }; several records of one day are averaged. A day without a record has no entry. */
export function dayScores(egroups) {
  const act = new Map(); const el = new Map();
  const put = (store, key, day, r) => { if (!store.has(key)) store.set(key, new Map()); const m = store.get(key); m.set(day, [...(m.get(day) ?? []), r]); };
  for (const g of egroups) {
    for (const [a, r] of Object.entries(g.scores ?? {})) put(act, a, g.day, r);
    for (const e of MAIN_ELEMENT_IDS) if (g.elements?.[e]) put(el, e, g.day, g.elements[e]);
  }
  const fold = (store) => new Map([...store].map(([k, m]) => [k, new Map([...m].map(([day, list]) => [day, combine(list)]))]));
  return { activity: fold(act), element: fold(el) };
}
/** Reaction time (the 정보처리속도 block): { activity: Map(day -> result) } of each activity's median rt (ms); shown apart from the 0-100 scores. */
export function dayReaction(egroups) {
  const store = new Map();
  for (const g of egroups) for (const [a, v] of Object.entries(g.rt ?? {})) {
    if (!Number.isFinite(v)) continue;
    if (!store.has(a)) store.set(a, new Map());
    const m = store.get(a); m.set(g.day, [...(m.get(g.day) ?? []), v]);
  }
  return new Map([...store].map(([a, m]) => [a, new Map([...m].map(([d, list]) => [d, { status: 'ok', value: mean(list) }]))]));
}
/** The rows of the score table: [{ id, cells: [result|null per day] }]; `ids` fixes the rows (the five elements are always there). */
export const scoreRows = (store, ids, days) => ids.map((id) => ({ id, cells: days.map((d) => store.get(id)?.get(d) ?? null) }));
/** The points of one series (for the line chart): days with a numeric score only. */
export const pointsOf = (store, id, days) => days.map((d) => ({ day: d, r: store.get(id)?.get(d) })).filter((x) => x.r?.status === 'ok').map((x) => ({ day: x.day, value: x.r.value }));

/**
 * 지난 상담 대비 요소 점수 변화, per main element.
 *   before = the score of the latest day ON OR BEFORE the reference date on which that element has a number
 *   after  = the score of the latest day IN the period on which it has a number
 *   change = after - before, compared as the rounded whole scores that are shown; ▲ more, ▼ less, 「0」 equal, 「-」 when either side has no number
 * With no reference date there is no "before" (so 「-」).
 */
export function elementChanges(store, { reference, from, to }) {
  return MAIN_ELEMENT_IDS.map((id) => {
    const m = store.get(id) ?? new Map();
    const days = [...m.keys()].sort();
    const numeric = (d) => m.get(d)?.status === 'ok';
    const bDay = reference ? days.filter((d) => d <= reference && numeric(d)).at(-1) ?? null : null;
    const aDay = from ? days.filter((d) => d >= from && d <= to && numeric(d)).at(-1) ?? null : null;
    const before = bDay ? { day: bDay, value: m.get(bDay).value } : null;
    const after = aDay ? { day: aDay, value: m.get(aDay).value } : null;
    const anyUnset = [...m.values()].some((r) => r.status === 'unset');
    let delta = null; let mark = DASH;
    if (before && after) { delta = Math.round(after.value) - Math.round(before.value); mark = delta > 0 ? '▲' : (delta < 0 ? '▼' : '0'); }
    return { id, before, after, delta, mark, unset: anyUnset && !before && !after };
  });
}

// ---------------------------------------------------------------- 5. 활동별 완료·중단 횟수 and the daily answers
/** Per activity in the days of the period: 완료 / 중단 후 완료 / 중단 (from the plan rows of the day records). */
export function activityCounts(groups, days) {
  const set = new Set(days);
  const out = new Map();
  const slot = (a) => { if (!out.has(a)) out.set(a, { activityId: a, name: a, done: 0, resumed: 0, aborted: 0 }); return out.get(a); };
  for (const g of groups) {
    if (!set.has(g.day)) continue;
    for (const p of g.plan ?? []) {
      const rawRow = g.flow?.data?.plan?.find((x) => x.activityId === p.activityId);
      const s = slot(p.activityId); s.name = p.name ?? s.name;
      if (p.status === 'completed') { if ((rawRow?.previousSessionIds ?? []).length > 0) s.resumed += 1; else s.done += 1; }
      else if (p.status === 'aborted') s.aborted += 1;
    }
  }
  return [...out.values()];
}
/**
 * The participant's answers over the period. The app stores (a) a 참여도 rating 1-5 after each activity and (b) a free-text 하루 평가 once per day. It has NO daily
 * discomfort question, so `discomfort` is null (nothing is stored to count).
 */
export function dailyAnswers(groups, days) {
  const set = new Set(days);
  const ratings = []; const texts = [];
  for (const g of groups) {
    if (!set.has(g.day)) continue;
    for (const p of g.plan ?? []) if (Number.isInteger(p.participation)) ratings.push(p.participation);
    const t = g.flow?.data?.dailyEvaluation?.text;
    if (typeof t === 'string' && t.trim() !== '') texts.push({ day: g.day, text: t.trim() });
  }
  texts.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return { ratingCount: ratings.length, ratingMean: ratings.length ? Math.round((mean(ratings)) * 10) / 10 : null, texts, discomfort: null };
}

// ---------------------------------------------------------------- 6. 상세 기록: one option per DAY
const partsOf = (records, g) => records.filter((r) => r.kind === 'flow' && (r.mode ?? 'regular') === 'regular' && (r.data?.rootId ?? r.id) === g.id);
const interruptedByCrash = (r) => r.data?.interruptedReason === 'tab_closed_or_crashed';
/**
 * Active time of a day in ms: the sum of the segments' own start-to-end times (a day that was interrupted and continued has several segments), so the pause between
 * them is NOT counted. A segment cut off by a closed tab ends at its last heartbeat (not when the app noticed, which can be hours later).
 * null when no segment has both ends.
 */
export function activeMs(records, g) {
  let total = 0; let any = false;
  for (const r of partsOf(records, g)) {
    const start = Date.parse(r.data?.startedAt ?? r.recordedAt);
    const end = Date.parse((interruptedByCrash(r) ? (r.data?.heartbeatAt ?? r.data?.endedAt) : (r.data?.endedAt ?? r.data?.heartbeatAt)) ?? '');
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) { total += end - start; any = true; }
  }
  return any ? total : null;
}
export const minutesText = (ms) => (ms === null ? DASH : `${Math.max(0, Math.round(ms / 60000))}분`);
/** 「2026-12-09 06:51 · 18분 · 중단」 */
export const dayOptionText = (records, g) => `${g.day} ${g.startedAt ? kstTime(g.startedAt) : DASH} · ${minutesText(activeMs(records, g))} · ${DAY_STATUS[groupStatus(g)]}`;
export const dayOptions = (records) => groupDaySessions(records).reverse().map((g) => ({ id: g.id, day: g.day, text: dayOptionText(records, g), status: groupStatus(g) }));
