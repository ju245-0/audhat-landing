// 개별 설계(참가자별 활동 선택)의 순수 부분. 선택은 "후보 풀을 줄이는 필터"일 뿐이고, 배정 엔진(allocation.js)은 그대로다.
//   plan document: { schemaVersion: 1, activities: [활동ID…], rule: 'none' | 'difficulty', note }   (서버가 planVersion·savedAt 을 붙여 버전으로 저장)
// 선택 규칙 'difficulty' (계획 B4 권장): 같은 주 요소(활동–요소 연결에서 가장 큰 주요 요소 5개 중 하나)를 쓰는 활동 묶음에서
//   시작 기간(startupDays) 동안은 (가) 가장 쉬운 활동부터, 이후는 (다) 난이도 순서대로 날마다 돌려 가며 한 개만 후보로 남긴다.
//   묶음에 난이도가 미정인 활동이 하나라도 있으면 그 묶음은 규칙을 적용하지 않는다(기존 동작: 모두 후보).
import { ACTIVITY_IDS } from './dictionary.js';
import { MAIN_ELEMENT_IDS } from './allocation.js';
import { difficultyOf } from './difficulty.js';

export const PLAN_SCHEMA_VERSION = 1;
export const PLAN_RULES = Object.freeze(['none', 'difficulty']);
export const PLAN_RULE_LABEL = Object.freeze({ none: '규칙 없음 (고른 활동 모두 후보)', difficulty: '난이도 규칙 (같은 요소 묶음에서 시작 기간은 쉬운 것부터, 이후 돌려 가며)' });
export const PLAN_NOTE_MAX = 200;

/** { errors, document } — document is the cleaned plan (known keys only) when there are no errors. */
export function validatePlan(doc) {
  const errors = [];
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return { errors: ['개별 선택 문서가 객체가 아니에요'], document: null };
  if (doc.schemaVersion !== PLAN_SCHEMA_VERSION) errors.push(`schemaVersion ${doc.schemaVersion}: 이 앱은 ${PLAN_SCHEMA_VERSION}만 읽어요`);
  if (!Array.isArray(doc.activities)) errors.push('activities는 활동 ID 목록이어야 해요');
  else {
    if (doc.activities.length === 0) errors.push('활동을 하나 이상 골라 주세요');
    for (const a of doc.activities) if (!ACTIVITY_IDS.includes(a)) errors.push(`activities: 알 수 없는 활동 "${String(a).slice(0, 40)}"이에요`);
    if (new Set(doc.activities).size !== doc.activities.length) errors.push('activities: 같은 활동이 두 번 들어 있어요');
  }
  if (doc.rule !== undefined && !PLAN_RULES.includes(doc.rule)) errors.push(`rule: ${PLAN_RULES.join(' / ')} 중 하나여야 해요`);
  if (doc.note !== undefined && (typeof doc.note !== 'string' || doc.note.length > PLAN_NOTE_MAX)) errors.push(`note는 ${PLAN_NOTE_MAX}자 이하의 글이어야 해요`);
  if (errors.length) return { errors, document: null };
  return { errors, document: { schemaVersion: PLAN_SCHEMA_VERSION, activities: ACTIVITY_IDS.filter((a) => doc.activities.includes(a)), rule: doc.rule ?? 'none', note: doc.note ?? '' } };
}

/** The main element of an activity = the largest link weight among the five main elements (the first one on a tie). null when no link is a number above 0. */
export function mainElementOf(settings, activityId) {
  const links = settings?.activityElementLinks?.[activityId];
  let best = null; let bestW = 0;
  for (const e of MAIN_ELEMENT_IDS) { const w = links?.[e]; if (typeof w === 'number' && w > bestW) { best = e; bestW = w; } }
  return best;
}
/** { elementId: [activityIds in the given order] } for the activities that have a main element; the rest are not in any group. */
export function elementGroups(settings, activityIds) {
  const groups = {};
  for (const a of activityIds) { const e = mainElementOf(settings, a); if (e) (groups[e] ??= []).push(a); }
  return groups;
}

/** The one activity the rule keeps from a group on a day: easiest first while dayIndex <= startupDays, then around the difficulty order. null when the rule does not apply (any difficulty unset, or fewer than 2). */
export function difficultyPick(group, settings, { dayIndex = 1, startupDays = 0 } = {}) {
  if (group.length < 2) return null;
  const withD = group.map((a, i) => ({ a, i, d: difficultyOf(settings, a) }));
  if (withD.some((x) => x.d === null)) return null;
  const order = withD.sort((x, y) => (x.d - y.d) || (x.i - y.i)).map((x) => x.a);
  if (dayIndex <= startupDays) return order[0];
  return order[(((dayIndex - startupDays - 1) % order.length) + order.length) % order.length];
}

/**
 * The candidate pool for one day. No plan = the pool as it is (today's behavior). A plan keeps its activities (in pool order); an empty result falls back to the whole pool.
 * With rule 'difficulty' each element group of the kept activities is reduced to one. `ignore` (a schedule day of mode "all", the first day) skips the plan.
 */
export function poolWithPlan(pool, plan, settings, { dayIndex = 1, startupDays = 0, ignore = false } = {}) {
  if (!plan || ignore) return [...pool];
  let kept = pool.filter((a) => plan.activities?.includes(a));
  if (kept.length === 0) return [...pool];
  if (plan.rule === 'difficulty') {
    const groups = elementGroups(settings, kept); const drop = new Set();
    for (const members of Object.values(groups)) {
      const pick = difficultyPick(members, settings, { dayIndex, startupDays });
      if (pick) for (const m of members) if (m !== pick) drop.add(m);
    }
    kept = kept.filter((a) => !drop.has(a));
  }
  return kept;
}
