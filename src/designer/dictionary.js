// Designer mode (설계자 모드): what the designer can put weights on. Pure data, no DOM, no storage.
// The tag dictionary lists, per activity, which tags its tagging module can produce (read from src/activities/*/tagging.js; PROVISIONAL like the mappings).
import { ACTIVITY_IDS, ELEMENTS } from '../scoring_v3/constants.js';
import elementNames from '../config/elementNames.json';

export const SCHEMA_VERSION = 1;
export const TRIAL_COUNT_COLUMN = 'trial_count';

/** correct tags share ONE weight (the "correct" row); error tags have one row each; aux tags never change a score. */
export const TAG_DICTIONARY = Object.freeze({
  instruction_key: { correct: ['COR', 'CRJ'], errors: ['WRG', 'COM', 'LAT', 'SHT', 'INS'], aux: ['ADI'] },
  cheongbaek_flags: { correct: ['COR', 'CRJ'], errors: ['OMI', 'COM', 'LAT', 'FLG', 'DIR', 'FLD', 'ORD', 'SHT'], aux: ['MUL', 'ADI', 'CRY'] },
  shape_direction_switch: { correct: ['COR'], errors: ['OMI', 'WRG', 'LAT', 'ANT:PREP', 'ANT:POST', 'SWF', 'RMF'], aux: ['MUL'] },
  voice_reaction: { correct: ['HIT', 'CRJ'], errors: ['OMI', 'WRG', 'COM', 'LAT'], aux: ['MUL', 'ADI'] },
  song_word: { correct: ['HIT'], errors: ['OMI', 'LAT'], aux: ['MUL', 'ADI'] },
  recall_answer: { correct: ['COR'], errors: ['WRG', 'OMI', 'NRS'], aux: ['INP'] },
  listening_in_noise: { correct: ['COR'], errors: ['WRG', 'OMI', 'NRS'], aux: ['INP'] },
  dictation: { correct: ['COR'], errors: ['OMI', 'WRG', 'COM', 'ORD', 'NRS'], aux: [] },
});

export const ACTIVITY_NAMES = Object.freeze({
  instruction_key: '지시키 누르기', cheongbaek_flags: '청기백기', shape_direction_switch: '모양 방향 바꾸기', voice_reaction: '목소리 반응하기', song_word: '노래 속 단어 찾기',
  recall_answer: '기억하고 답변하기', listening_in_noise: '소음 속 듣기', dictation: '받아 말하기',
});

/** Every tag an activity can produce, in the order correct, errors, aux. */
export const tagsOf = (activityId) => { const d = TAG_DICTIONARY[activityId]; return d ? [...d.correct, ...d.errors, ...d.aux] : []; };

/** The correct row key and the error rows of the activity score table. */
export const CORRECT_ROW = 'correct';
export const scoreRows = (activityId) => [CORRECT_ROW, ...(TAG_DICTIONARY[activityId]?.errors ?? [])];

/** Element ids in display order, with the UI name (the longer name of constructs.json, via elementNames.json). */
export const ELEMENT_LIST = Object.freeze(ELEMENTS.map(({ id }) => ({ id, name: elementNames.elements[id].constructs_json, shortName: elementNames.elements[id].scoring_v3 })));
export const ELEMENT_IDS = Object.freeze(ELEMENT_LIST.map((e) => e.id));
export const elementName = (id) => ELEMENT_LIST.find((e) => e.id === id)?.name ?? id;
export const VALUE_TYPES = Object.freeze(['count', 'rate', 'time_ms', 'other']);
// Row definitions of the ①→② menu besides the weighted map (type count / rate / time_ms / other):
//   unit_ratio:<mode>  a per-unit ratio (count of units / count of units); the row's tag cells say which tags are in the set (a cell above 0 = in the set), the
//                      mode is any | none | all. The numerator side and the denominator side each have their own mode (the select of the num / den table).
//   time:<fn>          a time value (kind time_ms) = mean | median | sd of rt_ms over the valid units; no tag cells.
export const UNIT_RATIO_MODES = Object.freeze(['any', 'none', 'all']);
export const TIME_FNS = Object.freeze(['mean', 'median', 'sd']);
export const DEFINITION_OPTIONS = Object.freeze([...VALUE_TYPES, ...UNIT_RATIO_MODES.map((m) => `unit_ratio:${m}`), ...TIME_FNS.map((f) => `time:${f}`)]);
/** Activities whose answers can come by speech: their rt_ms (when present) is approximate. */
export const APPROX_TIME_ACTIVITIES = Object.freeze(['recall_answer', 'listening_in_noise', 'dictation']);
/** The element that may read time values (and only time values). */
export const TIME_ELEMENT_ID = 'processing_speed';
export const DIRECTIONS = Object.freeze(['higher', 'lower']);
export { ACTIVITY_IDS };
