// Collects what a session produces and builds ONE record for src/storage.
// Rules: raw data only (units are scoring_v3 judgment units; raw holds the raw events). No derived scores.
//
// data = {
//   status: 'completed' | 'aborted',
//   units:     scoring_v3 units (tags + measures),
//   raw:       raw events (presses, skipped items, interruptions, ...),
//   presented: [{ trialId, role, clipId, sha256, scheduledMs, onsetPerfMs }],
//   env:       { outputLatency, baseLatency, sampleRate, userAgent, timerResolutionMs, ... },
//   settings:  the settings the session ran with (windows etc.)
//   checkNotes?: string   (check mode only: one free-text note for the whole session)
//   evaluation?: { participation: 1-5 }   (daily flow: the participant's own raw answer after the activity; never a score)
//   flow?: { dailySessionId, order }      (daily flow: which day-session the record belongs to; dailySessionId = the FIRST day record of the day)
//   volume?: { blocks, itemsPerBlock }, clockOrigin?, resumeState?   (regular mode: what "resume from the interrupted block" needs, see runner.js)
//   resume?: { of, fromBlock, ... }       (a session that continues an interrupted one; src/flow/resume.js)
// }

/** Smallest visible step of performance.now(), measured over a few reads (null when it cannot be measured). */
export function measureTimerResolution(now = () => globalThis.performance.now(), reads = 2000) {
  let best = Infinity;
  let last = now();
  for (let i = 0; i < reads; i += 1) {
    const t = now();
    if (t > last) { best = Math.min(best, t - last); last = t; }
  }
  return Number.isFinite(best) ? best : null;
}

export function collectEnv({ audio, userAgent = globalThis.navigator?.userAgent ?? null, now } = {}) {
  return { ...(audio ? audio.env() : {}), userAgent, timerResolutionMs: measureTimerResolution(now) };
}

let counter = 0;
export function newSessionId(date = new Date()) {
  counter += 1;
  return `S${date.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function createRecorder() {
  const state = { units: [], raw: [], presented: [], completedTrials: 0, extra: {} };
  return {
    addUnit(unit) { state.units.push(unit); },
    addRaw(item) { state.raw.push(item); },
    addPresented(item) { state.presented.push(item); },
    completeTrial() { state.completedTrials += 1; },
    set(key, value) { state.extra[key] = value; },
    get completedTrials() { return state.completedTrials; },
    snapshot() { return JSON.parse(JSON.stringify(state)); },
    /** How many units / raw events / presented clips / completed trials exist now (the arrays only ever grow: used to cut a session into blocks). */
    counts() { return { units: state.units.length, raw: state.raw.length, presented: state.presented.length, completedTrials: state.completedTrials }; },
    /** Resume: start with what an earlier session had recorded up to a block boundary (copies; see src/flow/resume.js). Call before anything else is recorded. */
    restore(prefix) {
      state.units = JSON.parse(JSON.stringify(prefix.units ?? [])); state.raw = JSON.parse(JSON.stringify(prefix.raw ?? []));
      state.presented = JSON.parse(JSON.stringify(prefix.presented ?? [])); state.completedTrials = prefix.completedTrials ?? 0;
    },
  };
}

/**
 * Build the record envelope. The framework ALWAYS sets mode, partial and completedTrials (storage never fills them in).
 * userId: regular = participant code; test "TEST"; demo "DEMO"; check "CHECK" (decided by the mode layer and passed in).
 */
export function buildSessionRecord({
  activityId, userId, mode, sessionId, stimulusSetVersion, recorder, env, settings, aborted = false, failure, checkNotes, evaluation, extraData, now = () => new Date(), inProgress = false, id,
}) {
  const s = recorder.snapshot();
  const data = {
    status: inProgress ? 'in_progress' : (failure ? 'failed' : (aborted ? 'aborted' : 'completed')),
    units: s.units, raw: s.raw, presented: s.presented, env, settings, eventLog: 'v1', ...s.extra, // eventLog: this record carries pageAway / unload / inputMethod events
  };
  if (failure) { data.errorOccurred = true; data.error = failure.stack ?? failure.message; } // the stack text (it starts with the message)
  if (checkNotes !== undefined) data.checkNotes = checkNotes;
  if (evaluation !== undefined) data.evaluation = evaluation;
  if (extraData) Object.assign(data, extraData);
  const record = {
    userId, activityId, sessionId, kind: 'session', recordedAt: now().toISOString(), mode,
    partial: inProgress || aborted || Boolean(failure), completedTrials: s.completedTrials, data,
  };
  if (id !== undefined) record.id = id;
  if (stimulusSetVersion !== undefined) record.stimulusSetVersion = stimulusSetVersion;
  return record;
}
