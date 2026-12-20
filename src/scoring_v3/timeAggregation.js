// Stage (5): time aggregation.
//
// Per-activity indicator / element values are intermediate. The final values are a weighted aggregation of those
// per-activity values over a period. There is no connection map here: the same indicator is combined with the same
// indicator, the same element with the same element. Weights only, using the same normalization rule as combine.js
// (weights normalized to sum 1 -> a weighted mean).
//
// [UNDECIDED] activity / session weights: the default is equal weights (1 each), reachable through `weightFn`.
// [UNDECIDED] missing days: items that are not "ok" are simply left out and the weights are renormalized.
// [UNDECIDED] counts are averaged like every other value.
import { combine } from './combine.js';
import { DEFAULT_SETTINGS, ELEMENT_IDS, STATUS } from './constants.js';

const MS_PER_DAY = 86400000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Start of the local day (offset from UTC in minutes) that contains the instant `ms`. */
function dayStart(ms, offsetMinutes) {
  const shifted = ms + offsetMinutes * 60000;
  return Math.floor(shifted / MS_PER_DAY) * MS_PER_DAY - offsetMinutes * 60000;
}

export const PERIOD_PRESETS = Object.freeze({
  day: Object.freeze({ kind: 'days', days: 1 }),
  twoDays: Object.freeze({ kind: 'days', days: 2 }),
  week: Object.freeze({ kind: 'week' }),
});

/**
 * Turn a period choice into an inclusive time range.
 *   { kind: 'days', days: N }   the last N calendar days, ending with the day that contains `anchor`
 *   { kind: 'week' }            the last 7 days (same as days: 7)
 *   { kind: 'custom', from, to} from/to are ISO instants, or 'YYYY-MM-DD' (a date-only `from` starts that day, a date-only `to` ends it)
 * Days are cut at `utcOffsetMinutes` (default 540 = Korea time, UTC+9; pass 0 for UTC).
 * @returns {{from: string, to: string, spec: object}} ISO UTC strings, both inclusive
 */
export function resolvePeriod(spec, anchor, { utcOffsetMinutes = DEFAULT_SETTINGS.utcOffsetMinutes } = {}) {
  if (spec === null || typeof spec !== 'object') throw new TypeError('period spec must be an object');
  let fromMs;
  let toMs;
  if (spec.kind === 'days' || spec.kind === 'week') {
    const days = spec.kind === 'week' ? 7 : spec.days;
    if (!Number.isInteger(days) || days < 1) throw new TypeError('period days must be an integer >= 1');
    const anchorMs = Date.parse(anchor);
    if (Number.isNaN(anchorMs)) throw new TypeError('anchor must be an ISO date-time');
    const endDay = dayStart(anchorMs, utcOffsetMinutes);
    fromMs = endDay - (days - 1) * MS_PER_DAY;
    toMs = endDay + MS_PER_DAY - 1;
  } else if (spec.kind === 'custom') {
    const edge = (text, isEnd) => {
      if (typeof text !== 'string') throw new TypeError('custom period needs from and to');
      const ms = DATE_ONLY.test(text) ? Date.parse(`${text}T00:00:00Z`) - utcOffsetMinutes * 60000 : Date.parse(text);
      if (Number.isNaN(ms)) throw new TypeError(`bad date "${text}"`);
      return DATE_ONLY.test(text) && isEnd ? ms + MS_PER_DAY - 1 : ms;
    };
    fromMs = edge(spec.from, false);
    toMs = edge(spec.to, true);
    if (fromMs > toMs) throw new TypeError('custom period: from must not be after to');
  } else {
    throw new TypeError(`unknown period kind "${spec.kind}"`);
  }
  return { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), spec };
}

/** Weighted mean of per-activity values with weights normalized to sum 1 (via combine: weighted numerator over a constant 1). */
function weightedMean(entries) {
  const valid = entries.filter((e) => e.status === STATUS.OK && Number.isFinite(e.value));
  if (valid.length === 0) {
    const allUnset = entries.length > 0 && entries.every((e) => e.status === STATUS.UNSET);
    return { status: allUnset ? STATUS.UNSET : STATUS.INSUFFICIENT, value: null, n: 0 };
  }
  const { status, value } = combine({
    numerator: valid.map((e) => ({ value: e.value, weight: e.weight })),
    denominator: [{ value: 1, weight: 1 }],
  });
  return { status, value, n: valid.length };
}

/**
 * @param {Array<{activityId, sessionId, recordedAt, result}>} sessionResults  `result` is the output of scoreActivity
 * @param {{period: {from, to}, weightFn?: Function}} options
 *   weightFn({ kind: 'indicators'|'elements'|'activityScore', id, activityId, sessionId, recordedAt }) -> number >= 0   (default 1)
 * @returns {{period, sessions, indicators, elements, activityScores}}
 */
export function aggregateOverTime(sessionResults, { period, weightFn = () => 1 }) {
  const from = Date.parse(period.from);
  const to = Date.parse(period.to);
  const inside = sessionResults.filter((s) => {
    const at = Date.parse(s.recordedAt);
    return at >= from && at <= to;
  });

  const entriesFor = (kind, id, getter) => inside.flatMap((s) => {
    const r = getter(s.result);
    if (!r) return [];
    const weight = weightFn({ kind, id, activityId: s.activityId, sessionId: s.sessionId, recordedAt: s.recordedAt });
    return [{ status: r.status, value: r.value, weight }];
  });

  const indicatorIds = [...new Set(inside.flatMap((s) => Object.keys(s.result.indicators ?? {})))];
  const activityIds = [...new Set(inside.map((s) => s.activityId))];
  return {
    period: { from: period.from, to: period.to },
    sessions: inside.length,
    indicators: Object.fromEntries(indicatorIds.map((id) => [id, weightedMean(entriesFor('indicators', id, (r) => r.indicators?.[id]))])),
    elements: Object.fromEntries(ELEMENT_IDS.map((id) => [id, weightedMean(entriesFor('elements', id, (r) => r.elements?.[id]))])),
    activityScores: Object.fromEntries(activityIds.map((aid) => [aid, weightedMean(
      inside.filter((s) => s.activityId === aid).flatMap((s) => {
        const r = s.result.activityScore;
        const weight = weightFn({ kind: 'activityScore', id: aid, activityId: aid, sessionId: s.sessionId, recordedAt: s.recordedAt });
        return r ? [{ status: r.status, value: r.value, weight }] : [];
      }),
    )])),
  };
}
