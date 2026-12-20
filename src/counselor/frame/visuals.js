// Activity-specific visualizations of the counselor frame (old desktop 세부 분석 / 문항 상세). PURE: no DOM, no storage.
// Every number comes from values that are ALREADY recorded (raw events, presented onsets, the settings saved with the session) and from the scorers that
// already exist (rescoreUnits / tagTargets / windowsOf / classifyTrialErrors): nothing is classified here a second time.
// When the raw data a view needs is missing, the model is { available: false, notice } (the screen then shows that one line instead of an empty chart).
import { rescoreUnits as songUnits } from '../../activities/songWord/activity.js';
import { tagTargets, windowsOf } from '../../activities/songWord/tagging.js';
import { rescoreUnits as voiceUnits } from '../../activities/voiceReaction/activity.js';
import { rescoreUnits as instructionUnits } from '../../activities/instructionKey/activity.js';
import { PAD_OF, parseDsl } from '../../activities/instructionKey/items.js';
import { onsetsOf, pressesOf } from '../../activities/common.js';
import { classifyTrialErrors } from '../../activities/dictation/classify.js';
import { rescoreUnits as flagUnits } from '../../activities/cheongbaekFlags/activity.js';
import { rescoreUnits as shapeUnits } from '../../activities/shapeDirectionSwitch/activity.js';
import { rescoreStoryUnits } from '../../activities/qa/storyActivity.js';
import { KEY_NAMES } from '../../ui/keyImages.js';
import { tagLabel } from '../../report/buildReport.js';

export const NO_RAW_NOTICE = '이 세션에는 원자료가 없어 표시할 수 없습니다';
export const VISUAL_ACTIVITIES = Object.freeze(['song_word', 'voice_reaction', 'instruction_key', 'dictation']);
export const PREDICATE_NOTE = '술어 시작 표시는 기록에 없어 표시하지 않습니다';
const none = { available: false, notice: NO_RAW_NOTICE, trials: [] };
const rawOf = (r) => (Array.isArray(r?.data?.raw) ? r.data.raw : []);
const presentedOf = (r) => (Array.isArray(r?.data?.presented) ? r.data.presented : []);
const round = (v) => (Number.isFinite(v) ? Math.round(v) : null);
const guard = (fn) => { try { return fn(); } catch { return none; } };

// ---------------------------------------------------------------- 1. 노래 속 단어 찾기: time axis per song
export const SONG_PRESS_KINDS = Object.freeze({ hit: '제때 누름', late: '늦게 누름', repeat: '같은 구간에서 또 누름', stray: '구간 밖 누름', other: '다른 키' });
/**
 * Per song: target onsets (ms from the song start), hit / late windows (windowsOf, the scorer's own), and every press with its kind.
 * A press is named with the scorer itself: the first press of a target is its HIT / LAT (tagTargets' rt_ms points at it); any other space press is run alone
 * through tagTargets - if it lands in a window it is a repeat (MUL), otherwise a stray (ADI).
 */
