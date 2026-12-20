// RE-TAGGING (step 11): the agreed principle is "store raw data only; changing any rule re-scores everything". The tags that were stored with a record at
// recording time (data.units[].tags) are kept untouched as "tagsAtRecording" for audit; they are NEVER used for scoring. Scoring uses the tags that are
// DERIVED here from the stored raw events (key presses with timestamps, sound onsets, window boundaries of the block, transcripts) with the ACTIVE thresholds:
// the designer's overrides of the 'judgment' group, else the config defaults (src/designer/thresholds.js).
//
// Each activity already has a pure re-derivation from raw (rescoreUnits in src/activities/<activity>/activity.js, built on its pure tagging function and
// tested to equal the live units). retagRecord only gives it the active judgment thresholds.
// A record that lacks the raw data (older or hand-made) cannot be re-tagged: its stored tags are used and it is marked (canRetag: false, reason).
import { rescoreUnits as dictation } from '../activities/dictation/activity.js';
import { rescoreUnits as instructionKey } from '../activities/instructionKey/activity.js';
import { rescoreUnits as cheongbaek } from '../activities/cheongbaekFlags/activity.js';
import { rescoreUnits as shape } from '../activities/shapeDirectionSwitch/activity.js';
import { rescoreUnits as voice } from '../activities/voiceReaction/activity.js';
import { rescoreUnits as song } from '../activities/songWord/activity.js';
import { rescoreUnits as recall } from '../activities/recallAnswer/activity.js';
import { rescoreUnits as listening } from '../activities/listeningInNoise/activity.js';
import { getActiveDesigner } from './active.js';
import { judgmentSettings } from './thresholds.js';

export const RETAGGERS = Object.freeze({
  instruction_key: instructionKey, cheongbaek_flags: cheongbaek, shape_direction_switch: shape, voice_reaction: voice, song_word: song,
  recall_answer: recall, listening_in_noise: listening, dictation,
});

export const CANNOT_RETAG_TEXT = '기록 당시 태그 그대로 (원자료가 없어 다시 태깅할 수 없어요)';
const REASON_TEXT = { no_raw: '이 기록에는 원자료(raw)가 없어요', no_settings: '이 기록에는 당시 설정이 없어요', no_activity: '알 수 없는 활동이에요', unit_mismatch: '다시 만든 단위가 저장된 단위와 맞지 않아요', error: '다시 태깅하다 오류가 났어요' };
export const reasonText = (r) => REASON_TEXT[r] ?? r;

const sameTags = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/**
 * @param {object} record  a stored session record (data.units, data.raw, data.presented, data.settings)
 * @param {object|null} [designer]  designer settings (default: the ACTIVE ones)
 * @returns {{ units: Array, canRetag: boolean, reason: string|null, audit: Array<{id, tagsAtRecording, tags, changed}>, changedCount: number }}
 *   units = what scoring must use (re-derived when possible, else the stored ones); audit = per unit, tags at recording vs the tags used now.
 */
export function retagRecord(record, designer = getActiveDesigner()) {
  const stored = record?.data?.units ?? [];
  const fallback = (reason) => ({ units: stored, canRetag: false, reason, audit: stored.map((u) => ({ id: u.id, tagsAtRecording: [...(u.tags ?? [])], tags: [...(u.tags ?? [])], changed: false })), changedCount: 0 });
  const fn = RETAGGERS[record?.activityId];
  if (!fn) return fallback('no_activity');
  if (!Array.isArray(record.data?.raw) || !Array.isArray(record.data?.presented)) return fallback('no_raw');
  if (!record.data.settings || typeof record.data.settings !== 'object') return fallback('no_settings');
  let units;
  try {
    units = fn({ ...record, data: { ...record.data, settings: judgmentSettings(record.activityId, record.data.settings, designer) } });
  } catch { return fallback('error'); }
  const byId = new Map(stored.map((u) => [u.id, u]));
  if (units.length !== stored.length || units.some((u) => !byId.has(u.id))) return fallback('unit_mismatch');
  const audit = units.map((u) => { const before = byId.get(u.id).tags ?? []; return { id: u.id, tagsAtRecording: [...before], tags: [...u.tags], changed: !sameTags(before, u.tags) }; });
  return { units, canRetag: true, reason: null, audit, changedCount: audit.filter((a) => a.changed).length };
}

/** The units every score must be computed from (re-derived with the active thresholds when the record allows it). */
export const unitsForScoring = (record, designer = getActiveDesigner()) => retagRecord(record, designer).units;
