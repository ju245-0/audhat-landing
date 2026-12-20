// The record of one day-session ("flow record") and the home / my-records summaries. Raw only: no scores.
// A flow record is stored through the storage interface (record.kind = 'flow', activityId = 'daily_flow') and is saved again (same id)
// whenever it changes, so a closed tab leaves a record that still says 'in_progress'; recoverAbandoned() turns those into 'interrupted'
// the next time the participant comes back (legacy flow_repo.recover_abandoned).
//
// data = { status: 'in_progress' | 'completed' | 'aborted' | 'interrupted' | 'failed',
//          startedAt, endedAt, mode, day: 'YYYY-MM-DD',
//          plan: [{ order, activityId, name, plannedBlocks, plannedItemsPerBlock, status: 'pending' | 'completed' | 'aborted' | 'not_run', sessionId, participation }],
//          preference: { todays: [...], chosen } | null,        regular mode only
//          allocation?: { snapshot of the personalization allocation (src/designer/allocation.js) }   only when the allocation chose today's activities (older records do not have it)
//          dailyEvaluation: { text, answeredAt } | null,         the participant's own free text, raw
//          resultsViewedAt: string | null,
//          interruptedReason?: 'tab_closed_or_crashed' | 'user_abort',  abortedBy?: 'user'      why a day that is not completed stopped
//          continues?: <id of the day record this one continues>, rootId?: <id of the first day record of the day>, resumes?: [...]   only on a day that was continued (see src/flow/resume.js) }
import { foldDays } from './resume.js';

export const FLOW_KIND = 'flow';
export const FLOW_ACTIVITY_ID = 'daily_flow';

/** Local calendar day as YYYY-MM-DD (the participant's own day, not UTC). */
export const dayOf = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function newFlowRecord({ id, userId, mode, now = new Date(), plan, preference = null }) {
  const { allocation = null, ...pref } = preference ?? {};
  return {
    id, userId, activityId: FLOW_ACTIVITY_ID, sessionId: id, kind: FLOW_KIND, recordedAt: now.toISOString(), mode,
    data: {
      status: 'in_progress', startedAt: now.toISOString(), heartbeatAt: now.toISOString(), endedAt: null, mode, day: dayOf(now),
      plan: plan.map((p, i) => ({ order: i + 1, status: 'pending', sessionId: null, participation: null, ...p })),
      preference: preference === null ? null : pref, ...(allocation ? { allocation } : {}), dailyEvaluation: null, resultsViewedAt: null,
    },
  };
}

/** Why a day or session was cut off when nobody closed it properly: the page was closed or crashed (the app cannot tell which). */
export const INTERRUPTED_REASON = 'tab_closed_or_crashed';
/** A day or activity the participant stopped on purpose with the 중단 button. */
export const USER_ABORT_REASON = 'user_abort';
/** Reasons after which the 오늘의 활동 screen offers 이어서 하기. */
export const RESUMABLE_REASONS = [INTERRUPTED_REASON, USER_ABORT_REASON];

/**
 * Mark day-sessions of this user that are still 'in_progress' (and are not the one running now) as 'interrupted' with a reason, and do the same
 * for session checkpoints (data.status 'in_progress', saved while an activity ran). A recovered session keeps every trial that was saved
 * (partial: true); its plan row becomes 'aborted' and points at it. `isLive(dayRecord)` (src/flow/dayLiveness.js) protects a day that is still running in another tab.
 * Returns how many day records and session records were recovered.
 */