export function songTimeline(record) {
  return guard(() => {
    const raw = rawOf(record); const presented = presentedOf(record); const windows = record?.data?.settings?.windows;
    const songs = raw.filter((r) => r.type === 'song' && Array.isArray(r.targetOnsetsMs));
    if (!songs.length || !windows || !Number.isFinite(windows.hitEndMs)) return none;
    const units = songUnits(record);
    const trials = [];
    for (const s of songs) {
      const [songOnset] = onsetsOf(presented, s.trialId, 'song');
      if (!Number.isFinite(songOnset)) continue;
      const targetsAbs = s.targetOnsetsMs.map((t) => songOnset + t);
      const wins = windowsOf(s.targetOnsetsMs, windows);
      const unitsOf = units.filter((u) => u.attrs?.trialId === s.trialId);
      const mine = s.targetOnsetsMs.map((_, i) => unitsOf.find((u) => u.attrs?.targetIndex === i) ?? null);
      const presses = pressesOf(raw, s.trialId).sort((a, b) => a.timeStamp - b.timeStamp);
      const firstOf = new Map(); // target index -> press that scored it
      mine.forEach((u, i) => { if (!Number.isFinite(u?.measures?.rt_ms)) return; const hit = presses.find((p) => p.key === 'space' && p.timeStamp === targetsAbs[i] + u.measures.rt_ms); if (hit) firstOf.set(hit, i); });
      const kindOf = (p) => {
        if (p.key !== 'space') return 'other';
        if (firstOf.has(p)) return (mine[firstOf.get(p)]?.tags ?? []).includes('LAT') ? 'late' : 'hit';
        const alone = tagTargets(targetsAbs, [p], windows);
        return alone.some((u) => u.tags.includes('HIT') || u.tags.includes('LAT')) ? 'repeat' : 'stray';
      };
      const targets = s.targetOnsetsMs.map((t, i) => ({ index: i, atMs: t, hitEndMs: round(wins[i].hitEnd), lateEndMs: round(wins[i].lateEnd), tags: mine[i]?.tags ?? [], rtMs: round(mine[i]?.measures?.rt_ms) }));
      const pressList = presses.map((p) => ({ atMs: round(p.timeStamp - songOnset), key: p.key, kind: kindOf(p) }));
      const lengthMs = Math.max(0, ...targets.map((t) => t.atMs + (Number.isFinite(t.lateEndMs) ? t.lateEndMs : 0)), ...pressList.map((p) => p.atMs)) + 500;
      trials.push({ trialId: s.trialId, packId: s.packId ?? null, targetWord: s.targetWord ?? '', targets, presses: pressList, lengthMs });
    }
    return trials.length ? { available: true, trials } : none;
  });
}

// ---------------------------------------------------------------- 2. 목소리 반응하기: input-timing map per problem
/** Per problem: each utterance's onset / length / correct answer / result (rescoreUnits) and every press (key, O/X, time from the first onset). */
export function voiceMap(record) {
  return guard(() => {
    const raw = rawOf(record); const presented = presentedOf(record);
    const problems = raw.filter((r) => r.type === 'problem' && Array.isArray(r.utterances));
    if (!problems.length || !record?.data?.settings?.windows) return none;
    const units = voiceUnits(record);
    const trials = [];
    for (const pr of problems) {
      const onsets = presented.filter((p) => p.trialId === pr.trialId && p.role === 'utterance').sort((a, b) => a.utteranceIndex - b.utteranceIndex).map((p) => p.onsetPerfMs ?? p.scheduledMs);
      if (onsets.length !== pr.utterances.length || !onsets.every(Number.isFinite)) continue;
      const t0 = onsets[0];
      const byIdx = new Map(units.filter((u) => u.attrs?.trialId === pr.trialId).map((u) => [u.attrs.utteranceIndex, u]));
      const w = record.data.settings.windows;
      const utterances = pr.utterances.map((u, i) => {
        const unit = byIdx.get(u.index);
        const cap = i + 1 < onsets.length && Number.isFinite(w.nextUtteranceMarginMs) ? onsets[i + 1] - onsets[i] - w.nextUtteranceMarginMs : Infinity; // the scorer's own cap: the window ends before the next utterance
        return { index: u.index, speaker: u.speaker ?? null, atMs: round(onsets[i] - t0), durationMs: round(u.durationMs), isTransition: Boolean(u.isTransition), correctAnswer: u.correctAnswer ?? null,
          hitEndMs: Number.isFinite(w.hitEndMs) ? round(Math.min(w.hitEndMs, cap)) : null, lateEndMs: Number.isFinite(w.lateEndMs) ? round(Math.min(w.lateEndMs, cap)) : null,
          tags: unit?.tags ?? [], answer: unit?.attrs?.answer ?? null, rtMs: round(unit?.measures?.rt_ms), respondedAtMs: Number.isFinite(unit?.measures?.rt_ms) ? round(onsets[i] - t0 + unit.measures.rt_ms) : null };
      });
      const presses = pressesOf(raw, pr.trialId).sort((a, b) => a.timeStamp - b.timeStamp)
        .map((p) => ({ atMs: round(p.timeStamp - t0), key: p.key, answer: p.key === 't' ? 'O' : (p.key === 's' ? 'X' : null) }));
      const problemLengthMs = Math.max(0, ...utterances.map((u) => u.atMs + (u.durationMs ?? 0)));
      trials.push({ trialId: pr.trialId, utterances, presses, problemLengthMs, speakerChanges: utterances.filter((u) => u.isTransition).length, lengthMs: Math.max(problemLengthMs, ...presses.map((p) => p.atMs)) + 500 });
    }
    return trials.length ? { available: true, trials } : none;
  });
}

