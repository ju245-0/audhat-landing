// What a participant may see of one day (and over the days). PURE: no storage, no clock, no DOM. Scores are never stored: they are computed here from the
// raw records with the same functions the counselor report uses (retagRecord / evaluateWithSettings / aggregateOverTime).
// Rules: nothing at all until the day record is 'completed' (all activities of the day done); a section that is switched off is absent from the result
// (no placeholder); processing speed (ms) is its own block and never enters the ratio scores or the element list.
import { MAIN_ELEMENT_IDS } from '../designer/allocation.js';
import { APPROX_TIME_ACTIVITIES, elementName } from '../designer/dictionary.js';
import { hasExample } from '../designer/example.js';
import { describeTimes, elementResults, evaluateSession } from '../report/buildReport.js';
import { scoredCards } from '../flow/resultCards.js';
import { STATUS, aggregateOverTime } from '../scoring_v3/index.js';
import { RESULT_TEXTS, trendTabVisible, visibilityFor } from './visibility.js';
import { foldRecords } from '../flow/resume.js';

const isDayDone = (dayRecord) => dayRecord?.kind === 'flow' && dayRecord.data?.status === 'completed';
const sessionsOfDay = (dayRecord, records) => records.filter((r) => r.kind === 'session' && r.data?.flow?.dailySessionId === dayRecord.id);

/** Completed day records of the regular mode, newest first: [{ id, day }]. */
export function completedDays(records) {
  return foldRecords(records).filter((r) => r.kind === 'flow' && (r.mode ?? 'regular') === 'regular' && isDayDone(r))
    .map((r) => ({ id: r.id, day: r.data.day, startedAt: r.data.startedAt ?? r.recordedAt })).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
}
/** True when `day` (YYYY-MM-DD) has no completed day record yet: the participant is told to finish today's activities (no numbers). */
export const todayUnfinished = (records, day) => !completedDays(records).some((d) => d.day === day);

const val = (r) => (r && r.status === STATUS.OK && Number.isFinite(r.value) ? { status: 'ok', value: r.value } : { status: r?.status === STATUS.UNSET ? 'unset' : 'none', value: null });

function computeDay(dayRecord, daySessions, settings, vis, useProvisional) {
  const out = {};
  const plan = dayRecord.data.plan ?? [];
  const bySession = new Map(daySessions.map((r) => [r.sessionId, r]));
  if (vis.activityScores) out.activityScores = { cards: scoredCards(plan, bySession, { designer: settings, useProvisional }) };
  const needEval = vis.elementScores || vis.processingSpeedMs;
  const evals = needEval ? daySessions.filter((r) => !r.partial && r.data?.status !== 'aborted').map((r) => { const s = evaluateSession(r, settings); s.elementRes = elementResults(settings, s); return s; }) : [];
  if (vis.elementScores) {
    const results = evals.filter((s) => s.ev).map((s) => ({ activityId: s.record.activityId, sessionId: s.record.sessionId ?? s.record.id, recordedAt: s.record.recordedAt, result: { indicators: {}, elements: s.elementRes, activityScore: s.ev.activityScore } }));
    const agg = aggregateOverTime(results, { period: { from: '0000-01-01T00:00:00.000Z', to: '9999-12-31T00:00:00.000Z' } });
    out.elementScores = { items: MAIN_ELEMENT_IDS.map((e) => ({ element: e, name: elementName(e), ...val(agg.elements[e]) })) };
  }
  if (vis.processingSpeedMs) {
    const per = new Map();
    for (const s of evals) { if (!per.has(s.record.activityId)) per.set(s.record.activityId, { name: s.record.activityId, rts: [] }); for (const u of s.counted) if (Number.isFinite(u.measures?.rt_ms)) per.get(s.record.activityId).rts.push(u.measures.rt_ms); }
    const names = Object.fromEntries(plan.map((p) => [p.activityId, p.name]));
    const activities = [...per.entries()].map(([id, p]) => ({ activityId: id, name: names[id] ?? id, approx: APPROX_TIME_ACTIVITIES.includes(id), ...describeTimes(p.rts) })).filter((a) => a.n > 0);
    const exact = describeTimes(activities.filter((a) => !a.approx).flatMap((a) => per.get(a.activityId).rts));
    out.processingSpeed = { overall: exact.n ? { mean: exact.mean, sd: exact.sd, n: exact.n } : null, activities: activities.map(({ activityId, name, approx, n, mean, sd }) => ({ activityId, name, approx, n, mean, sd })) };
  }
  return { sections: out, activityIds: [...new Set(daySessions.map((r) => r.activityId))] };
}

