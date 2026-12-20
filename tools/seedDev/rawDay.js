// DEV ONLY: one finished day of SYNTHETIC raw / presented events (made-up timings, no real participant) for the four activities that have special
// counselor views. The units are re-made by the activities' own scorers, so they always agree with the raw events. Used by the dev seed and the screenshot script.
import { rescoreUnits as songUnits } from '../../src/activities/songWord/activity.js';
import { rescoreUnits as voiceUnits } from '../../src/activities/voiceReaction/activity.js';
import { rescoreUnits as instructionUnits } from '../../src/activities/instructionKey/activity.js';
import { tagSentence } from '../../src/activities/dictation/tagging.js';

// ---- SYNTHETIC raw events for one extra day (all four activities with special counselor views). Made-up timings, no real participant.
const SYN_NOTE = 'made-up local test data, not a real participant';
const pr = (trialId, key, timeStamp) => ({ type: 'press', trialId, key, timeStamp });
function songRaw() {
  const trials = [['sw1', '봄', [3000, 9000, 15000], [[3400, 'space'], [3500, 'space'], [9900, 'space'], [12000, 'space'], [20000, 't']]], ['sw2', '별', [4000, 11000], [[4300, 'space'], [11200, 'space'], [14000, 'space']]]];
  const raw = []; const presented = [];
  trials.forEach(([id, word, targets, presses], k) => {
    const onset = 100000 + k * 60000;
    raw.push({ type: 'song', trialId: id, packId: `syn-song-${k + 1}`, targetWord: word, targetOnsetsMs: targets }, ...presses.map(([t, key]) => pr(id, key, onset + t)));
    presented.push({ trialId: id, role: 'song', index: 0, clipId: `syn-song-${k + 1}`, sha256: null, scheduledMs: onset, onsetPerfMs: onset });
  });
  return { raw, presented, settings: { windows: { hitEndMs: 800, lateToleranceMs: 700, nextTargetMarginMs: 200 } } };
}
function voiceRaw() {
  const raw = []; const presented = [];
  const plan = [[[600, 't'], null, [700, 's'], null, [1500, 't'], null], [null, null, [650, 't'], null, [900, 's'], null], [[500, 't'], null, [800, 's'], null, null, null]]; // [offset, key] of the first press of each utterance (null = none)
  plan.forEach((resp, k) => {
    const id = `vr${k + 1}`; const t0 = 200000 + k * 40000;
    const utterances = [0, 1, 2, 3, 4, 5].map((i) => ({ index: i, speaker: i < 2 || i === 5 ? 'A' : 'B', voice: i < 2 || i === 5 ? 'v1' : 'v2', isReference: i === 0, isFirst: i === 0, isTransition: i === 2 || i === 4, correctAnswer: i === 2 ? 'O' : (i === 4 ? 'X' : null), clipId: `syn-voice-${i}`, durationMs: 1500 }));
    raw.push({ type: 'problem', trialId: id, scriptId: `syn-script-${k + 1}`, seed: k, referenceSpeaker: 'A', speakerVoiceMap: {}, utterances });
    utterances.forEach((u, i) => {
      presented.push({ trialId: id, role: 'utterance', utteranceIndex: i, clipId: u.clipId, sha256: null, scheduledMs: t0 + i * 2500, onsetPerfMs: t0 + i * 2500 });
      if (resp[i]) raw.push(pr(id, resp[i][1], t0 + i * 2500 + resp[i][0]));
    });
  });
  return { raw, presented, settings: { windows: { hitEndMs: 1000, lateEndMs: 1300, nextUtteranceMarginMs: 200, earlySuspectMs: 150, duplicatePressMs: 50 } } };
}
function instructionRaw() {
  const trials = [['F2,J1', [2200, 4000], [[3000, 't'], [3400, 't'], [3900, 'space'], [4600, 's']]], ['J1,~F1,F2', [1800, 3200, 5000], [[2600, 's'], [3000, 'space'], [5900, 'space'], [6500, 't'], [6900, 't']]], ['F1,J2', [2000, 3800], [[2700, 't'], [3100, 'space'], [4500, 's']]], ['~J1,F1', [2000, 3800], [[2300, 's'], [2800, 'space'], [4400, 't'], [9500, 't']]]];
  const raw = []; const presented = [];
  trials.forEach(([dsl, clauses, presses], k) => {
    const id = `ik${k + 1}`; const onset = 300000 + k * 30000;
    raw.push({ type: 'trial', trialId: id, practice: false, dsl, clipId: `syn-instruction-${k + 1}`, clauseEndMs: clauses, endMs: onset + clauses.at(-1) + 3000 }, ...presses.map(([t, key]) => pr(id, key, onset + t)));
    presented.push({ trialId: id, role: 'instruction', index: 0, clipId: `syn-instruction-${k + 1}`, sha256: null, scheduledMs: onset, onsetPerfMs: onset });
  });
  return { raw, presented, settings: { chatterMs: 50, judgementWindows: { cor: { isSet: false }, lat: { isSet: false } } } };
}
const SENTENCES = [
  { sentence_id: 'syn-s1', text: '아이가 공을 던졌다', difficulty_level: 1, words: [['w1', '아이가', 'subject'], ['w2', '공을', 'object'], ['w3', '던졌다', 'verb']], said: '아이가 공을 던졌다' },
  { sentence_id: 'syn-s2', text: '할머니가 시장에서 사과를 샀다', difficulty_level: 2, words: [['w1', '할머니가', 'subject'], ['w2', '시장에서', 'adverbial'], ['w3', '사과를', 'object'], ['w4', '샀다', 'verb']], said: '할머니가 사과를 샀다' },
  { sentence_id: 'syn-s3', text: '강아지가 빨간 공을 물고 달렸다', difficulty_level: 3, words: [['w1', '강아지가', 'subject'], ['w2', '빨간', 'modifier'], ['w3', '공을', 'object'], ['w4', '물고', 'adverbial'], ['w5', '달렸다', 'verb']], said: '강아지가 큰 공을 물고 갔다' },
];
function dictationRaw() {
  const raw = []; const units = []; const presented = [];
  SENTENCES.forEach((x, k) => {
    const id = `dc${k + 1}`;
    const snap = { sentence_id: x.sentence_id, text: x.text, difficulty_level: x.difficulty_level, words: x.words.map(([word_id, surface_form, pos_role]) => ({ word_id, surface_form, pos_role })) };
    raw.push({ type: 'problem', trialId: id, sentence: snap }, { type: 'answer', trialId: id, inputMode: 'keyboard', text: x.said });
    units.push(...tagSentence(snap, x.said, { trialId: id, inputMode: 'keyboard', rtMs: 2000 + k * 300 }));
    presented.push({ trialId: id, role: 'sentence', index: 1, clipId: x.sentence_id, sha256: null, scheduledMs: 400000 + k * 20000, onsetPerfMs: 400000 + k * 20000 });
  });
  return { raw, presented, units, settings: {} };
}