// ---------------------------------------------------------------- 3. 지시키 누르기: input timeline per trial
const keyLabel = (k) => KEY_NAMES[k] ?? String(k);
/** Per trial: instruction onset (= 0), clause ends, trial end, every press (key name, time, whether it lies inside the trial) and the result of each instruction (rescoreUnits). */
export function instructionTimeline(record) {
  return guard(() => {
    const raw = rawOf(record); const presented = presentedOf(record);
    const rows = raw.filter((r) => r.type === 'trial' && Array.isArray(r.clauseEndMs) && Number.isFinite(r.endMs));
    if (!rows.length || !record?.data?.settings?.judgementWindows) return none;
    const units = instructionUnits(record);
    const trials = [];
    for (const t of rows) {
      const p = presented.find((x) => x.trialId === t.trialId && x.role === 'instruction');
      const onset = p ? (p.onsetPerfMs ?? p.scheduledMs) : null;
      if (!Number.isFinite(onset)) continue;
      const item = parseDsl(t.dsl);
      const mine = units.filter((u) => u.attrs?.trialId === t.trialId);
      const presses = pressesOf(raw, t.trialId).filter((x) => ['t', 's', 'space'].includes(x.key)).sort((a, b) => a.timeStamp - b.timeStamp)
        .map((x) => ({ atMs: round(x.timeStamp - onset), key: x.key, name: keyLabel(x.key), inTrial: x.timeStamp >= onset && x.timeStamp <= t.endMs }));
      trials.push({
        trialId: t.trialId, practice: Boolean(t.practice), dsl: t.dsl, endMs: round(t.endMs - onset), clauseEndMs: t.clauseEndMs.map(round),
        instructions: item.instructions.map((ins, k) => ({ index: k, key: PAD_OF[ins.key], keyName: keyLabel(PAD_OF[ins.key]), negated: ins.neg, count: ins.count, tags: mine[k]?.tags ?? [], rtMs: round(mine[k]?.measures?.rt_ms) })),
        presses, lengthMs: Math.max(round(t.endMs - onset), ...t.clauseEndMs, ...presses.map((x) => x.atMs)) + 500,
      });
    }
    return trials.length ? { available: true, trials } : none;
  });
}

// ---------------------------------------------------------------- 4. 받아 말하기: word chips + error-position distribution
export const POSITION_LABEL = Object.freeze({ early: '앞', middle: '가운데', late: '뒤' });
export const WORD_STATE_LABEL = Object.freeze({ ok: '맞음', omission: '빠뜨림', substitution: '바꿔 말함', transposition: '순서 바뀜', insertion: '끼어듦' });
/** Per trial: the source words (surface_form, pos_role) with the state classifyTrialErrors gives each, the inserted words, and the error positions (앞/가운데/뒤). */
export function dictationChips(record) {
  return guard(() => {
    const raw = rawOf(record);
    const trials = [];
    for (const p of raw.filter((r) => r.type === 'problem' && Array.isArray(r.sentence?.words))) {
      const a = raw.find((r) => r.type === 'answer' && r.trialId === p.trialId);
      if (!a || typeof a.text !== 'string') continue;
      const errors = classifyTrialErrors(p.sentence, a.text);
      const stateOf = new Map();
      for (const e of errors) if (e.word_id !== null && e.word_id !== undefined && !stateOf.has(e.word_id)) stateOf.set(e.word_id, e.error_type);
      trials.push({
        trialId: p.trialId, original: p.sentence.text ?? p.sentence.words.map((w) => w.surface_form).join(' '), said: a.text,
        words: p.sentence.words.map((w) => ({ id: w.word_id, text: w.surface_form, role: w.pos_role ?? null, state: stateOf.get(w.word_id) ?? 'ok' })),
        inserted: errors.filter((e) => e.error_type === 'insertion').map((e) => ({ text: e.response_form, position: e.word_position_ratio })),
        errors: errors.map((e) => ({ type: e.error_type, subType: e.sub_type ?? null, text: e.surface_form ?? e.response_form ?? '', said: e.response_form ?? null, position: e.word_position_ratio ?? null })),
      });
    }
    if (!trials.length) return none;
    const dist = { early: 0, middle: 0, late: 0 }; const byType = {};
    for (const t of trials) for (const e of t.errors) { if (dist[e.position] !== undefined) dist[e.position] += 1; byType[e.type] = (byType[e.type] ?? 0) + 1; }
    return { available: true, trials, positions: Object.entries(dist).map(([key, count]) => ({ key, label: POSITION_LABEL[key], count })), byType, errorCount: trials.reduce((n, t) => n + t.errors.length, 0) };
  });
}

