// Shared constants for the v3 scoring pipeline (pure data, no logic).
//
// Pipeline (decided 2026-11-18):
//   (1) raw data: judgment units with tags + measured values
//   (2) per-activity calculated values ("values"), made from tags through a 0/1 map + weights
//   (3) three INDEPENDENT branches from the values: indicators, elements, activity score
//   (5) time aggregation over a selectable period
// There is no indicator x element map any more.

// ---- tags --------------------------------------------------------------------------------------------
// Every judgment unit has exactly one of: a correct tag, or one-or-more error tags (error reasons may overlap).
// Auxiliary tags are extra information; they never decide correct/error.
export const CORRECT_TAGS = Object.freeze(['HIT', 'COR', 'CRJ']);
// SHT (fewer presses than required) and INS (more presses than required) were added for the instruction-key judgment (step 5).
// RMF (rule maintenance failure: pressed a key of the other rule although no switch cue was given) keeps its legacy Python name (step 5 part 2).
export const ERROR_TAGS = Object.freeze(['OMI', 'WRG', 'COM', 'LAT', 'ANT', 'NRS', 'SWF', 'FLG', 'DIR', 'FLD', 'NEG', 'ORD', 'SHT', 'INS', 'RMF']);
export const AUXILIARY_TAGS = Object.freeze(['MUL', 'ADI', 'INP', 'CRY']);
// Only ANT has sub types (ANT:PREP, ANT:POST). A bare ANT is also accepted.
export const TAG_SUBTYPES = Object.freeze({ ANT: Object.freeze(['PREP', 'POST']) });

// ---- elements (요소) ---------------------------------------------------------------------------------
// 5 main elements + 1 auxiliary element (보조 요소), all under 청각적 주의력.
// NOTE: names follow the 2026-11-18 brief; src/config/constructs.json uses the longer names (…주의력 / …억제력 / …작업기억력) and the tier word
// "supporting" for what is called "auxiliary" here. Same ids. src/config/elementNames.json maps them (step 8); see undecided.js 'element_names'.
export const ELEMENTS = Object.freeze([
  Object.freeze({ id: 'selective', name: '청각적 선택적 주의', tier: 'main' }),
  Object.freeze({ id: 'sustained', name: '청각적 지속적 주의', tier: 'main' }),
  Object.freeze({ id: 'switching', name: '청각적 전환 주의', tier: 'main' }),
  Object.freeze({ id: 'inhibition', name: '청각 기반 억제', tier: 'main' }),
  Object.freeze({ id: 'working_memory', name: '청각적 작업기억', tier: 'main' }),
  Object.freeze({ id: 'processing_speed', name: '정보처리속도', tier: 'auxiliary' }),
]);
export const ELEMENT_IDS = Object.freeze(ELEMENTS.map((e) => e.id));

// Labels attached to working-memory indicators. They carry no score.
export const WM_LABELS = Object.freeze([
  Object.freeze({ id: 'phonological_loop', name: '음운 루프' }),
  Object.freeze({ id: 'episodic_buffer', name: '일화적 완충기' }),
  Object.freeze({ id: 'central_executive', name: '중앙집행기' }),
]);

// Same ids as src/activities.js (a test keeps them equal).
export const ACTIVITY_IDS = Object.freeze([
  'instruction_key', 'cheongbaek_flags', 'shape_direction_switch', 'voice_reaction',
  'song_word', 'recall_answer', 'listening_in_noise', 'dictation',
]);

// ---- statuses ----------------------------------------------------------------------------------------
export const STATUS = Object.freeze({
  OK: 'ok',
  INSUFFICIENT: 'insufficient', // 자료 부족: data is missing (e.g. the denominator is 0)
  UNSET: 'unset', // 가중치 미설정: nothing is connected or every needed weight is 0
  UNDECIDED: 'undecided', // 미정: the definition is not decided yet (typed stub)
  INVALID: 'invalid', // 가중치 오류: the entered weights break a rule (e.g. an error tag weighs more than the correct tag)
});
export const STATUS_LABEL_KO = Object.freeze({
  ok: '정상', insufficient: '자료 부족', unset: '가중치 미설정', undecided: '미정', invalid: '가중치 오류',
});

// ---- ② values ----------------------------------------------------------------------------------------
export const VALUE_TYPES = Object.freeze(['count', 'rate', 'time_ms', 'other']); // rate = fraction 0..1 (not percent)
export const VALUE_KINDS = Object.freeze(['map', 'aggregate', 'difference', 'stub', 'unit_ratio']);
export const AGGREGATE_FUNCTIONS = Object.freeze(['mean', 'median', 'sd']); // defined by code, outside the weight map
export const STUB_IDS = Object.freeze(['dprime', 'beta', 'pcot', 'switch_cost_accuracy']); // UNDECIDED definitions
export const TRIAL_COUNT_ID = 'trial_count'; // built-in value: number of valid judgment units

// ---- settings ----------------------------------------------------------------------------------------
// Several error tags on one unit (activity score): 'sum' = add every deduction (cumulative, default, PROVISIONAL).
// 'min' / 'max' / 'mean' are optional alternatives (deduct once, using the lowest / highest / mean tag weight); off by default, PROVISIONAL.
export const OVERLAP_RULES = Object.freeze(['sum', 'min', 'max', 'mean']);
export const MISSING_POLICIES = Object.freeze(['insufficient', 'skip']);
export const DEFAULT_SETTINGS = Object.freeze({
  missingValue: 'insufficient', // a connected item (weight > 0) has no value: whole result is "insufficient" ('skip' = leave it out and renormalize)
  overlapRule: 'sum', // [PROVISIONAL] cumulative deductions when error tags overlap on one unit
  activityScoreUnitFloor: false, // [PROVISIONAL] true = one unit can lose at most the correct-tag weight (unit score >= 0)
  rtElementId: null, // [UNDECIDED] which element receives RT-type (time_ms) values; null = not decided
  utcOffsetMinutes: 540, // day boundaries for periods: Korea time (UTC+9)
});
export const UNIT_RATIO_MODES = Object.freeze(['all', 'any', 'none']); // predicate of a unit_ratio value: every unit | has any listed tag | has none of the listed tags
