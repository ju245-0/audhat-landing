// Counselor data module: the ONLY place the counselor screens read records from (through the storage interface; nothing is ever written).
// When the server and the roles exist, only this file changes (it will ask the server for the participants the counselor may see).
//
// Pure functions (tested with synthetic records) + createCounselorData(storage) which does the reading.
// Rules: modes are never mixed by default (regular only, selectRecordsForAggregation); scores are never stored and are not invented:
// with the real weights (all 0) the activity score is "가중치 미설정"; counts and plain ratios need no weights and are shown.
import { exportRecords, exportToJson } from '../storage/index.js';
import { selectRecordsForAggregation } from '../records/select.js';
import { DEFAULT_SETTINGS, countTag, isExcluded, parseTag, resolvePeriod } from '../scoring_v3/index.js';
import { FLOW_KIND, homeSummary } from '../flow/flowRecords.js';
import { activityScoreWeights, scoreText } from '../flow/resultCards.js';
import { computeActivityScore } from '../scoring_v3/index.js';
import { KEY_NAMES } from '../ui/keyImages.js';
import { classifyTrialErrors, sentenceMeaningScore } from '../activities/dictation/classify.js'; // pure functions (no storage): the answer view of step 7
import { matchResult } from '../activities/qa/tagging.js';
import { EXAMPLE_NOTE, scoreActivityUnits, scoreUsesExample } from '../designer/evaluate.js';
import { CANNOT_RETAG_TEXT, retagRecord, unitsForScoring } from '../designer/retag.js';
import { foldRecords } from '../flow/resume.js';

export const KST_OFFSET_MINUTES = DEFAULT_SETTINGS.utcOffsetMinutes; // days are cut in Korea time (UTC+9)
export const SESSION_KIND = 'session';
export const STATUS_KO = Object.freeze({ completed: '완료', aborted: '중단', failed: '오류', interrupted: '중단', in_progress: '진행 중', not_run: '안 함', pending: '대기' });
export const PARTICIPATION_NAMES = Object.freeze({ 1: '전혀 참여하지 않았어요', 2: '조금 참여했어요', 3: '보통이에요', 4: '적극적으로 참여했어요', 5: '매우 적극적으로 참여했어요' });
export const SPECIAL_USER_IDS = Object.freeze(['TEST', 'DEMO', 'CHECK']);

/** Local calendar day (YYYY-MM-DD) of an instant, cut at utcOffsetMinutes. */
export function dayOfInstant(iso, offsetMinutes = KST_OFFSET_MINUTES) {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms + offsetMinutes * 60000).toISOString().slice(0, 10);
}

/** Readable name of a key id (bu -> 파랑 위 ...); unknown ids are shown as they are. */
export const keyName = (key) => KEY_NAMES[key] ?? String(key);

export const participationText = (value) => (Number.isInteger(value) && PARTICIPATION_NAMES[value] ? `${value} / 5 (${PARTICIPATION_NAMES[value]})` : '-');

// ---------------------------------------------------------------- participants
/**
 * @param {Array} summaries  records without data (storage.listRecords)
 * @returns {Array<{userId, sessions, lastAt, modes}>} newest activity first. TEST / DEMO / CHECK only appear when their mode is included.
 */
export function participantList(summaries, { includeModes = ['regular'] } = {}) {
  const rows = new Map();
  for (const r of selectRecordsForAggregation(summaries, { includeModes })) {
    const row = rows.get(r.userId) ?? { userId: r.userId, sessions: 0, lastAt: null, modes: new Set() };
    if (r.kind === SESSION_KIND) row.sessions += 1;
    if (!row.lastAt || r.recordedAt > row.lastAt) row.lastAt = r.recordedAt;
    row.modes.add(r.mode ?? 'regular');
    rows.set(r.userId, row);
  }
  return [...rows.values()].map((r) => ({ ...r, modes: [...r.modes].sort() })).sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
}

// ---------------------------------------------------------------- periods
/** Presets: day, twoDays, week (existing PERIOD_PRESETS) or { kind: 'custom', from, to }. */
export function periodRange(spec, anchorIso, offsetMinutes = KST_OFFSET_MINUTES) {
  return resolvePeriod(spec, anchorIso, { utcOffsetMinutes: offsetMinutes });
}
export const inPeriod = (records, range) => records.filter((r) => r.recordedAt >= range.from && r.recordedAt <= range.to);