export async function recoverAbandoned(storage, userId, mode, { exceptId = null, now = new Date(), isLive = null } = {}) {
  const at = now.toISOString();
  const rows = await storage.getRecords({ userId, mode, kind: FLOW_KIND });
  const rootOf = (r) => r.data?.rootId ?? r.id; // a continued day has several day records; the sessions of the day point at the FIRST one
  const isExcept = (r) => exceptId !== null && (r.id === exceptId || rootOf(r) === exceptId);
  const cut = new Map(); // root id -> [{ order, sessionId }]
  let n = 0;
  for (const s of await storage.getRecords({ userId, mode, kind: 'session' })) {
    if (s.data?.status !== 'in_progress') continue;
    const dayId = s.data.flow?.dailySessionId ?? null;
    if (exceptId !== null && dayId === exceptId) continue;
    if (isLive && dayId && rows.some((r) => rootOf(r) === dayId && r.data.status === 'in_progress' && isLive(r))) continue; // its day is alive in another tab
    await storage.saveRecord({ ...s, partial: true, data: { ...s.data, status: 'interrupted', endedAt: at, interruptedReason: INTERRUPTED_REASON, recovered: true } });
    if (dayId) cut.set(dayId, [...(cut.get(dayId) ?? []), { order: s.data.flow.order, sessionId: s.sessionId }]);
    n += 1;
  }
  for (const r of rows) {
    if (isExcept(r) || r.data.status !== 'in_progress') continue;
    if (isLive?.(r)) continue; // alive in another tab (fresh heartbeat or the lock is held): never touched
    const links = cut.get(rootOf(r)) ?? [];
    const plan = r.data.plan.map((p) => { const l = links.find((x) => x.order === p.order); if (l) return { ...p, status: 'aborted', sessionId: l.sessionId }; return p.status === 'pending' ? { ...p, status: 'not_run' } : p; });
    await storage.saveRecord({ ...r, data: { ...r.data, status: 'interrupted', endedAt: at, interruptedReason: INTERRUPTED_REASON, plan } });
    n += 1;
  }
  return n;
}

/**
 * Which of the three states the 오늘의 활동 screen is in (PURE; `day` = the participant's local day, YYYY-MM-DD):
 *   { state: 'done' }                       a day record of that day is 'completed' (same rule as the 결과 tab gate)
 *   { state: 'resume', record, next }       the NEWEST day record of that day stopped without being completed: a closed / crashed tab or the 중단 button
 *                                           (interruptedReason), at least one activity of it was completed or cut off, and `next` = the first plan row still to do.
 *                                           `next` is null when every activity was done and only the day's closing (evaluation) is left.
 *                                           `record` is the real newest day record (the continued day record is a NEW one that points at it).
 *   { state: 'normal' }                     anything else (nothing started, a day left before any activity began, nothing resumable)
 * An interrupted activity is never counted as completed; a failed activity counts as tried (it is not run again).
 */
export function todayState(flowRecords, day) {
  const mine = flowRecords.filter((r) => r.kind === FLOW_KIND && r.data?.day === day);
  if (mine.some((r) => r.data.status === 'completed')) return { state: 'done' };
  const last = [...mine].sort((a, b) => (a.data.startedAt < b.data.startedAt ? 1 : -1))[0];
  if (!['interrupted', 'aborted'].includes(last?.data.status) || !RESUMABLE_REASONS.includes(last.data.interruptedReason)) return { state: 'normal' };
  const plan = last.data.plan ?? [];
  const next = plan.find((p) => p.status !== 'completed' && p.status !== 'failed') ?? null;
  const progressed = plan.some((p) => p.status === 'completed' || p.status === 'aborted');
  return next === null || progressed ? { state: 'resume', record: last, next } : { state: 'normal' };
}

const addDays = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return dayOf(d); };

/**
 * What the home screen shows, from the flow records of one participant (regular mode).
 * A day "participated" when at least one activity of a flow record of that day was completed. ASSUMPTION: the streak counts back from
 * today (or from yesterday when today has nothing yet); `week` = this calendar week, Monday to Sunday (the home screen names the days); the legacy rule lives in core/daily and was not copied.
 */
export function homeSummary(flowRecords, today = dayOf()) {
  const completedByDay = new Map();
  for (const r of foldDays(flowRecords)) { // a continued day is ONE day
    const n = r.data.plan.filter((p) => p.status === 'completed').length;
    if (n > 0) completedByDay.set(r.data.day, (completedByDay.get(r.data.day) ?? 0) + n);
  }
  const participated = (day) => completedByDay.has(day);
  let streak = 0;
  for (let day = participated(today) ? today : addDays(today, -1); participated(day); day = addDays(day, -1)) streak += 1;
  const sinceMonday = (new Date(`${today}T12:00:00`).getDay() + 6) % 7; // Monday = 0 ... Sunday = 6
  const week = Array.from({ length: 7 }, (_, i) => { const day = addDays(today, i - sinceMonday); return { day, participated: participated(day) }; }); // this calendar week, Monday to Sunday
  return { todayCompleted: completedByDay.get(today) ?? 0, streak, week };
}

/** The "내 기록" list: one row per day-session, newest first (no scores). */
export function recordsList(flowRecords) {
  return foldDays(flowRecords)
    .map((r) => ({ day: r.data.day, status: r.data.status, completed: r.data.plan.filter((p) => p.status === 'completed').length, id: r.id, startedAt: r.data.startedAt }))
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
}