// ---------------------------------------------------------------- 5. 청기백기 / 모양 방향 바꾸기: one block = several items on one time axis
// Times are ms from the first sound of the block (the lead-in before it is given as leadInMs). Nothing here is classified again: tags come from the scorer's own
// rescoreUnits, windows come from what the session saved (intervalMs / windowLensMs / settings.responseWindowMs).
const indexed = (presented, trialId, role) => presented.filter((p) => p.trialId === trialId && p.role === role).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
const atOf = (p) => (p ? (p.onsetPerfMs ?? p.scheduledMs) : null);
const sortedPresses = (raw, trialId, t0) => pressesOf(raw, trialId).sort((a, b) => a.timeStamp - b.timeStamp).map((p) => ({ atMs: round(p.timeStamp - t0), key: p.key, name: keyLabel(p.key) }));

/**
 * 청기백기, per block: { trialId, practice, leadInMs, intervalMs, items: [{ index, itemId, kind, text, expected, forbidden, atMs (instruction onset), windowEndMs (onset + its window),
 * windowMs, decisionMs (per part, from the onset; null when not saved), decisionSource, pressed, tags, rtMs }], presses: [{ atMs, key, name, itemIndex }], lengthMs }.
 * `itemIndex` = the instruction that was current when the key was pressed (null before the first one). The clip length is not saved: the band is the answer window.
 */
export function flagsTimeline(record) {
  return guard(() => {
    const raw = rawOf(record); const presented = presentedOf(record);
    const blocks = raw.filter((r) => r.type === 'block' && Array.isArray(r.items) && Array.isArray(r.windowLensMs));
    if (!blocks.length || !record?.data?.settings || typeof record.data.settings !== 'object') return none;
    const units = flagUnits(record);
    const trials = [];
    for (const b of blocks) {
      const onsets = indexed(presented, b.trialId, 'instruction').map(atOf);
      if (onsets.length !== b.items.length || !onsets.every(Number.isFinite)) continue;
      const t0 = onsets[0];
      const items = b.items.map((it, i) => {
        const u = units.find((x) => x.id === `${b.trialId}:i${i}`);
        return {
          index: i, itemId: it.itemId ?? null, kind: it.kind ?? null, text: it.text ?? '', expected: it.expected ?? [], forbidden: it.forbidden ?? [],
          atMs: round(onsets[i] - t0), windowEndMs: round(onsets[i] - t0 + b.windowLensMs[i]), windowMs: round(b.windowLensMs[i]),
          decisionMs: Array.isArray(it.decisionMs) ? it.decisionMs.map(round) : null, decisionSource: it.decisionSource ?? null,
          pressed: u?.attrs?.pressed ?? [], tags: u?.tags ?? [], rtMs: round(u?.measures?.rt_ms),
        };
      });
      const presses = sortedPresses(raw, b.trialId, t0).map((p) => ({ ...p, itemIndex: items.reduce((k, it, i) => (it.atMs <= p.atMs ? i : k), null) }));
      trials.push({ trialId: b.trialId, practice: Boolean(b.practice), leadInMs: b.leadInMs ?? null, intervalMs: b.intervalMs ?? null, items, presses,
        lengthMs: Math.max(0, ...items.map((i) => i.windowEndMs), ...presses.map((x) => x.atMs)) + 500 });
    }
    return trials.length ? { available: true, trials } : none;
  });
}