// ---------------------------------------------------------------- rows
/** One row per activity session record (kind 'session'), oldest first. */
export function sessionRows(records, offsetMinutes = KST_OFFSET_MINUTES) {
  return foldRecords(records).filter((r) => r.kind === SESSION_KIND).map((r) => ({
    id: r.id, userId: r.userId, sessionId: r.sessionId ?? null, activityId: r.activityId, mode: r.mode ?? 'regular',
    recordedAt: r.recordedAt, day: dayOfInstant(r.recordedAt, offsetMinutes),
    status: r.data?.status ?? (r.partial ? 'aborted' : 'completed'), partial: Boolean(r.partial), completedTrials: r.completedTrials ?? 0,
    participation: r.data?.evaluation?.participation ?? null, dailySessionId: r.data?.flow?.dailySessionId ?? null, order: r.data?.flow?.order ?? null,
    errorOccurred: Boolean(r.data?.errorOccurred), abortForced: Boolean(r.data?.abortForced), hasMemo: typeof r.data?.checkNotes === 'string' && r.data.checkNotes.trim() !== '',
  })).sort((a, b) => (a.recordedAt < b.recordedAt ? -1 : 1));
}

/** One row per day-session (kind 'flow'): the plan with statuses, the participation ratings and the free daily evaluation text. */
export function flowRows(records, offsetMinutes = KST_OFFSET_MINUTES) {
  return foldRecords(records).filter((r) => r.kind === FLOW_KIND).map((r) => ({
    id: r.id, userId: r.userId, mode: r.mode ?? 'regular', startedAt: r.data.startedAt, day: dayOfInstant(r.data.startedAt ?? r.recordedAt, offsetMinutes),
    status: r.data.status, plan: r.data.plan.map((p) => ({ order: p.order, activityId: p.activityId, name: p.name, status: p.status, participation: p.participation ?? null })),
    dailyEvaluation: r.data.dailyEvaluation?.text ?? null, preferenceChosen: r.data.preference?.chosen ?? null,
  })).sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
}

// ---------------------------------------------------------------- counts (no weights)
/** Units that count: practice and invalid units are left out (same rule as the scoring). */
// counts and scores use the tags DERIVED from the raw data with the active thresholds (the stored tags are only kept for audit)
export const countedUnits = (record) => unitsForScoring(record).filter((u) => !isExcluded(u));

/** { tag: number of units that carry it } over the given records, sorted by count. Plain counts: no weights, nothing derived is stored. */
export function tagCounts(records) {
  const units = records.flatMap(countedUnits);
  const tags = new Set(units.flatMap((u) => u.tags));
  return Object.fromEntries([...tags].map((t) => [t, countTag(units, t)]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
}

/** Per activity: units counted, tag counts and the plain ratio of units with a correct tag (HIT / COR / CRJ). */
export function tagCountsByActivity(sessionRecords) {
  const by = new Map();
  for (const r of sessionRecords.filter((x) => x.kind === SESSION_KIND)) { if (!by.has(r.activityId)) by.set(r.activityId, []); by.get(r.activityId).push(r); }
  return [...by.entries()].map(([activityId, recs]) => {
    const units = recs.flatMap(countedUnits);
    const correct = units.filter((u) => u.tags.some((t) => ['HIT', 'COR', 'CRJ'].includes(parseTag(t).code))).length;
    return { activityId, sessions: recs.length, units: units.length, correct, ratio: units.length ? correct / units.length : null, tags: tagCounts(recs) };
  }).sort((a, b) => (a.activityId < b.activityId ? -1 : 1));
}

/** Per day and activity: units, correct units, the plain ratio and the tag counts. (The "trend" without weights.) */
export function dailyCounts(sessionRecords, offsetMinutes = KST_OFFSET_MINUTES) {
  const by = new Map();
  for (const r of sessionRecords.filter((x) => x.kind === SESSION_KIND)) {
    const day = dayOfInstant(r.recordedAt, offsetMinutes);
    const key = `${day}|${r.activityId}`;
    if (!by.has(key)) by.set(key, { day, activityId: r.activityId, recs: [] });
    by.get(key).recs.push(r);
  }
  return [...by.values()].map(({ day, activityId, recs }) => {
    const units = recs.flatMap(countedUnits);
    const correct = units.filter((u) => u.tags.some((t) => ['HIT', 'COR', 'CRJ'].includes(parseTag(t).code))).length;
    return { day, activityId, sessions: recs.length, units: units.length, correct, ratio: units.length ? correct / units.length : null, tags: tagCounts(recs) };
  }).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.activityId < b.activityId ? -1 : 1));
}

