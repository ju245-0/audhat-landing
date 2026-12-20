// Tag thresholds (judgment windows and filters) that the designer may override. EVERY threshold currently in the app is listed with its current default;
// a blank (null) override means "use the default". Overrides are laid over the settings object an activity runs with (registry.js calls applyThresholds),
// so they affect sessions that are started afterwards. A saved record keeps the settings it ran with (data.settings).
// NOT listed (they are constants inside code, not settings): the dictation phonetic-similarity ratio 0.4, the recall-answer spelling distances.
import instructionSettings from '../stimuli/legacy/instruction_key.settings.json';
import cheongbaekSettings from '../stimuli/legacy/cheongbaek_flags.settings.json';
import shapeSettings from '../stimuli/legacy/shape_direction_switch.settings.json';
import voiceSettings from '../stimuli/legacy/voice_reaction.settings.json';
import songSettings from '../stimuli/legacy/song_word.settings.json';
import recallSettings from '../stimuli/legacy/recall_answer.settings.json';
import linSettings from '../stimuli/legacy/listening_in_noise.settings.json';
import judgementConfig from '../config/instructionKeyJudgement.json';
import { withPace, withSongWindows } from '../activities/overrides.js';

const song = withSongWindows(songSettings);
const voice = withPace('voice_reaction', voiceSettings); // the defaults shown are the EFFECTIVE ones (pace overrides laid over the legacy values)
const shape = withPace('shape_direction_switch', shapeSettings);
const cheongbaek = withPace('cheongbaek_flags', cheongbaekSettings);

// TWO KINDS of threshold (step 11):
//   'judgment'  판정 기준 — only CLASSIFIES what was recorded (which tag a press gets). Re-applied to STORED records: every score is derived from the raw
//               events with the active thresholds (src/designer/retag.js), so changing one re-scores everything.
//   'progress'  진행 설정 — changes what the participant EXPERIENCES while a session runs (how long a response window stays open, the pacing, the answer
//               time). It applies to sessions started afterwards; a stored record keeps the value it ran with (the raw events after that time were never recorded).
/** { activityId, path, kind, label, unit, default } - default null = "not set" in the app today. */
export const THRESHOLD_CATALOG = Object.freeze([
  { activityId: 'instruction_key', path: 'judgementWindows.cor.startMs', kind: 'judgment', label: 'COR 창 시작', unit: 'ms', default: judgementConfig.cor.windowStartMs },
  { activityId: 'instruction_key', path: 'judgementWindows.cor.endMs', kind: 'judgment', label: 'COR 창 끝', unit: 'ms', default: judgementConfig.cor.windowEndMs },
  { activityId: 'instruction_key', path: 'judgementWindows.lat.startMs', kind: 'judgment', label: 'LAT 창 시작', unit: 'ms', default: judgementConfig.lat.windowStartMs },
  { activityId: 'instruction_key', path: 'judgementWindows.lat.endMs', kind: 'judgment', label: 'LAT 창 끝', unit: 'ms', default: judgementConfig.lat.windowEndMs },
  { activityId: 'instruction_key', path: 'chatterMs', kind: 'judgment', label: '같은 키 중복 입력 무시 시간', unit: 'ms', default: instructionSettings.chatterMs },
  { activityId: 'cheongbaek_flags', path: 'chatterMs', kind: 'judgment', label: '같은 키 중복 입력 무시 시간', unit: 'ms', default: cheongbaek.chatterMs },
  { activityId: 'shape_direction_switch', path: 'responseWindowMs.0', kind: 'judgment', label: '반응 창 시작(이보다 빠르면 예기)', unit: 'ms', default: shape.responseWindowMs[0] },
  { activityId: 'shape_direction_switch', path: 'responseWindowMs.1', kind: 'progress', label: '반응 창 끝', unit: 'ms', default: shape.responseWindowMs[1] },
  { activityId: 'voice_reaction', path: 'windows.hitEndMs', kind: 'judgment', label: 'HIT 창 끝', unit: 'ms', default: voice.windows.hitEndMs },
  { activityId: 'voice_reaction', path: 'windows.lateEndMs', kind: 'progress', label: 'LAT 창 끝', unit: 'ms', default: voice.windows.lateEndMs },
  { activityId: 'voice_reaction', path: 'windows.nextUtteranceMarginMs', kind: 'judgment', label: '다음 발화 앞 여유', unit: 'ms', default: voice.windows.nextUtteranceMarginMs },
  { activityId: 'voice_reaction', path: 'windows.earlySuspectMs', kind: 'judgment', label: '예기 의심 시간', unit: 'ms', default: voice.windows.earlySuspectMs },
  { activityId: 'voice_reaction', path: 'windows.duplicatePressMs', kind: 'judgment', label: '중복 입력 간격', unit: 'ms', default: voice.windows.duplicatePressMs },
  { activityId: 'song_word', path: 'windows.hitEndMs', kind: 'judgment', label: 'HIT 창 끝', unit: 'ms', default: song.windows.hitEndMs },
  { activityId: 'song_word', path: 'windows.lateToleranceMs', kind: 'progress', label: 'LAT 허용(HIT 뒤 추가)', unit: 'ms', default: song.windows.lateToleranceMs },
  { activityId: 'song_word', path: 'windows.nextTargetMarginMs', kind: 'judgment', label: '다음 목표 앞 여유', unit: 'ms', default: song.windows.nextTargetMarginMs },
  { activityId: 'recall_answer', path: 'answerWindowS', kind: 'progress', label: '답변 제한 시간', unit: 's', default: recallSettings.answerWindowS },
  { activityId: 'listening_in_noise', path: 'answerWindowS', kind: 'progress', label: '답변 제한 시간', unit: 's', default: linSettings.answerWindowS },
]);