/**
 * 모양 방향 바꾸기, per block: { trialId, practice, items: [{ index, rule, cueRule, cueType, position, phase, stimulus, correctKey, cueAtMs (null = no cue), stimAtMs,
 * ruleWordAtMs (stimulus onset + the rule word's onset inside the clip; null when not saved), windowStartMs, windowEndMs, responseFromMs, responseToMs (the answer band:
 * stimulus onset + settings.responseWindowMs), pressed, tags, rtMs (from the rule word), rtStimMs (from the stimulus onset) }], presses, lengthMs }.
 */
export function shapeTimeline(record) {
  return guard(() => {
    const raw = rawOf(record); const presented = presentedOf(record); const rw = record?.data?.settings?.responseWindowMs;
    const blocks = raw.filter((r) => r.type === 'block' && Array.isArray(r.trials) && Array.isArray(r.windowLensMs));
    if (!blocks.length || !Array.isArray(rw) || !rw.every(Number.isFinite)) return none;
    const units = shapeUnits(record);
    const trials = [];
    for (const b of blocks) {
      const stim = indexed(presented, b.trialId, 'stimulus').map(atOf);
      if (stim.length !== b.trials.length || !stim.every(Number.isFinite)) continue;
      const cue = b.trials.map((_, i) => atOf(indexed(presented, b.trialId, 'cue').find((p) => p.index === i)));
      const first = b.trials.map((_, i) => (Number.isFinite(cue[i]) ? cue[i] : stim[i]));
      const t0 = Math.min(...first);
      const items = b.trials.map((t, i) => {
        const u = units.find((x) => x.id === `${b.trialId}:t${t.index}`);
        const word = t.rule === 'shape' ? t.wordOnsets?.shapeMs : t.wordOnsets?.directionMs;
        return {
          index: t.index, rule: t.rule, cueRule: t.cueRule ?? null, cueType: t.cueType ?? null, position: t.position ?? null, phase: t.phase ?? null, stimulus: t.stimulusWord ?? '', correctKey: t.correct ?? null,
          cueAtMs: Number.isFinite(cue[i]) ? round(cue[i] - t0) : null, stimAtMs: round(stim[i] - t0), ruleWordAtMs: Number.isFinite(word) ? round(stim[i] - t0 + word) : null,
          windowStartMs: round(first[i] - t0), windowEndMs: round((i + 1 < first.length ? first[i + 1] : first[i] + b.windowLensMs[i]) - t0),
          responseFromMs: round(stim[i] - t0 + rw[0]), responseToMs: round(stim[i] - t0 + rw[1]),
          pressed: u?.attrs?.pressed ?? null, tags: u?.tags ?? [], rtMs: round(u?.measures?.rt_ms), rtStimMs: round(u?.measures?.rt_stim_ms),
        };
      });
      const presses = sortedPresses(raw, b.trialId, t0);
      trials.push({ trialId: b.trialId, practice: Boolean(b.practice), items, presses, lengthMs: Math.max(0, ...items.map((i) => i.windowEndMs), ...presses.map((x) => x.atMs)) + 500 });
    }
    return trials.length ? { available: true, trials } : none;
  });
}

// ---------------------------------------------------------------- 6. 기억하고 답변하기 / 소음 속 듣기: one story + its questions
export const STORY_NOTE = '이야기 소리는 한 덩어리로만 보여 줘요. 이야기 안의 문장별 시각은 기록에 없어요.';
/**
 * Per story: { storyId, text, note, story: { atMs (the story clip onset), clipId, durationMs: null (the clip length is not saved: the renderer can look it up by clipId), beepAtMs },
 * noise (소음 속 듣기 only): { seed, snrDbTarget, snrDbMeasured, talkers, leadInMs, tailMs, targetRmsDbfs, babble }, questions: [{ trialId, index, questionId, questionText, questionType,
 * nextAtMs, beepAtMs, atMs (question clip onset), endMs (question end = answer window start), answerWindow: { openMs, endMs, lengthMs (settings.answerWindowS) },
 * answer: { inputMode, text, scoredText, submitBy, submitMs, autoSubmitted, firstKeyMs, keyMs: [...every typed input], endedMs },
 * expected: [{ unitId, canonical, accepted, tags }], status, tags, rtMs }], lengthMs }. Times are ms from the story's first sound (its beep).
 */