/**
 * @param {{dayRecord: object, records: Array, settings: object|null, mode?: string}} o  `records` holds the day's session records (others are ignored)
 * @returns {{complete: boolean, message?: string, day?, sections?, footnote?}}   complete=false -> nothing else is present
 */
export function getVisibleResults({ dayRecord, records: allRecords = [], settings = null, mode = 'regular', useProvisional }) {
  const records = foldRecords(allRecords); // a continued day is one day; sessions that were continued are left out
  if (!isDayDone(dayRecord)) return { complete: false, message: RESULT_TEXTS.incompleteToday };
  const vis = visibilityFor(mode, settings);
  const daySessions = sessionsOfDay(dayRecord, records);
  const { sections, activityIds } = computeDay(dayRecord, daySessions, settings, vis, useProvisional);
  const example = activityIds.some((a) => (vis.activityScores && hasExample(settings, a, 'score')) || (vis.elementScores && hasExample(settings, a, 'element')));
  return { complete: true, dayId: dayRecord.id, day: dayRecord.data.day ?? null, sections, hasAny: Object.keys(sections).length > 0,
    footnote: { settingsVersion: settings?.settingsVersion ?? null, example, exampleNote: example ? RESULT_TEXTS.exampleNote : null } };
}

/**
 * Day-by-day series over the completed days; null unless `trend` is on. Only the kinds that are themselves visible get a series;
 * processing speed is a separate series. null when there is no completed day or no visible kind.
 */
export function getVisibleTrend({ records: allRecords = [], settings = null, mode = 'regular' }) {
  const records = foldRecords(allRecords);
  const vis = visibilityFor(mode, settings);
  if (!trendTabVisible(mode, settings)) return null;
  const days = completedDays(records).reverse(); // oldest first
  const dayRecordOf = new Map(records.filter((r) => r.kind === 'flow').map((r) => [r.id, r]));
  const act = new Map(); const el = new Map(); const speed = [];
  const days2 = [];
  for (const d of days) {
    const rec = dayRecordOf.get(d.id);
    const { sections } = computeDay(rec, sessionsOfDay(rec, records), settings, { ...vis, activityScores: vis.activityScores, elementScores: vis.elementScores, processingSpeedMs: vis.processingSpeedMs });
    days2.push(d.day);
    const partial = (rec.data.plan ?? []).some((p) => p.status !== 'completed'); // a completed day in which some activity was not finished: hollow dots
    for (const c of sections.activityScores?.cards ?? []) if (c.status === 'ok') { if (!act.has(c.activityId)) act.set(c.activityId, { id: c.activityId, name: c.name, points: [] }); act.get(c.activityId).points.push({ day: d.day, value: c.value, ...(partial ? { partial: true } : {}) }); }
    for (const i of sections.elementScores?.items ?? []) if (i.status === 'ok') { if (!el.has(i.element)) el.set(i.element, { id: i.element, name: i.name, points: [] }); el.get(i.element).points.push({ day: d.day, value: i.value, ...(partial ? { partial: true } : {}) }); }
    if (sections.processingSpeed?.overall) speed.push({ day: d.day, value: sections.processingSpeed.overall.mean, ...(partial ? { partial: true } : {}) });
  }
  const out = {};
  if (vis.activityScores && act.size) out.activityScores = [...act.values()];
  if (vis.elementScores && el.size) out.elementScores = [...el.values()];
  if (vis.processingSpeedMs && speed.length) out.processingSpeed = [{ id: 'speed', name: '평균 반응 시간(ms)', points: speed }];
  return Object.keys(out).length ? { days: days2, series: out, footnote: { settingsVersion: settings?.settingsVersion ?? null } } : null;
}
