// What the allocation needs, made from stored session records (raw data) and the designer settings. PURE: records come in as an argument
// (the caller reads them through src/storage), nothing is stored, scores are derived on the fly like everywhere else.
//   -> { elementScores: { element: { value, type, status } }, activityScores: { activity: 0..100 }, usesExample }
// An element score is made by the same code as every other element score (evaluateWithSettings per session + aggregateOverTime). Only results whose inputs are all RATES (accuracy type) are
// marked type 'rate' (they may enter the ranking); a result built from time (ms) or count values is typed 'time_ms' / 'other' and never ranks.
import { STATUS } from '../scoring_v3/constants.js';
import { evaluateWithSettings } from './evaluate.js';
import { hasExample } from './example.js';
import { retagRecord } from './retag.js';
import { MAIN_ELEMENT_IDS } from './allocation.js';
import { aggregateOverTime } from '../scoring_v3/index.js';
import { dropSuperseded } from '../flow/resume.js';

const KST_OFFSET_MINUTES = 540;
export const dayOfRecord = (recordedAt, offsetMinutes = KST_OFFSET_MINUTES) => {
  const ms = Date.parse(recordedAt);
  return Number.isNaN(ms) ? null : new Date(ms + offsetMinutes * 60000).toISOString().slice(0, 10);
};

/** 'rate' when every value the element row reads is a rate, 'time_ms' when any is a time, else 'other'. */
export function elementType(designer, activityId, elementId, values) {
  const row = designer?.elementMaps?.[activityId]?.[elementId];
  const refs = [...Object.entries(row?.num ?? {}), ...Object.entries(row?.den ?? {})].filter(([, w]) => typeof w === 'number' && w > 0).map(([k]) => values?.[k]?.type);
  if (refs.length === 0) return 'other';
  if (refs.includes('time_ms')) return 'time_ms';
  return refs.every((t) => t === 'rate') ? 'rate' : 'other';
}

const completed = (r) => r.kind === 'session' && !r.partial && !(r.data?.status && r.data.status !== 'completed');

/**
 * Element scores for the ranking, made with the SAME logic as the element scores shown elsewhere: each session is scored with the designer's ②->요소 maps
 * (evaluateWithSettings) and the sessions are combined by aggregateOverTime (scoring_v3). Only RATE (accuracy) results are kept: a session whose element
 * result is built from time (ms) or count values is left out, so such a score never ranks. Records on/after `beforeDate` are not used.
 */
export function elementScoresFromRecords(designer, sessionRecords, { beforeDate = null, offsetMinutes = KST_OFFSET_MINUTES } = {}) {
  const sessionResults = []; let usesExample = false;
  for (const r of sessionRecords ?? []) {
    if (!completed(r)) continue;
    const day = dayOfRecord(r.recordedAt, offsetMinutes);
    if (day === null || (beforeDate && day >= beforeDate)) continue;
    let ev;
    try { ev = evaluateWithSettings(designer, r.activityId, retagRecord(r, designer).units); } catch { continue; }
    const elements = {};
    for (const e of MAIN_ELEMENT_IDS) {
      const res = ev.elements[e];
      const rate = res?.status === STATUS.OK && elementType(designer, r.activityId, e, ev.values) === 'rate';
      elements[e] = rate ? res : { status: STATUS.UNSET, value: null };
      if (rate && hasExample(designer, r.activityId, 'element')) usesExample = true;
    }
    sessionResults.push({ activityId: r.activityId, sessionId: r.sessionId ?? r.id, recordedAt: r.recordedAt, result: { indicators: {}, elements, activityScore: ev.activityScore } });
  }
  const agg = aggregateOverTime(sessionResults, { period: { from: '1970-01-01T00:00:00.000Z', to: '9999-12-31T00:00:00.000Z' } });
  const elementScores = Object.fromEntries(MAIN_ELEMENT_IDS.map((e) => {
    const r = agg.elements[e];
    return [e, r?.status === STATUS.OK && Number.isFinite(r.value) ? { value: r.value, type: 'rate', status: 'ok' } : { value: null, type: 'rate', status: 'unset' }];
  }));
  return { elementScores, usesExample };
}

/** Add `days` to a YYYY-MM-DD day. */
const shiftDay = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/**
 * Inputs of allocateDay from stored session records.
 *   beforeDate         records before this day make the ELEMENT scores (recompute policy: once / weekly / daily)
 *   date               today; ACTIVITY scores come only from the last `windowDays` days before it (day date-windowDays included, one day earlier excluded)
 * No record in the window -> that activity has no score (the λ factor is then ignored).
 */
export function allocationInputs({ designer, sessionRecords: allSessionRecords, beforeDate, date = null, windowDays = 7, offsetMinutes = KST_OFFSET_MINUTES }) {
  const sessionRecords = dropSuperseded(allSessionRecords); // a continued activity counts once (the cut-off record is left out)
  const { elementScores, usesExample: exElem } = elementScoresFromRecords(designer, sessionRecords, { beforeDate, offsetMinutes });
  const fromDate = date ? shiftDay(date, -windowDays) : null;
  const byActivity = new Map();
  for (const r of sessionRecords ?? []) {
    if (!completed(r)) continue;
    const day = dayOfRecord(r.recordedAt, offsetMinutes);
    if (day === null || (date && day >= date) || (fromDate && day < fromDate)) continue;
    (byActivity.get(r.activityId) ?? byActivity.set(r.activityId, []).get(r.activityId)).push(r);
  }
  const activityScores = {}; let usesExample = exElem;
  for (const [act, recs] of byActivity) {
    let ev;
    try { ev = evaluateWithSettings(designer, act, recs.flatMap((r) => retagRecord(r, designer).units)); } catch { continue; }
    if (ev.activityScore?.status === STATUS.OK && Number.isFinite(ev.activityScore.value)) { activityScores[act] = ev.activityScore.value; if (hasExample(designer, act, 'score')) usesExample = true; }
  }
  return { elementScores, activityScores, usesExample };
}
