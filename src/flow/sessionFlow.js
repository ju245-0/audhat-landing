// The daily session flow (framework-independent logic; the screens are plugged in through `ui`).
// Legacy: legacy_python/ui/daily_flow/daily_flow_controller.py + ui/flow/activity_host.py.
//
//   for each activity:  start screen (name, blocks, about N minutes, input device)  ->  the activity
//                        (guide, practice, blocks; after EVERY block a block-end screen with a reward message,
//                         after the LAST block the activity end message)  ->  participation rating (1-5)
//   after the last activity: daily evaluation (free text) -> "all done" screen with 결과 확인하기 -> result cards -> home / start
//
// One record per activity session (written by the activity framework; the flow adds data.flow and data.evaluation) plus ONE flow record
// for the whole day-session (flowRecords.js). Everything is raw: the participation number and the text are the participant's own answers.
// An activity error: the partial record is saved with data.status 'failed' (+ errorOccurred, error), a short message is shown, the NEXT activity runs.
// Aborting: the activity's 중단 button (or `signal`) ends the whole day-session; what was recorded is saved, the rest is 'not_run'.
// NOT implemented on purpose: the legacy anti-streak rule for the preference screen and the extra problems for the preferred activity
// (the hook itemsForActivity() in src/modes/personalization.js stays as it was).
import behaviorsConfig from '../config/flowBehaviors.json';
import behaviorsOverrides from '../config/flowBehaviorsOverrides.json';
import { SessionAbortError, raceAbort } from '../activities/framework/clock.js';
import errorDisplay from '../config/errorDisplay.json';
import { FLOW_KIND, USER_ABORT_REASON, dayOf, newFlowRecord } from './flowRecords.js';
import { foldRecords } from './resume.js';
import { activityEndMessage, createRewardPicker, readingTimeMs } from './rewards.js';
import { getActiveDesigner } from '../designer/active.js';
import { getVisibleResults } from '../results/visibleResults.js';

export function flowBehaviorsFor(mode) {
  const b = behaviorsConfig.modes[mode];
  if (!b) throw new TypeError(`unknown mode "${mode}"`);
  return Object.freeze({ ...b, ...(behaviorsOverrides.modes?.[mode] ?? {}) }); // part 4: check mode gets the rating, evaluation and result card
}