/** Participation days / streak / the week (reuses the participant's home summary; only flow records). */
export const participationSummary = (records, today) => homeSummary(records.filter((r) => r.kind === FLOW_KIND), today);

// ---------------------------------------------------------------- activity score (never stored)
/** ' (예시 가중치로 계산됨)' when an example value contributed to the activity score of this record, else ''. */
export function activityScoreExampleNote(record, { useProvisional } = {}) {
  const r = scoreActivityUnits(unitsForScoring(record), record.activityId, { useProvisional });
  return r.status === 'ok' && scoreUsesExample(record.activityId) ? ` (${EXAMPLE_NOTE})` : '';
}

/** "가중치 미설정" with the real (all 0) weights; "N점" only when the PROVISIONAL demo weights flag is on. */
export function activityScoreText(record, { useProvisional } = {}) {
  return scoreText(scoreActivityUnits(unitsForScoring(record), record.activityId, { useProvisional })); // designer settings first, then the config fallback
}

// ---------------------------------------------------------------- one record in detail
const ONSET_ROLE_KO = { cue_beep: '시작 신호음', sentence: '문장', signal_beep: '말하기 신호음', story_beep: '이야기 신호음', story: '이야기', next_question: '다음 질문 안내', question_beep: '질문 신호음', question: '질문', instruction: '지시 소리', stimulus: '자극 소리', cue: '단서 소리', song: '노래', utterance: '목소리', reference: '기준 목소리' };

/**
 * Readable trial list of one session record: per trial the units (tags, measures), the key events with names and the time from the first sound
 * of the trial, the sound onsets, and focus-loss / skip / interruption events.
 */
/**
 * Step 7 (받아 말하기 / 기억하고 답변하기 / 소음 속 듣기): what was said or typed in one trial, TEXT only (no audio exists), and how it was matched.
 * The matching is re-computed here from the raw answer + the saved stimulus content with the same pure functions the activity used (DERIVED view).
 */
export function answerView(record, trialId) {
  const raw = record.data?.raw ?? [];
  const a = raw.find((r) => r.type === 'answer' && r.trialId === trialId);
  if (!a) return null;
  const p = raw.find((r) => r.type === 'problem' && r.trialId === trialId);
  const view = {
    inputMode: a.inputMode, inputModeKo: a.inputMode === 'speech' ? '음성(기기 안 인식)' : '키보드', engine: a.recognizer?.engine ?? null, onDevice: a.recognizer?.onDevice ?? null,
    lang: a.recognizer?.lang ?? null, text: a.text ?? '', scoredText: a.scoredText ?? a.text ?? '', alternatives: a.alternatives ?? [], submitBy: a.submitBy ?? null,
    autoSubmitted: Boolean(a.autoSubmitted), timingNote: a.timingNote ?? null, error: a.error?.code ?? null, kind: null,
  };
  if (p?.sentence) {
    view.kind = 'dictation';
    view.original = p.sentence.text;
    view.errors = classifyTrialErrors(p.sentence, a.text ?? '').map((e) => ({ type: e.error_type, subType: e.sub_type, original: e.surface_form, said: e.response_form }));
    view.wordMatchRate = sentenceMeaningScore(p.sentence.words.length, classifyTrialErrors(p.sentence, a.text ?? ''));
  } else if (p?.snapshot) {
    view.kind = 'qa';
    view.questionText = p.snapshot.question.question_text;
    view.expected = p.snapshot.question.units.map((u) => u.canonical);
    try {
      const m = matchResult(record.activityId, p.snapshot, a);
      view.match = { status: m.status, errorType: m.error_type, matched: m.matched_units, said: m.response_units, needsReview: Boolean(m.needs_review) };
    } catch { view.match = null; }
  }
  return view;
}

