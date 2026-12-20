// 활동 난이도(활동 전체): 설정 문서의 선택 키 `activityDifficulty: { [활동ID]: 1~5 | null }`. 설정 버전 안에 있어서 버전으로 기록된다.
// 척도(설계자가 입력하는 활동 자체의 상대적 어려움, 참가자 수준이 아님): 1 = 대부분 쉽게 끝낼 수 있음 / 2 = 쉬운 편 / 3 = 보통 / 4 = 어려운 편 / 5 = 집중이 많이 필요하고 오류가 잦은 편.
// 활동 내부의 레벨 1~5와는 다른 개념이다. 키가 없거나 빈칸(null) = 미정(중립). 값은 점수 계산에 쓰이지 않고, 개별 선택 규칙에서만 쓰인다. 기본값은 만들지 않는다(모두 미정).
import { ACTIVITY_IDS } from '../scoring_v3/constants.js';

export const DIFFICULTY_MIN = 1;
export const DIFFICULTY_MAX = 5;
export const DIFFICULTY_SCALE = Object.freeze({ 1: '대부분 쉽게 끝낼 수 있음', 2: '쉬운 편', 3: '보통', 4: '어려운 편', 5: '집중이 많이 필요하고 오류가 잦은 편' });
const oneDecimal = (n) => Math.abs(n * 10 - Math.round(n * 10)) < 1e-9;
export const isDifficulty = (v) => typeof v === 'number' && Number.isFinite(v) && v >= DIFFICULTY_MIN && v <= DIFFICULTY_MAX && oneDecimal(v);

/** The difficulty of one activity, or null (미정). */
export const difficultyOf = (settings, activityId) => { const v = settings?.activityDifficulty?.[activityId]; return isDifficulty(v) ? v : null; };

/** Errors of an `activityDifficulty` block ([] = ok). */
export function validateActivityDifficulty(v) {
  if (v === undefined) return [];
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return ['activityDifficulty는 { 활동ID: 1~5 숫자 또는 빈칸 } 모양이어야 해요'];
  const errors = [];
  for (const [a, val] of Object.entries(v)) {
    if (!ACTIVITY_IDS.includes(a)) errors.push(`activityDifficulty.${a}: 알 수 없는 활동이에요`);
    else if (val !== null && !isDifficulty(val)) errors.push(`activityDifficulty.${a}: 1~5 숫자(소수 한 자리까지) 또는 빈칸이어야 해요`);
  }
  return errors;
}