export function storyTimeline(activityId, record) {
  return guard(() => {
    const raw = rawOf(record); const presented = presentedOf(record); const settings = record?.data?.settings;
    const problems = raw.filter((r) => r.type === 'problem' && r.snapshot?.question && r.snapshot?.story);
    if (!problems.length || !Number.isFinite(settings?.answerWindowS)) return none;
    const units = rescoreStoryUnits(activityId, record);
    const answers = new Map(raw.filter((r) => r.type === 'answer').map((r) => [r.trialId, r]));
    const noises = new Map(raw.filter((r) => r.type === 'noise').map((r) => [r.trialId, r]));
    const first = (trialId, role) => presented.find((p) => p.trialId === trialId && p.role === role);
    const baseOf = (trialId) => /^(.*)q\d+$/.exec(trialId)?.[1] ?? null;
    const byBase = new Map();
    for (const q of problems) { const base = baseOf(q.trialId); if (base) byBase.set(base, [...(byBase.get(base) ?? []), q]); }
    const trials = [];
    for (const [base, qs] of byBase) {
      const sTrial = `${base}:story`; const beep = first(sTrial, 'story_beep'); const clip = first(sTrial, 'story');
      const firstQ = first(qs[0].trialId, 'question_beep');
      const t0 = [atOf(beep), atOf(clip), atOf(firstQ)].find(Number.isFinite);
      if (!Number.isFinite(t0)) continue;
      const rel = (v) => (Number.isFinite(v) ? round(v - t0) : null);
      const nz = noises.get(sTrial);
      const questions = qs.sort((a, b) => a.trialId.localeCompare(b.trialId)).map((q, k) => {
        const a = answers.get(q.trialId); const mine = units.filter((u) => u.attrs?.trialId === q.trialId);
        const qq = first(q.trialId, 'question'); const open = Number.isFinite(a?.openedMs) ? a.openedMs : a?.stimulusEndMs;
        const t = a?.timing ?? null;
        return {
          trialId: q.trialId, index: k, questionId: q.questionId, questionText: q.snapshot.question.question_text ?? '', questionType: q.snapshot.question.question_type ?? null,
          nextAtMs: rel(atOf(first(q.trialId, 'next_question'))), beepAtMs: rel(atOf(first(q.trialId, 'question_beep'))), atMs: rel(atOf(qq)), endMs: rel(a?.stimulusEndMs),
          answerWindow: { openMs: rel(open), endMs: Number.isFinite(open) ? rel(open + settings.answerWindowS * 1000) : null, lengthMs: round(settings.answerWindowS * 1000) },
          answer: a ? {
            inputMode: a.inputMode ?? null, text: a.text ?? '', scoredText: a.scoredText ?? null, submitBy: a.submitBy ?? null, submitMs: rel(a.submitMs), autoSubmitted: Boolean(a.autoSubmitted),
            firstKeyMs: rel(t?.firstKeydownMs), keyMs: Array.isArray(t?.inputEvents) ? t.inputEvents.map((e) => rel(e.timeStamp)) : [], endedMs: rel(t?.endedMs),
          } : null,
          expected: q.snapshot.question.units.map((u) => ({ unitId: u.unit_id, canonical: u.canonical, accepted: u.accepted ?? [], tags: mine.find((x) => x.attrs?.unitId === u.unit_id)?.tags ?? [] })),
          status: mine[0]?.attrs?.status ?? null, tags: [...new Set(mine.flatMap((u) => u.tags))], rtMs: round(mine.map((u) => u.measures?.rt_ms).find(Number.isFinite)),
        };
      });
      const story = { atMs: rel(atOf(clip)), clipId: clip?.clipId ?? null, durationMs: null, beepAtMs: rel(atOf(beep)) };
      trials.push({
        storyId: qs[0].snapshot.story.story_id, text: qs[0].snapshot.story.text ?? '', note: STORY_NOTE, story,
        ...(activityId === 'listening_in_noise' && nz ? { noise: { seed: nz.noiseSeed ?? null, snrDbTarget: nz.snr_db_target ?? null, snrDbMeasured: round2(nz.snr_db_measured), talkers: nz.talkers ?? null, leadInMs: nz.lead_in_ms ?? null, tailMs: nz.tail_ms ?? null, targetRmsDbfs: nz.target_rms_dbfs ?? null, babble: nz.noise ?? null } } : {}),
        questions, lengthMs: Math.max(0, story.atMs ?? 0, ...questions.flatMap((q) => [q.endMs, q.answerWindow.endMs, q.answer?.submitMs]).filter(Number.isFinite)) + 500,
      });
    }
    return trials.length ? { available: true, trials } : none;
  });
}
const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

