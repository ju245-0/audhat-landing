// 지표 정규화: 서로 다른 단위(%, ms, 횟수)의 지표를 활동 안에서 0~100으로 바꾸고 '높을수록 좋게' 방향을 맞춘다.
// legacy_python/core/constructs/normalize.py 를 옮긴 것(규칙은 바꾸지 않았다). 설정은 src/config/normalization.json.
import { normalization as defaultNormalization } from '../config.js';

const nonEmpty = (o) => (o && Object.keys(o).length > 0 ? o : null); // 파이썬에서 빈 dict는 거짓이다

/** 규칙 찾기: 활동+지표 → 지표 → 단위 순서. 없으면 null. */
export function ruleFor(activityId, indicatorId, unit, cfg = defaultNormalization) {
  return (
    nonEmpty(cfg.by_activity_indicator?.[`${activityId}/${indicatorId}`]) ||
    nonEmpty(cfg.by_indicator?.[indicatorId]) ||
    nonEmpty(cfg.by_unit?.[unit]) ||
    null
  );
}

/**
 * 한 지표값을 0~100으로(높을수록 좋음). 값이 없거나(null/undefined), 참/거짓 값이거나, 방향이 neutral이거나,
 * 규칙이 없거나 선형이 아니거나, 범위가 잘못되면 null (요소 점수에 넣지 않는다).
 */
export function normalize(activityId, indicator, value, cfg = defaultNormalization) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  const direction = indicator.direction;
  if (direction !== 'higher_better' && direction !== 'lower_better') return null;
  const rule = ruleFor(activityId, indicator.id, indicator.unit ?? '', cfg);
  if (!rule || rule.method !== 'linear') return null;
  const lo = Number(rule.min);
  const hi = Number(rule.max);
  if (hi <= lo) return null;
  let scaled = (100.0 * (Number(value) - lo)) / (hi - lo);
  scaled = Math.max(0.0, Math.min(100.0, scaled));
  return direction === 'higher_better' ? scaled : 100.0 - scaled;
}
