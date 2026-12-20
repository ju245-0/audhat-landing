// 소음 속 듣기 답변 채점. legacy_python/activities/listening_in_noise/scoring.py 를 옮긴 것(규칙은 바꾸지 않았다).
// 기억하고 답변하기의 채점(정규화, 허용 답 목록, 시간 제한)을 그대로 쓰고, v2 오류 유형 2개를 덧붙인다.
//
// - pre_change: 바뀌기 전 값으로 답함(질문의 difficulty_metadata.pre_change_accepted 에 저장된 값).
// - cross_info: 같은 지문의 다른 정보로 답함(기억하고 답변하기의 mentioned_other 를 v2 이름으로 바꾼 것).
// - 번호처럼 '3-2' 꼴 답은 '3다시2', '3의 2'를 하이픈으로 바꿔 비교한다(음성 인식이 이렇게 받아 적는다).
//
// 지문·소음 합성(mixer)과 문제은행 읽기는 이 파일의 일이 아니다(활동 구현 단계에서 옮긴다).
import constants from '../../config/activity_scoring.json';
import { normalizeAnswer, scoreResponse } from './recallAnswer.js';

export const SCORING_VERSION = constants.listening_in_noise.scoring_version;
const HYPHEN = /(?<=\d)\s*(?:다시|의|-)\s*(?=\d)/g;

/** '3 다시 2', '3의 2' → '3-2'. 숫자 사이의 '다시/의'만 바꾼다. */
export const normalizeNumberAnswer = (text) => text.replace(HYPHEN, '-');

function core(question, story, responseText, autoSubmitted) {
  const cleaned = normalizeNumberAnswer(responseText);
  // 허용 답도 같은 규칙으로 맞춘 사본으로 비교한다(문제은행 원본은 건드리지 않는다)
  const q = structuredClone(question);
  for (const unit of q.units) {
    unit.accepted = unit.accepted.map(normalizeNumberAnswer);
    unit.canonical = normalizeNumberAnswer(unit.canonical);
  }
  const res = scoreResponse(q, story, cleaned, { autoSubmitted });
  let errorType = res.error_type;
  if (res.status === 'incorrect' || res.status === 'partial') {
    const pre = new Set((question.difficulty_metadata?.pre_change_accepted || []).map((a) => normalizeAnswer(normalizeNumberAnswer(a))));
    if (res.response_units.some((u) => pre.has(u))) errorType = 'pre_change';
    else if (errorType === 'mentioned_other') errorType = 'cross_info';
  }
  return [res, errorType];
}

/** 채점 결과. error_type 은 v2 이름(pre_change, cross_info)을 쓴다. */
export function scoreAnswer(question, story, responseText, { autoSubmitted = false } = {}) {
  const [res, errorType] = core(question, story, responseText, autoSubmitted);
  return {
    status: res.status, error_type: errorType, score: res.score, response_text_raw: responseText, response_units: res.response_units,
    matched_units: res.matched_units, extra_units: res.extra_units, needs_review: res.needs_review,
    has_change: Boolean(question.difficulty_metadata?.has_change), scoring_version: SCORING_VERSION,
  };
}
