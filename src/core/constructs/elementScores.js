// 요소 점수 = 정규화한 지표값의 가중 평균. 가중치는 가중치 행렬의 '지표 칸'(indicator:<id>)이고 값이 없는 지표는 빠진다.
// legacy_python/core/constructs/element_scores.py 를 옮긴 것(규칙은 바꾸지 않았다).
//
// 상태(status):
//   unset    그 요소의 모든 칸 가중치가 0 → 점수 대신 "가중치 미설정" (0점도, 0으로 나누기도 아니다)
//   no_data  가중치가 있는 칸은 있지만 이번 기간에 값이 있는 칸이 없음 → "자료 부족"
//   ok       점수(0~100, 높을수록 좋음)
// 작업기억 라벨(음운 루프 등)은 점수에 쓰지 않는다.
import { catalog as defaultCatalog, elementIds, elementTotal, getWeight, loadMatrix, normalization as defaultNormalization, rawScoring } from '../config.js';
import { normalize } from './normalize.js';

function indicatorMeta(catalog, activityId) {
  const entry = catalog.activities[activityId] || {};
  return Object.fromEntries([...(entry.indicators || []), ...(catalog.common_indicators || [])].map((i) => [i.id, i]));
}

/**
 * indicators = { 활동 id(카탈로그): { 지표 id: 값 } }
 * 반환: { 요소 id: { status, score, weight_total, used: [...] } }
 * matrix를 안 넘기면 실제 가중치(전부 0)를 쓴다. 테스트에서는 가짜 가중치로 만든 행렬을 넘긴다.
 */
export function elementScores(indicators, { matrix, catalog = defaultCatalog, normalization = defaultNormalization } = {}) {
  const m = matrix ?? loadMatrix(rawScoring);
  const out = {};
  for (const eid of elementIds()) {
    if (elementTotal(m, eid) === 0) {
      out[eid] = { status: 'unset', score: null, weight_total: 0.0, used: [] };
      continue;
    }
    let num = 0.0;
    let den = 0.0;
    const used = [];
    for (const [aid, cells] of Object.entries(m)) {
      const meta = indicatorMeta(catalog, aid);
      for (const key of Object.keys(cells)) {
        const weight = getWeight(m, aid, key, eid);
        if (!weight || !key.startsWith('indicator:')) continue;
        const indId = key.split(':').slice(1).join(':');
        const value = (indicators[aid] || {})[indId];
        const norm = indId in meta ? normalize(aid, meta[indId], value, normalization) : null;
        if (norm === null) continue;
        num += weight * norm;
        den += weight;
        used.push({ activity_id: aid, indicator: indId, weight, value: value ?? null, normalized: norm });
      }
    }
    out[eid] = den === 0
      ? { status: 'no_data', score: null, weight_total: 0.0, used: [] }
      : { status: 'ok', score: num / den, weight_total: den, used };
  }
  return out;
}
