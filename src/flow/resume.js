// "Resume from the interrupted block": the PURE rules (no storage, no screens).
//
//   S1 = the session record of an activity that was cut off (data.resumeState, see src/activities/framework/runner.js)
//   S2 = the session record of the continued activity: a NEW record that starts with a COPY of what S1 recorded up to the end of the last completed
//        block and then records the interrupted block (and the rest) again. data.resume = { of: S1.sessionId, fromBlock, ... } marks S1 as superseded.
//   F1 / F2 = the day records: F2 is a NEW day record with data.continues = F1.id and data.rootId = the first day record of the day.
//
// Nothing is ever deleted or changed: a superseded S1 stays where it is and is only left out when records are read (dropSuperseded / foldRecords).
// Scores are computed from one record at a time, so S2 (self-contained) is scored like any other record.

export const RESUME_VERSION = 1;

const isCount = (x) => Number.isInteger(x) && x >= 0;
const lengthsOf = (data) => ({ units: data?.units?.length ?? 0, raw: data?.raw?.length ?? 0, presented: data?.presented?.length ?? 0 });
const allTrialIds = (state) => [...(state?.practiceTrialIds ?? []), ...Object.values(state?.blockTrialIds ?? {}).flat()];

/**
 * Can this interrupted session be continued, and from where?
 * @param {object} record  S1
 * @param {{stimulusSetVersion?: string}} [now]  the stimulus set version available now; when given it must equal the one S1 ran with
 * @returns {{ ok: true, fromScratch: boolean, fromBlock, restore, restorePoints, skipPractice, seed, volume, settings, noiseStart, supersededTrialIds, supersededCounts, of }
 *          | { ok: false, fallback: string, supersededTrialIds, supersededCounts, of }}
 *   ok + fromScratch: nothing but the guide / practice had happened: run the activity from its beginning (same seed, volume, settings) and replace S1 entirely.
 *   ok, not fromScratch: restore = the copy of units / raw / presented / completedTrials up to the end of the last completed block (or up to the start of
 *   block 1); fromBlock = the first block to run (1-based). fallback: the record cannot be continued; the activity starts over as a new record and S1 is replaced entirely.
 */
export function planRestore(record, { stimulusSetVersion } = {}) {
  const data = record?.data ?? {};
  const state = data.resumeState;
  const whole = { supersededTrialIds: allTrialIds(state), supersededCounts: lengthsOf(data), of: record?.sessionId ?? null };
  const no = (fallback) => ({ ok: false, fallback, ...whole });
  if (!record || record.kind !== 'session') return no('not_a_session');
  if (!state || state.version !== RESUME_VERSION) return no('no_resume_state');
  const volume = data.volume;
  if (!volume || !isCount(volume.blocks) || !isCount(volume.itemsPerBlock) || volume.blocks < 1) return no('no_volume');
  if (typeof data.sessionSeed !== 'number') return no('no_seed');
  if (!data.settings || typeof data.settings !== 'object') return no('no_settings');
  if (stimulusSetVersion !== undefined && record.stimulusSetVersion !== stimulusSetVersion) return no('stimulus_set_changed');
  const { blockCount, blocksCompleted, currentBlock, restorePoints } = state;
  if (blockCount !== volume.blocks || !isCount(blocksCompleted) || blocksCompleted > blockCount || !isCount(currentBlock) || currentBlock > blockCount || !Array.isArray(restorePoints)) return no('inconsistent_state');
  const len = lengthsOf(data);
  let last = { units: 0, raw: 0, presented: 0, completedTrials: 0 };
  for (const p of restorePoints) { // the counts only grow, and never reach past what the record holds
    if (!p || !['units', 'raw', 'presented', 'completedTrials'].every((k) => isCount(p[k])) || ['units', 'raw', 'presented', 'completedTrials'].some((k) => p[k] < last[k])
      || p.units > len.units || p.raw > len.raw || p.presented > len.presented) return no('inconsistent_state');
    last = p;
  }
  const noiseStart = (data.raw ?? []).filter((r) => r.type === 'noise').length; // a NEW noise at every playback (also after the block that is run again)
  const common = { seed: data.sessionSeed, volume: { blocks: volume.blocks, itemsPerBlock: volume.itemsPerBlock }, settings: data.settings, noiseStart, of: record.sessionId };
  const point = restorePoints[blocksCompleted];
  if (!point) { // nothing but the guide / practice happened (or practice had not finished): start the activity over
    return { ok: true, fromScratch: true, fromBlock: 1, restore: null, restorePoints: [], skipPractice: false, ...common, supersededTrialIds: allTrialIds(state), supersededCounts: len };
  }
  const fromBlock = blocksCompleted + 1;
  const restore = {
    units: (data.units ?? []).slice(0, point.units), raw: (data.raw ?? []).slice(0, point.raw), presented: (data.presented ?? []).slice(0, point.presented), completedTrials: point.completedTrials,
  };
  const superseded = Object.entries(state.blockTrialIds ?? {}).filter(([block]) => Number(block) > blocksCompleted).flatMap(([, ids]) => ids);
  return {
    ok: true, fromScratch: false, fromBlock, restore, restorePoints: fromBlock === 1 ? [] : restorePoints.slice(0, fromBlock), skipPractice: true, ...common,
    supersededTrialIds: superseded, supersededCounts: { units: len.units - point.units, raw: len.raw - point.raw, presented: len.presented - point.presented },
  };
}