/** [flow record, 4 session records] for the day that starts at `start` (a Date). `dayText(date)` gives the YYYY-MM-DD text. Ready to upload (userId 'x' is replaced by the server). */
export function syntheticRawDay(start, dayText) {
  const d = start; const flowId = 'SYN-RAWDAY';
  const parts = [['song_word', '노래 속 단어 찾기', songRaw()], ['voice_reaction', '목소리 반응하기', voiceRaw()], ['instruction_key', '지시키 누르기', instructionRaw()], ['dictation', '받아 말하기', dictationRaw()]];
  const plan = parts.map(([activityId, name], i) => ({ order: i + 1, activityId, name, status: 'completed', sessionId: `SYN-RAW-${i + 1}` }));
  const flow = { id: flowId, userId: 'x', activityId: 'daily_flow', sessionId: flowId, kind: 'flow', mode: 'regular', recordedAt: new Date(d.getTime() + 25 * 60000).toISOString(),
    data: { status: 'completed', startedAt: d.toISOString(), endedAt: new Date(d.getTime() + 25 * 60000).toISOString(), mode: 'regular', day: dayText(d), plan, preference: null, dailyEvaluation: null, resultsViewedAt: null, synthetic: SYN_NOTE } };
  const sessions = parts.map(([activityId, , part], i) => {
    const rec = { id: `SYN-RAW-${i + 1}`, userId: 'x', activityId, sessionId: `SYN-RAW-${i + 1}`, kind: 'session', recordedAt: new Date(d.getTime() + (5 + i * 5) * 60000).toISOString(), mode: 'regular', completedTrials: 0,
      data: { status: 'completed', synthetic: SYN_NOTE, units: [], raw: part.raw, presented: part.presented, settings: part.settings, eventLog: 'v1', flow: { dailySessionId: flowId, order: i + 1 } } };
    rec.data.units = part.units ?? { song_word: songUnits, voice_reaction: voiceUnits, instruction_key: instructionUnits }[activityId](rec);
    rec.completedTrials = new Set(rec.data.units.map((u) => u.attrs?.trialId)).size;
    return rec;
  });
  return [flow, ...sessions];
}
