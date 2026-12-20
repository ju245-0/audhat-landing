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
      const utterances = pr.utterances.map((u, i) => {
        const unit = byIdx.get(u.index);
        return { index: u.index, speaker: u.speaker ?? null, atMs: round(onsets[i] - t0), durationMs: round(u.durationMs), isTransition: Boolean(u.isTransition), correctAnswer: u.correctAnswer ?? null,
          tags: unit?.tags ?? [], answer: unit?.attrs?.answer ?? null, rtMs: round(unit?.measures?.rt_ms), respondedAtMs: Number.isFinite(unit?.measures?.rt_ms) ? round(onsets[i] - t0 + unit.measures.rt_ms) : null };
      });
      const presses = pressesOf(raw, pr.trialId).sort((a, b) => a.timeStamp - b.timeStamp)
        .map((p) => ({ atMs: round(p.timeStamp - t0), key: p.key, answer: p.key === 't' ? 'O' : (p.key === 's' ? 'X' : null) }));
      trials.push({ trialId: pr.trialId, utterances, presses, lengthMs: Math.max(0, ...utterances.map((u) => u.atMs + (u.durationMs ?? 0)), ...presses.map((p) => p.atMs)) + 500 });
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
        errors: errors.map((e) => ({ type: e.error_type, subType: e.sub_type ?? null, text: e.surface_form ?? e.response_form ?? '', position: e.word_position_ratio ?? null })),
      });
    }
    if (!trials.length) return none;
    const dist = { early: 0, middle: 0, late: 0 }; const byType = {};
    for (const t of trials) for (const e of t.errors) { if (dist[e.position] !== undefined) dist[e.position] += 1; byType[e.type] = (byType[e.type] ?? 0) + 1; }
    return { available: true, trials, positions: Object.entries(dist).map(([key, count]) => ({ key, label: POSITION_LABEL[key], count })), byType, errorCount: trials.reduce((n, t) => n + t.errors.length, 0) };
  });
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