/** The new timeline models by activity id ({ kind, available, trials } or null). The older visualFor (below) is unchanged: these have no drawing yet. */
export function timelineModelFor(activityId, record) {
  if (activityId === 'cheongbaek_flags') return { kind: 'flags', ...flagsTimeline(record) };
  if (activityId === 'shape_direction_switch') return { kind: 'shape', ...shapeTimeline(record) };
  if (activityId === 'recall_answer' || activityId === 'listening_in_noise') return { kind: 'story', ...storyTimeline(activityId, record) };
  return null;
}

// ---------------------------------------------------------------- 세션 기록 drawings: result classes, summaries and the tables behind the charts
/** The result class of one item from its tags (null = no tag at all): 'none' = no key pressed, 'late', 'right', else 'wrong'. */
export function outcomeOf(tags) {
  const t = tags ?? [];
  if (!t.length) return null;
  if (t.includes('OMI')) return 'none';
  if (t.includes('LAT')) return 'late';
  if (t.some((g) => g === 'COR' || g === 'CRJ' || g === 'HIT')) return 'right';
  return 'wrong';
}
/** 노래 속 단어 찾기 summary: M (targets pressed in time, HIT) of N (all target words) and how many were late. */
export function songSummary(trials) {
  const targets = trials.flatMap((t) => t.targets);
  return { hit: targets.filter((x) => (x.tags ?? []).includes('HIT')).length, late: targets.filter((x) => (x.tags ?? []).includes('LAT') && !(x.tags ?? []).includes('HIT')).length, total: targets.length };
}
export function songRowsTable(trials) {
  return { head: ['노래(제시어)', '구분', '시각', '내용'], rows: trials.flatMap((t) => songTable(t).rows.map((r) => [`${t.trialId} (${t.targetWord})`, ...r])) };
}
const shortSecs = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(2)}초` : '-');
const rtText = (v) => (Number.isFinite(v) ? v : '-');
export function flagsTable(t) {
  return { head: ['번호', '지시', '기대 키', '금지 키', '누른 키', '결과', '반응시간(ms)'], rows: t.items.map((it, i) => [i + 1, it.text || '-',
    it.expected.length ? it.expected.map(keyLabel).join(' → ') : '누르지 않기', it.forbidden.length ? it.forbidden.map(keyLabel).join(', ') : '-',
    t.presses.filter((p) => p.itemIndex === i).map((p) => `${p.name} (${shortSecs(p.atMs)})`).join(', ') || '-', tagsText(it.tags), rtText(it.rtMs)]) };
}
const RULE_KO = Object.freeze({ shape: '모양', direction: '방향' });
export function shapeTable(t) {
  return { head: ['번호', '규칙', '단서', '자극', '정답 키', '누른 키', '결과', '반응시간(ms)'], rows: t.items.map((it, i) => [i + 1, RULE_KO[it.rule] ?? '-',
    it.cueAtMs === null ? '없음' : `${RULE_KO[it.cueRule] ?? ''} 단서 (${shortSecs(it.cueAtMs)})`, it.stimulus || '-', it.correctKey ? keyLabel(it.correctKey) : '-',
    t.presses.filter((p) => p.atMs >= it.windowStartMs && p.atMs < it.windowEndMs).map((p) => `${p.name} (${shortSecs(p.atMs)})`).join(', ') || '-', tagsText(it.tags), rtText(it.rtMs)]) };
}
/** 지시키 누르기, one row per instruction sentence: the sentence put into words from its DSL (the spoken text itself is not saved), expected vs pressed keys, the result of each instruction. */
export function instructionRows(trials) {
  const words = (ins) => `${ins.keyName} ${ins.negated ? '누르지 않기' : `${ins.count}번`}`;
  return { head: ['번호', '지시(말로 풀어 씀)', '기대', '누른 키', '결과'], rows: trials.filter((t) => !t.practice).map((t, i) => [i + 1, t.instructions.map(words).join(', '), t.instructions.map((ins) => (ins.negated ? '(누르지 않음)' : Array(ins.count).fill(ins.keyName).join(' '))).join(' → '),
    t.presses.filter((p) => p.inTrial).map((p) => p.name).join(', ') || '-', t.instructions.map((x) => tagsText(x.tags)).join(' / ')]) };
}

/** The right model for an activity id (null when the activity has no special view). */
export function visualFor(activityId, record) {
  if (activityId === 'song_word') return { kind: 'song', ...songTimeline(record) };
  if (activityId === 'voice_reaction') return { kind: 'voice', ...voiceMap(record) };
  if (activityId === 'instruction_key') return { kind: 'instruction', ...instructionTimeline(record) };
  if (activityId === 'dictation') return { kind: 'dictation', ...dictationChips(record) };
  return null;
}

// ---------------------------------------------------------------- tables (the table toggle and the hidden accessible table)
const secs = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(2)}초` : '-');
const tagsText = (tags) => (tags.length ? tags.map(tagLabel).join(', ') : '-');
export function songTable(t) {
  return { head: ['구분', '시각', '내용'], rows: [
    ...t.targets.map((x) => ['찾을 단어', secs(x.atMs), `${t.targetWord} · 제때 구간 ~${secs(x.atMs + (x.hitEndMs ?? 0))}, 늦은 구간 ~${secs(x.atMs + (x.lateEndMs ?? 0))} · ${tagsText(x.tags)}`]),
    ...t.presses.map((p) => ['누름', secs(p.atMs), `${SONG_PRESS_KINDS[p.kind]} (${keyLabel(p.key)})`]),
  ].sort((a, b) => parseFloat(a[1]) - parseFloat(b[1])) };
}
export function voiceTable(t) {
  return { head: ['구분', '시각', '내용'], rows: [
    ...t.utterances.map((u) => ['발화', secs(u.atMs), `${u.index + 1}번째${u.isTransition ? ' · 화자 바뀜' : ''} · 정답 ${u.correctAnswer ?? '-'} · 응답 ${u.answer ?? '-'} · ${tagsText(u.tags)}${u.rtMs === null ? '' : ` · 반응 ${u.rtMs}ms`}`]),
    ...t.presses.map((p) => ['누름', secs(p.atMs), `${keyLabel(p.key)}${p.answer ? ` (${p.answer})` : ''}`]),
  ].sort((a, b) => parseFloat(a[1]) - parseFloat(b[1])) };
}
export function instructionTable(t) {
  return { head: ['구분', '시각', '내용'], rows: [
    ['지시 시작', secs(0), t.dsl],
    ...t.clauseEndMs.map((c, i) => [`지시 ${i + 1} 끝`, secs(c), `${t.instructions[i] ? `${t.instructions[i].keyName} ${t.instructions[i].negated ? '누르지 않기' : `${t.instructions[i].count}번`} · ${tagsText(t.instructions[i].tags)}` : '-'}`]),
    ['시행 끝', secs(t.endMs), '-'],
    ...t.presses.map((p) => ['누름', secs(p.atMs), `${p.name}${p.inTrial ? '' : ' (시행 밖)'}`]),
  ].sort((a, b) => parseFloat(a[1]) - parseFloat(b[1])) };
}
