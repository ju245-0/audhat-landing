// 기억하고 답변하기 채점. legacy_python/activities/recall_answer/{normalization,scoring,schema}.py 를 옮긴 것(규칙은 바꾸지 않았다).
// 소음 속 듣기(listeningInNoise.js)가 이 채점을 그대로 불러 쓰기 때문에 함께 옮겼다.
//
// 데이터 모양(문제은행 JSON 그대로):
//   question = { units: [{ unit_id, canonical, accepted: [], pending_accepted: [] }], confusables: [], input_error_candidates: [], difficulty_metadata: {} }
//   story    = { info_units: [{ forms: [] }], difficulty_metadata: {} }
//
// 파이썬과 다를 수 있는 아주 드문 경우(실제 답변에는 거의 나오지 않는다): 공백 판정에서 파이썬은 \x1c~\x1f 같은 제어 문자도
// 공백으로 보지만 JS는 아니다. \d 는 JS에서 ASCII 숫자(0-9)만 뜻한다(파이썬은 전각 숫자 등도 포함).
import constants from '../../config/activity_scoring.json';
import { cpLen, levenshtein } from './util.js';

const C = constants.recall_answer;

export const SCORING_VERSION = C.scoring_version;
const TRAILING_PUNCT = /[.,!?~]+$/;
const NUMBER_LINK = /(?<=\d)\s*(?:다시|의)\s*(?=\d)/g; // '3다시2', '3의 2' -> '3-2'

/** 답을 비교용으로 맞춘다: 앞뒤 공백 제거 → 유니코드 NFC → 숫자 사이 '다시/의'를 '-'로 → 모든 공백 제거 → 소문자 → 끝의 문장부호 제거 */
export function normalizeAnswer(text) {
  let n = text.trim().normalize('NFC');
  n = n.replace(NUMBER_LINK, '-');
  n = n.replace(/\s+/g, '').toLowerCase();
  return n.replace(TRAILING_PUNCT, '');
}

export function normalizeResponseUnits(responseText, requiredUnitCount) {
  if (requiredUnitCount < 1) throw new Error('required_unit_count must be positive');
  if (requiredUnitCount === 1) return [normalizeAnswer(responseText)];
  return responseText.split(',').map(normalizeAnswer);
}

// 오류 유형 우선순위(앞쪽일수록 우선)
export const ERROR_PRIORITY = [
  'pending_synonym',
  'pre_change', // 바뀌기 전 값으로 답함
  'cross_info', // 같은 지문의 다른 정보로 답함
  'mentioned_other',
  'listening_confusion_candidate',
  'input_error_candidate',
  'spelling_similar_unclassified',
  'not_mentioned',
];

function result(raw, responseUnits, matchedUnits, wrongUnitTypes, extraUnits, status, errorType, score, containsUsed = false) {
  return {
    response_text_raw: raw, response_units: responseUnits, matched_units: matchedUnits, wrong_unit_types: wrongUnitTypes, extra_units: extraUnits,
    status, error_type: errorType, score, needs_review: containsUsed, review_flags: containsUsed ? [C.contains_match_flag] : [],
  };
}

/** 은행에 적힌 정답·오류 후보만 써서 채점한다. */
export function scoreResponse(question, story, responseTextRaw, { autoSubmitted = false } = {}) {
  const responseUnits = normalizeResponseUnits(responseTextRaw, question.units.length);
  const dontKnow = new Set(C.dont_know_answers.map(normalizeAnswer));

  if (autoSubmitted && !normalizeAnswer(responseTextRaw)) {
    return result(responseTextRaw, responseUnits, [], [], [], 'timeout', null, C.error_score);
  }
  if (dontKnow.has(normalizeAnswer(responseTextRaw))) {
    return result(responseTextRaw, responseUnits, [], [], [], 'dont_know', null, C.error_score);
  }

  const [matchedIds, unmatchedResponses, containsUsed] = matchAnswerUnits(question.units, responseUnits);
  if (matchedIds.length === question.units.length) {
    return result(responseTextRaw, responseUnits, matchedIds, [], unmatchedResponses, 'correct', null, C.correct_score, containsUsed);
  }

  const wrongCount = Math.max(1, question.units.length - matchedIds.length);
  const wrongResponses = unmatchedResponses.slice(0, wrongCount);
  const extraUnits = unmatchedResponses.slice(wrongCount);
  const wrongUnitTypes = wrongResponses.map((r) => classifyWrongResponse(r, question, story));
  // 파이썬 min(..., key=ERROR_PRIORITY.index): 가장 앞선 우선순위, 같으면 먼저 나온 것
  let errorType = 'not_mentioned';
  let best = Infinity;
  for (const w of wrongUnitTypes) {
    const rank = ERROR_PRIORITY.indexOf(w);
    if (rank < best) { best = rank; errorType = w; }
  }
  if (question.units.length === 2 && matchedIds.length === 1) {
    return result(responseTextRaw, responseUnits, matchedIds, wrongUnitTypes, extraUnits, 'partial', errorType, C.partial_score, containsUsed);
  }
  return result(responseTextRaw, responseUnits, matchedIds, wrongUnitTypes, extraUnits, 'incorrect', errorType, C.error_score, containsUsed);
}