export function trialDetails(record) {
  const data = record.data ?? {};
  const raw = data.raw ?? [];
  const presented = data.presented ?? [];
  const retag = retagRecord(record);
  const auditById = new Map(retag.audit.map((a) => [a.id, a]));
  const ids = [];
  const add = (id) => { if (id !== undefined && id !== null && !ids.includes(id)) ids.push(id); };
  presented.forEach((p) => add(p.trialId));
  raw.forEach((r) => add(r.trialId));
  (data.units ?? []).forEach((u) => add(u.attrs?.trialId ?? String(u.id).split(':')[0]));
  return ids.map((trialId) => {
    const sounds = presented.filter((p) => p.trialId === trialId).map((p) => ({ role: p.role, roleKo: ONSET_ROLE_KO[p.role] ?? p.role, index: p.index ?? null, atMs: p.onsetPerfMs ?? p.scheduledMs, placeholder: Boolean(p.placeholder) }));
    const t0 = sounds.length ? Math.min(...sounds.map((s) => s.atMs)) : null;
    const rel = (ms) => (t0 === null || ms === null || ms === undefined ? null : Math.round(ms - t0));
    const presses = raw.filter((r) => r.type === 'press' && r.trialId === trialId).map((r) => ({ key: r.key, name: keyName(r.key), atMs: rel(r.timeStamp) }));
    const events = raw.filter((r) => r.trialId === trialId && ['skipped', 'interruption', 'focusLoss'].includes(r.type)).map((r) => ({ type: r.type, reason: r.reason ?? null }));
    const units = retag.units.filter((u) => (u.attrs?.trialId ?? String(u.id).split(':')[0]) === trialId);
    return { trialId, answer: answerView(record, trialId), practice: units.some((u) => u.practice) || /^practice/.test(String(trialId)), sounds: sounds.map((s) => ({ ...s, atMs: rel(s.atMs) })), presses, events, units: units.map((u) => ({ id: u.id, tags: u.tags, tagsAtRecording: auditById.get(u.id)?.tagsAtRecording ?? u.tags, changed: Boolean(auditById.get(u.id)?.changed), rtMs: u.measures?.rt_ms ?? null, invalid: Boolean(u.invalid), attrs: u.attrs ?? {} })), canRetag: retag.canRetag, retagNote: retag.canRetag ? null : CANNOT_RETAG_TEXT };
  });
}

/** Settings the session ran with (windows etc.) as readable [label, text] lines. */
export function settingsLines(record) {
  const s = record.data?.settings ?? {};
  return Object.entries(s).filter(([k]) => !/^(provenance|practiceDsls)$/.test(k)).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]);
}

// ---------------------------------------------------------------- check memos
/** Check-mode records with their single memo, newest first. Empty memos are kept (shown as "메모 없음"). */
export function memoList(records) {
  return records.filter((r) => r.kind === SESSION_KIND && (r.mode ?? 'regular') === 'check')
    .map((r) => ({ id: r.id, recordedAt: r.recordedAt, activityId: r.activityId, memo: typeof r.data?.checkNotes === 'string' ? r.data.checkNotes.trim() : '' }))
    .sort((a, b) => (a.recordedAt < b.recordedAt ? 1 : -1));
}
export const memosText = (list, nameOf = (id) => id) => list.map((m) => `[${m.recordedAt}] ${nameOf(m.activityId)}\n${m.memo || '(메모 없음)'}`).join('\n\n');

// ---------------------------------------------------------------- reading (the only calls to the storage object; all read-only)
export function createCounselorData(storage, { offsetMinutes = KST_OFFSET_MINUTES } = {}) {
  const read = async (query) => storage.getRecords(query);
  const modesQuery = (includeModes) => includeModes;
  return {
    offsetMinutes,
    /** Participant ids that have records in the included modes. */
    async participants(includeModes = ['regular']) {
      return participantList(await storage.listRecords({}), { includeModes: modesQuery(includeModes) });
    },
    /** All records (with data) of one participant in the included modes. */
    async recordsOf(userId, includeModes = ['regular']) {
      return foldRecords(selectRecordsForAggregation(await read({ userId }), { includeModes }));
    },
    /** All records of the included modes (memo list, export of everything). */
    async allRecords(includeModes = ['regular']) {
      return foldRecords(selectRecordsForAggregation(await read({}), { includeModes }));
    },
    async recordById(id) { const [r] = await read({ ids: [id] }); return r ?? null; },
    /** Export document text of one participant (or everyone) for the included modes: the existing export module, filtered by mode. */
    async exportText({ userId = null, includeModes = ['regular'] } = {}) {
      const doc = await exportRecords(storage, userId ? { userId } : {});
      const allowed = new Set(includeModes);
      return exportToJson({ ...doc, records: doc.records.filter((r) => allowed.has(r.mode ?? 'regular')) });
    },
  };
}
