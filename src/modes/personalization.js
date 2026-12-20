// Personalization interface. The real system (what to do today, per participant) comes later; this is the seam.
//
//   getTodaysActivities(userId) -> Promise<string[]>     activity ids to show on the "오늘의 활동" screen
//   onPreferenceSelected(userId, activityId) -> Promise  the participant chose the activity they liked most today
//
// The stub returns a configurable list and remembers nothing.
import { builtinDaySchedule, dailyActivityCount, extraTrialsOnPreference, personalizationStubActivities } from './modes.js';
import { budget } from '../activities/budgetConfig.js';
import { ALLOCATION_VERSION, allocateDay, dayIndexOf, linksComplete, personalizationOf, resolveAllocationSettings, scoresCutoff } from '../designer/allocation.js';
import { allocationInputs, dayOfRecord } from '../designer/allocationInputs.js';
import { hasPersonalizationExample } from '../designer/example.js';
import { getActiveDesigner } from '../designer/active.js';
import { getActivePlan } from '../designer/activePlan.js';
import { poolWithPlan } from '../designer/individual.js';
import { foldDays } from '../flow/resume.js';

export function createPersonalizationStub({ todaysActivities = personalizationStubActivities(), count = dailyActivityCount(), onSelected } = {}) {
  todaysActivities = todaysActivities.slice(0, count); // ASSUMPTION: the first N of the configured list, in that order (src/config/dailyActivities.json)
  const chosen = [];
  return {
    async getTodaysActivities() { return [...todaysActivities]; },
    // shownList = the list the participant was shown (the app passes it; then there is exactly ONE list for display and validation)
    async onPreferenceSelected(userId, activityId, shownList = null) {
      if (!(shownList ?? todaysActivities).includes(activityId)) throw new RangeError(`"${activityId}" is not one of today's activities`);
      chosen.push({ userId, activityId });
      await onSelected?.(userId, activityId);
    },
    chosen, // for tests
  };
}

/**
 * Number of items an activity gets, with the (config) extra for the preferred activity. extraTrialsOnPreference is 0 by default,
 * so nothing changes today. No other logic is attached.
 */
export function itemsForActivity(baseItems, activityId, preferredActivityId, extra = extraTrialsOnPreference()) {
  return activityId === preferredActivityId ? baseItems + extra : baseItems;
}

/** Defaults the allocation takes from the existing config (never decided weights): activities per day, minutes per activity. */
export const allocationDefaults = () => ({ activitiesPerDay: dailyActivityCount(), minutes: () => budget.targetSeconds / 60 });

const localDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
/** One entry per finished day: { date, activities: [completed activity ids] } (a day with nothing completed does not count). */
const historyOf = (flows) => foldDays(flows).filter((r) => r.data?.plan).map((r) => ({ date: r.data.day, activities: r.data.plan.filter((x) => x.status === 'completed').map((x) => x.activityId) })).filter((h) => h.activities.length);
const hasAny = (v) => (Array.isArray(v) ? v.some(hasAny) : (v !== null && typeof v === 'object' ? Object.values(v).some(hasAny) : (v !== null && v !== undefined && v !== '' && v !== false)));

/**
 * The real personalization: today's activities from allocateDay when the designer settings have personalization values AND complete links,
 * otherwise exactly the stub (nothing changes while the designer has not filled anything in). `storage` is the storage object (records are read only
 * through getRecords). The snapshot of the last choice is kept for the flow record (data.allocation) and returned by lastAllocation().
 */