function matchAnswerUnits(units, responses) {
  const normalizedAccepted = units.map((unit) => new Set([...unit.accepted.map(normalizeAnswer), normalizeAnswer(unit.canonical)]));
  const responseToUnit = new Map();

  function assign(unitIndex, visited) {
    for (let responseIndex = 0; responseIndex < responses.length; responseIndex++) {
      if (visited.has(responseIndex) || !normalizedAccepted[unitIndex].has(responses[responseIndex])) continue;
      visited.add(responseIndex);
      const currentUnit = responseToUnit.get(responseIndex);
      if (currentUnit === undefined || assign(currentUnit, visited)) {
        responseToUnit.set(responseIndex, unitIndex);
        return true;
      }
    }
    return false;
  }
  for (let unitIndex = 0; unitIndex < units.length; unitIndex++) assign(unitIndex, new Set());

  // 정확 일치가 항상 우선. 남은 응답/단위에 대해서만 포함 일치를 시도한다.
  let containsUsed = false;
  if (C.contains_match_enabled) {
    responses.forEach((response, responseIndex) => {
      if (responseToUnit.has(responseIndex)) return;
      const hits = [];
      normalizedAccepted.forEach((accepted, unitIndex) => {
        if ([...accepted].some((cand) => cpLen(cand) >= C.contains_match_min_len && response.includes(cand))) hits.push(unitIndex);
      });
      // 한 응답이 필수 단위 2개와 동시에 포함 일치하면 포함 판정을 쓰지 않는다.
      if (hits.length !== 1 || [...responseToUnit.values()].includes(hits[0])) return;
      responseToUnit.set(responseIndex, hits[0]);
      containsUsed = true;
    });
  }

  const matchedIds = [...responseToUnit.values()].sort((a, b) => a - b).map((index) => units[index].unit_id);
  const matchedResponseIndices = new Set(responseToUnit.keys());
  const unmatchedResponses = responses.filter((_, index) => !matchedResponseIndices.has(index));
  return [matchedIds, unmatchedResponses, containsUsed];
}

function classifyWrongResponse(response, question, story) {
  const pending = new Set(question.units.flatMap((unit) => unit.pending_accepted || []).map(normalizeAnswer)); // 생략되면 빈 목록(파이썬 기본값)
  if (pending.has(response)) return 'pending_synonym';

  const preChange = new Set((question.difficulty_metadata?.pre_change_accepted || []).map(normalizeAnswer));
  if (preChange.has(response)) return 'pre_change'; // 바뀐 정보의 바뀌기 전 값(질문마다 저장되어 있다)

  const otherStoryInformation = new Set(story.info_units.flatMap((u) => u.forms).map(normalizeAnswer));
  if (otherStoryInformation.has(response)) return story.difficulty_metadata?.v2 ? 'cross_info' : 'mentioned_other';

  // 헷갈리기 쉬운 소리는 오류 후보로만 쓰고 정답에는 더하지 않는다.
  if (new Set((question.confusables || []).map(normalizeAnswer)).has(response)) return 'listening_confusion_candidate';

  const inputErrorCandidates = (question.input_error_candidates || []).map(normalizeAnswer);
  if (inputErrorCandidates.some((cand) => levenshtein(response, cand) <= C.input_error_max_dist)) return 'input_error_candidate';

  const acceptedCandidates = new Set(question.units.flatMap((unit) => [unit.canonical, ...unit.accepted]).map(normalizeAnswer));
  for (const candidate of acceptedCandidates) {
    const distance = levenshtein(response, candidate);
    const ratio = distance / Math.max(cpLen(response), cpLen(candidate), 1);
    if (distance > 0 && distance <= C.spelling_similar_max_dist && ratio <= C.spelling_similar_max_ratio) return 'spelling_similar_unclassified';
  }
  return 'not_mentioned';
}