export const thresholdKey = (t) => `${t.activityId}/${t.path}`;
export const THRESHOLD_KINDS = Object.freeze({ judgment: '판정 기준 (저장된 기록에도 다시 적용)', progress: '진행 설정 (새 세션부터 적용)' });
export const thresholdsOfKind = (kind) => THRESHOLD_CATALOG.filter((t) => t.kind === kind);

/** Overrides of one activity as { path: number } (null / missing = default). */
export const overridesOf = (settings, activityId) => settings?.tagThresholds?.[activityId] ?? {};

function setPath(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) { cur[parts[i]] = Array.isArray(cur[parts[i]]) ? [...cur[parts[i]]] : { ...(cur[parts[i]] ?? {}) }; cur = cur[parts[i]]; }
  cur[parts[parts.length - 1]] = value;
}

/** A copy of an activity's settings with the designer's numeric overrides laid over it (blank = default). */
export function applyThresholds(activityId, settings, designer) {
  const over = overridesOf(designer, activityId);
  const keys = Object.keys(over).filter((p) => typeof over[p] === 'number' && Number.isFinite(over[p]));
  if (keys.length === 0) return settings;
  const out = JSON.parse(JSON.stringify(settings));
  for (const path of keys) setPath(out, path, over[path]);
  if (out.judgementWindows) for (const w of ['cor', 'lat']) if (out.judgementWindows[w]) out.judgementWindows[w].isSet = out.judgementWindows[w].startMs !== null && out.judgementWindows[w].endMs !== null;
  return out;
}

/**
 * Settings for RE-TAGGING a stored record: the record's own settings (what ran) with every 'judgment' threshold of the activity set to the ACTIVE value =
 * the designer's override, else the config default. 'progress' values stay as recorded (they decided what could be recorded).
 * Song word: a bigger HIT window can only look at presses that were captured, so HIT + late tolerance never goes past the recorded capture end.
 */
export function judgmentSettings(activityId, recordSettings, designer) {
  const out = JSON.parse(JSON.stringify(recordSettings ?? {}));
  const over = overridesOf(designer, activityId);
  for (const t of THRESHOLD_CATALOG) {
    if (t.activityId !== activityId || t.kind !== 'judgment') continue;
    const o = over[t.path];
    setPath(out, t.path, typeof o === 'number' && Number.isFinite(o) ? o : t.default);
  }
  if (out.judgementWindows) for (const w of ['cor', 'lat']) if (out.judgementWindows[w]) out.judgementWindows[w].isSet = out.judgementWindows[w].startMs !== null && out.judgementWindows[w].endMs !== null;
  const rec = recordSettings?.windows;
  if (activityId === 'song_word' && out.windows && rec) {
    const capture = rec.hitEndMs + rec.lateToleranceMs;
    out.windows.lateToleranceMs = Math.max(0, Math.min(rec.lateToleranceMs, capture - out.windows.hitEndMs));
  }
  return out;
}