export function createAllocatingPersonalization({ stub = createPersonalizationStub(), storage, getDesigner = getActiveDesigner, now = () => new Date(), getPlan = getActivePlan, pool = personalizationStubActivities(), defaults = allocationDefaults(), builtinSchedule = builtinDaySchedule() } = {}) {
  let last = null;
  let shown = null; // the list the participant was actually shown (the allocated one, or the stub's)
  const list = (ids) => { shown = [...ids]; return [...ids]; };
  /**
   * The candidate pool of one day. With no individual selection (nothing active) it is the pool as it is: today's behavior. With one, the selection narrows the pool
   * (and its difficulty rule picks one activity per same-element group); a schedule day of mode "all" (the first day) ignores it. The engine only receives the pool.
   */
  function poolFor(p, designer, history, date) {
    const plan = getPlan();
    if (!plan?.document) return { pool, planUsed: null };
    const eff = resolveAllocationSettings(p, defaults);
    const dayIndex = dayIndexOf(history, date);
    const row = eff.daySchedule.find((r) => dayIndex >= r.fromDay && dayIndex <= r.toDay) ?? null;
    if (row?.mode === 'all') return { pool, planUsed: null };
    return { pool: poolWithPlan(pool, plan.document, designer, { dayIndex, startupDays: eff.startupDays }), planUsed: { version: plan.version ?? null } };
  }
  /**
   * No usable designer settings (none at all, no personalization values, or an incomplete connection table): the BUILT-IN day schedule
   * (src/config/defaultDaySchedule.json: day 1 = every activity). It needs no connection table (mode 'all' never reads it). A day the schedule does not
   * cover, or no schedule / no storage: exactly the old stub. No weight or connection number is involved.
   */
  async function builtinOrStub(userId) {
    if (!storage || !Array.isArray(builtinSchedule) || builtinSchedule.length === 0) return stub.getTodaysActivities(userId);
    const settings = { daySchedule: builtinSchedule };
    const date = localDay(now());
    const history = historyOf(await storage.getRecords({ userId, mode: 'regular', kind: 'flow' }));
    const dayIndex = dayIndexOf(history, date);
    if (!resolveAllocationSettings(settings, defaults).daySchedule.some((r) => dayIndex >= r.fromDay && dayIndex <= r.toDay)) return stub.getTodaysActivities(userId);
    const picked = poolFor(settings, getDesigner(), history, date);
    const result = allocateDay(settings, null, {}, {}, history, date, { defaults, settingsVersion: null, pool: picked.pool });
    last = { ...result.snapshot, usesExample: false, ...(picked.planUsed ? { planUsed: picked.planUsed } : {}) };
    return result.activities;
  }
  return {
    ...stub,
    lastAllocation: () => last,
    async onPreferenceSelected(userId, activityId, shownList = null) {
      // the choice is checked against the list that was SHOWN (passed in by the app, else the last one returned), never the stub's own list:
      // the allocation can pick activities the stub would not
      const list = shownList ?? shown;
      if (list === null) return stub.onPreferenceSelected(userId, activityId);
      if (!list.includes(activityId)) throw new RangeError(`"${activityId}" is not one of today's activities`);
      stub.chosen.push({ userId, activityId });
    },
    async getTodaysActivities(userId) {
      last = null;
      const designer = getDesigner();
      const p = personalizationOf(designer);
      if (!designer || !hasAny(p) || !linksComplete(designer.activityElementLinks, pool)) return list(await builtinOrStub(userId));
      const date = localDay(now());
      const [flows, sessions] = await Promise.all([storage.getRecords({ userId, mode: 'regular', kind: 'flow' }), storage.getRecords({ userId, mode: 'regular', kind: 'session' })]);
      const history = historyOf(flows);
      const eff = resolveAllocationSettings(p, defaults);
      const firstData = sessions.map((r) => dayOfRecord(r.recordedAt)).filter(Boolean).sort()[0] ?? null;
      const beforeDate = scoresCutoff(eff.recomputePolicy, history, date, eff.startupDays, firstData);
      const inputs = allocationInputs({ designer, sessionRecords: sessions, beforeDate, date, windowDays: eff.activityScoreWindowDays });
      const picked = poolFor(p, designer, history, date);
      const result = allocateDay(p, designer.activityElementLinks, inputs.elementScores, inputs.activityScores, history, date, { defaults, settingsVersion: designer.settingsVersion ?? null, pool: picked.pool });
      last = { ...result.snapshot, usesExample: inputs.usesExample || hasPersonalizationExample(designer), ...(picked.planUsed ? { planUsed: picked.planUsed } : {}) };
      return list(result.activities);
    },
  };
}

export { ALLOCATION_VERSION };