let counter = 0;
const defaultId = (now) => `F${now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${(counter += 1).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** "약 N분" as in the legacy start screen: rounded UP, at least 1. */
export const estimateMinutes = (seconds) => (seconds ? Math.max(1, Math.ceil(seconds / 60)) : 1);

/**
 * The day record that CONTINUES an interrupted one (a NEW record with its own id; the interrupted one is never changed or deleted, so what was
 * already uploaded stays valid). data.continues = the record it continues, data.rootId = the first day record of the day (the sessions of the whole day
 * point at it, see runSession). Completed / failed rows are copied as they were; every other row becomes 'pending' again and its earlier session id is kept in
 * `previousSessionIds` (that partial session record stays as it is; the continued activity marks it as superseded, see src/flow/resume.js).
 * `resumes` lists when the day was continued.
 */
function continued(prev, newId, at, entries) {
  const data = structuredClone(prev.data);
  delete data.interruptedReason; delete data.abortedBy; delete data.recovered;
  data.status = 'in_progress'; data.startedAt = at.toISOString(); data.endedAt = null; data.heartbeatAt = at.toISOString();
  data.continues = prev.id; data.rootId = prev.data.rootId ?? prev.id;
  data.resumes = [...(prev.data.resumes ?? []), { at: at.toISOString(), of: prev.id, fromOrder: prev.data.plan.find((p) => p.status !== 'completed' && p.status !== 'failed')?.order ?? null }];
  data.plan = data.plan.map((p, i) => {
    if (p.status === 'completed' || p.status === 'failed') return p;
    const volume = entries[i]?.volume;
    return { ...p, status: 'pending', sessionId: null, participation: null, ...(p.sessionId ? { previousSessionIds: [...(p.previousSessionIds ?? []), p.sessionId] } : {}),
      ...(volume ? { plannedBlocks: volume.blocks, plannedItemsPerBlock: volume.itemsPerBlock } : {}) };
  });
  return { ...prev, id: newId, sessionId: newId, recordedAt: at.toISOString(), data };
}

/**
 * @param {object} o
 * @param {string} o.mode  @param {string} o.userId
 * @param {Array<{activityId, preferred?, volume?}>} o.entries     the activities in the order to run
 * @param {object|null} [o.preference]  { todays, chosen } (regular mode)
 * @param {object} o.storage            the storage interface (saveRecord / getRecords ...)
 * @param {(id) => string} o.nameOf
 * @param {(entry) => Promise<{volume:{blocks,itemsPerBlock}, estimatedSeconds:number}>} o.prepare   resolves the volume of one activity
 * @param {(entry, prepared, hooks) => Promise<{record, aborted, recordId, sessionId, failed?}>} o.runEntry   runs ONE activity (the framework)
 *        hooks = { blockEnd(info, signal) | undefined, evaluate({aborted}) | undefined, extraData, signal }
 * @param {object} o.ui   the screens (all return promises that settle when the participant clicks):
 *        showActivityStart(info, signal), showBlockEnd(info, signal), askParticipation(info, signal), askDailyEvaluation(signal),
 *        showResultsReady(signal), showResults(cards, signal, visible)
 * @returns {Promise<{status, flowId, plan, aborted, failed}>}
 */
export async function runSession({
  mode, userId, entries, preference = null, storage, nameOf, prepare, runEntry, ui, signal, useProvisional, getSettings = getActiveDesigner,
  behaviors = flowBehaviorsFor(mode), now = () => new Date(), newId = defaultId, rng = Math.random,
  resume = null, // the newest interrupted day record of today (regular mode): a NEW day record continues it (data.continues / data.rootId); completed / failed rows are kept, the interrupted activity continues from its interrupted block (hooks.resumeOf), the rest runs
  heartbeatMs = 0, timers = { set: (fn, ms) => globalThis.setInterval(fn, ms), clear: (id) => globalThis.clearInterval(id) }, // heartbeatMs 0 = no heartbeat (src/config/dayLiveness.json)
}) {
  if (!entries.length) throw new RangeError('a session needs at least one activity');
  const picker = createRewardPicker({ rng });
  const started = now();
  const flowId = newId(started);
  const rootId = resume ? (resume.data.rootId ?? resume.id) : flowId; // the sessions of a continued day point at the FIRST day record
  const kept = (i) => Boolean(resume) && ['completed', 'failed'].includes(resume.data.plan[i]?.status); // already done in the interrupted run
  const prepared = [];
  for (const [i, entry] of entries.entries()) {
    if (kept(i)) { prepared.push({ volume: { blocks: 0, itemsPerBlock: 0 }, estimatedSeconds: 0 }); continue; }
    // step 9: an activity whose material cannot be prepared (for example a manifest that does not load) must not end the whole day: it is
    // marked failed below, skipped like any other failing activity, and the flow goes on with the next one.
    try { prepared.push(await prepare(entry)); } catch (error) {
      if (error instanceof SessionAbortError) throw error;
      prepared.push({ prepareError: error, volume: { blocks: 0, itemsPerBlock: 0 }, estimatedSeconds: 0 });
    }
  }
  const plan = entries.map((e, i) => ({
    activityId: e.activityId, name: nameOf(e.activityId), plannedBlocks: prepared[i].volume.blocks, plannedItemsPerBlock: prepared[i].volume.itemsPerBlock,
  }));
  const flow = resume ? continued(resume, flowId, started, entries) : newFlowRecord({ id: flowId, userId, mode, now: started, plan, preference });
  const save = async () => { await storage.saveRecord({ ...flow, recordedAt: flow.recordedAt }); };
  const wait = (p) => raceAbort(p, signal);
  // the message and how long it takes to read (the 계속하기 button turns on after that; with a clip it would be the clip length)
  // `sound` names the clip of this message (the screen looks it up; no clip = text only, the button then waits the reading time)
  const blockMessage = (info, name, activityId) => {
    const message = info.last ? activityEndMessage(name) : picker.pick(info.completed);
    const sound = info.last ? { kind: 'end', activityId } : { kind: 'reward', phrase: picker.lastPhrase, blockNumber: info.completed };
    return { message, sound, enableAfterMs: readingTimeMs(message) };
  };
  await save();
  // a running day says it is alive: another tab must not mark it interrupted while this stamp is fresh
  const beat = heartbeatMs > 0 ? timers.set(() => { if (flow.data.status === 'in_progress') { flow.data.heartbeatAt = now().toISOString(); save().catch(() => {}); } }, heartbeatMs) : null;

  let status = 'completed';
  try {
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const row = flow.data.plan[i];
      const name = row.name;
      if (kept(i)) continue;
      if (prepared[i].prepareError) { // see above: nothing was recorded for this activity
        row.sessionId = null;
        row.status = 'failed';
        row.error = String(prepared[i].prepareError?.message ?? 'failed');
        await save();
        const stack = errorDisplay.showStack[mode] && typeof prepared[i].prepareError?.stack === 'string' ? prepared[i].prepareError.stack : null;
        await wait(ui.showActivityError?.({ name, message: row.error, stack }, signal));
        continue;
      }
      if (behaviors.activityStartScreen) {
        await wait(ui.showActivityStart({
          index: i, total: entries.length, activityId: entry.activityId, name, blocks: row.plannedBlocks,
          estimatedSeconds: prepared[i].estimatedSeconds, minutes: estimateMinutes(prepared[i].estimatedSeconds),
        }, signal));
      }
      const hooks = {
        signal,
        extraData: { flow: { dailySessionId: rootId, order: i + 1 } },
        resumeOf: resume && resume.data.plan[i]?.status === 'aborted' ? (resume.data.plan[i].sessionId ?? null) : null, // the cut-off session of this activity (it continues from its interrupted block)
        blockEnd: behaviors.blockEndScreen
          ? (info, sig) => ui.showBlockEnd({ ...info, activityName: name, activityId: entry.activityId, ...blockMessage(info, name, entry.activityId) }, sig)
          : undefined,
        evaluate: behaviors.participationRating
          ? async ({ aborted }) => {
            if (aborted) return undefined;
            const participation = await ui.askParticipation({ name }, signal);
            return participation === null || participation === undefined ? undefined : { evaluation: { participation } }; // skipped (test modes): no answer is stored
          }
          : undefined,
      };
      let result;
      try {
        result = await runEntry(entry, prepared[i], hooks);
      } catch (error) {
        if (error instanceof SessionAbortError) throw error;
        result = { failed: true, error }; // nothing could be recorded
      }
      row.sessionId = result.sessionId ?? null;
      if (result.failed) {
        // user decision (part 4): skip the activity, mark it failed, go on with the NEXT one (no substitute activity; that is decided later)
        row.status = 'failed';
        row.error = String(result.error?.message ?? 'failed');
        await save();
        const stack = errorDisplay.showStack[mode] && typeof result.error?.stack === 'string' ? result.error.stack : null; // test / demo / check only
        await wait(ui.showActivityError?.({ name, message: row.error, stack }, signal));
        continue;
      }
      row.status = result.aborted ? 'aborted' : 'completed';
      row.participation = result.record?.data?.evaluation?.participation ?? null;
      await save();
      if (result.aborted) { status = 'aborted'; break; }
    }
  } catch (error) {
    if (!(error instanceof SessionAbortError)) throw error;
    status = 'interrupted'; // the flow's own signal fired between screens
  }

  for (const row of flow.data.plan) if (row.status === 'pending') row.status = 'not_run';
  const markUserAbort = () => { flow.data.interruptedReason = USER_ABORT_REASON; flow.data.abortedBy = 'user'; }; // the 오늘의 활동 screen then offers 이어서 하기
  if (status === 'aborted' || status === 'interrupted') markUserAbort();
  const allDone = status === 'completed'; // activities that failed do not end the session: 'completed' means every activity was tried
  try {
    if (allDone && behaviors.dailyEvaluation) {
      const text = await wait(ui.askDailyEvaluation(signal));
      flow.data.dailyEvaluation = { text, answeredAt: now().toISOString() };
    }
    flow.data.status = status;
    flow.data.endedAt = now().toISOString();
    await save();
    if (allDone && behaviors.resultsScreen) {
      // ONE gate for what the participant may see (src/results/visibleResults.js): nothing before the day is completed, then only what the designer setting allows
      const sessions = foldRecords(await storage.getRecords({ userId, mode, kind: 'session' })); // superseded (continued) sessions are left out
      const visible = getVisibleResults({ dayRecord: { ...flow, id: rootId }, records: sessions, settings: getSettings(), mode, useProvisional });
      if (visible.complete && visible.hasAny) {
        await wait(ui.showResultsReady(signal));
        flow.data.resultsViewedAt = now().toISOString();
        await save();
        await wait(ui.showResults(visible.sections.activityScores?.cards ?? [], signal, visible));
      }
    }
  } catch (error) {
    if (!(error instanceof SessionAbortError)) throw error;
    if (flow.data.status !== 'completed') { // an exit on the results screens (the day is already completed) must not turn it back into an interrupted one
      flow.data.status = 'interrupted';
      flow.data.endedAt = now().toISOString();
      markUserAbort();
      await save();
      status = 'interrupted';
    }
  } finally {
    if (beat !== null) timers.clear(beat);
  }
  return { status, flowId, plan: flow.data.plan, aborted: status === 'aborted' || status === 'interrupted', failed: flow.data.plan.some((p) => p.status === 'failed'), day: dayOf(started) };
}

export { FLOW_KIND };