/**
 * The sessionIds that must not be counted or merged: every session that another session continues (`data.resume.of`), and, when two sessions continue the
 * SAME one (two tabs / devices), all but the first that resumed (and whatever continued the losers). Records are never deleted.
 */
export function supersededSessionIds(records) {
  const links = records.filter((r) => r?.kind === 'session' && r.data?.resume?.of);
  const out = new Set(links.map((r) => r.data.resume.of));
  const byOf = new Map();
  for (const r of links) byOf.set(r.data.resume.of, [...(byOf.get(r.data.resume.of) ?? []), r]);
  const stamp = (r) => r.data.resume.resumedAt ?? r.recordedAt ?? '';
  const lost = new Set();
  for (const list of byOf.values()) {
    const [first, ...rest] = [...list].sort((a, b) => (stamp(a) < stamp(b) ? -1 : stamp(a) > stamp(b) ? 1 : 0));
    void first;
    for (const r of rest) lost.add(r.sessionId);
  }
  for (let changed = true; changed;) { // whatever continued a loser is out too
    changed = false;
    for (const r of links) if (lost.has(r.data.resume.of) && !lost.has(r.sessionId)) { lost.add(r.sessionId); changed = true; }
  }
  for (const id of lost) out.add(id);
  return out;
}

/** The records without the superseded sessions (day records and everything else pass through). */
export function dropSuperseded(records) {
  const out = supersededSessionIds(records);
  return out.size === 0 ? records : records.filter((r) => !(r?.kind === 'session' && out.has(r.sessionId)));
}

/**
 * One day record per day: a chain F1 -> F2 -> F3 (data.continues / data.rootId) becomes ONE record with the id of the first, the start of the first and
 * everything else (status, plan, evaluation, ...) of the last. Records without a chain pass through unchanged. Other kinds pass through.
 */
export function foldDays(records) {
  const rootOf = (r) => r.data?.rootId ?? r.id;
  const groups = new Map();
  for (const r of records) if (r?.kind === 'flow') groups.set(rootOf(r), [...(groups.get(rootOf(r)) ?? []), r]);
  const done = new Set();
  const out = [];
  for (const r of records) {
    if (r?.kind !== 'flow') { out.push(r); continue; }
    const root = rootOf(r);
    if (done.has(root)) continue;
    done.add(root);
    const chain = groups.get(root);
    if (chain.length === 1 && (!r.data?.continues || r.data.chainIds)) { out.push(r); continue; } // (already folded: folding again changes nothing)
    const byStart = [...chain].sort((a, b) => (a.data.startedAt < b.data.startedAt ? -1 : a.data.startedAt > b.data.startedAt ? 1 : 0));
    const first = byStart[0]; const latest = byStart[byStart.length - 1];
    out.push({ ...latest, id: root, sessionId: root, data: { ...latest.data, rootId: root, startedAt: first.data.startedAt, chainIds: byStart.map((x) => x.id) } });
  }
  return out;
}

/** What every reader of records starts with: day chains folded, superseded sessions left out. */
export const foldRecords = (records) => dropSuperseded(foldDays(records));
