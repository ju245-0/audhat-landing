// 요소·가중치 행렬·채점 설정 읽기. 파이썬 core/constructs/matrix.py, elements.py, scoring/engine.py 의 load_config 와 같은 규칙.
//
// 가중치는 반드시 getWeight()를 거쳐서만 읽는다. 나중에 "연결(0/1) x 가중치" 구조로 바꿀 때
// 이 파일의 getWeight 한 곳만 고치면 점수 계산 코드는 그대로 둘 수 있다.
//
// 칸 키: "error:<코드>[:속성]" 또는 "indicator:<id>". 가중치 행렬: { 활동: { 칸 키: { 요소 id: 숫자 } } }
import scoringJson from '../config/scoring.json';
import constructsJson from '../config/constructs.json';
import catalogJson from '../config/activity_indicators.json';
import normalizationJson from '../config/normalization.json';
import realWeightsJson from '../config/construct_weights.json';

const clone = (x) => structuredClone(x);

export const constructs = constructsJson;
export const catalog = catalogJson;
export const normalization = normalizationJson;
export const rawScoring = scoringJson;

/** 실제 가중치 파일의 weights 부분(확정 전이라 전부 0). */
export const realWeights = realWeightsJson.weights;

export const elementIds = (c = constructs) => c.elements.map((e) => e.id);

/** 한 활동의 칸 키 목록: 오류 유형(변형 포함) -> 지표(공통 지표 포함). 중복은 첫 번째만. */
export function cellKeys(cfg, activityId, cat = catalog) {
  const act = (cfg.activities && cfg.activities[activityId]) || {};
  const entry = cat.activities[activityId];
  const codes = [...(act.error_types || []), ...(entry.extra_error_types || []), ...(entry.error_variants || [])];
  const keys = codes.map((c) => `error:${c}`);
  keys.push(...entry.indicators.map((i) => `indicator:${i.id}`));
  keys.push(...(cat.common_indicators || []).map((i) => `indicator:${i.id}`));
  return [...new Set(keys)];
}

/** 모든 칸이 0인 행렬. */
export function buildSkeleton(cfg, cat = catalog, c = constructs) {
  const ids = elementIds(c);
  const out = {};
  for (const aid of Object.keys(cat.activities)) {
    out[aid] = {};
    for (const key of cellKeys(cfg, aid, cat)) out[aid][key] = Object.fromEntries(ids.map((e) => [e, 0]));
  }
  return out;
}

/** 저장된 값 위에 빠진 칸을 0으로 채운 완전한 행렬. stored가 없으면 전부 0. */
export function loadMatrix(cfg, stored = realWeights, cat = catalog, c = constructs) {
  const ids = elementIds(c);
  const merged = cfg ? buildSkeleton(cfg, cat, c) : {};
  for (const [aid, cells] of Object.entries(stored || {})) {
    for (const [key, row] of Object.entries(cells)) {
      merged[aid] ??= {};
      merged[aid][key] ??= Object.fromEntries(ids.map((e) => [e, 0]));
      for (const e of ids) if (e in row) merged[aid][key][e] = row[e];
    }
  }
  return merged;
}

/**
 * 가중치 한 칸을 읽는 유일한 통로. 칸이 없으면 0.
 * (지금은 값 그대로를 돌려준다. 연결표가 생기면 여기서 연결 x 가중치를 돌려주도록 바꾼다.)
 */
export function getWeight(matrix, activityId, cellKey, elementId) {
  const v = matrix?.[activityId]?.[cellKey]?.[elementId];
  return v ?? 0;
}

export function elementTotal(matrix, elementId) {
  let total = 0;
  for (const [aid, cells] of Object.entries(matrix)) {
    for (const key of Object.keys(cells)) total += Math.abs(getWeight(matrix, aid, key, elementId));
  }
  return total;
}

/** 이 요소의 가중치가 전 활동·전 칸에서 0이면 true -> 화면은 점수 대신 "가중치 미설정". */
export const elementIsUnset = (elementId, matrix) => elementTotal(matrix, elementId) === 0;

export const unsetElements = (matrix, c = constructs) => elementIds(c).filter((e) => elementIsUnset(e, matrix));

/** 엔진용: 활동의 오류 칸만 { "코드[:속성]": { 요소: 값 } } 로. */
export function errorRows(matrix, activityId) {
  const out = {};
  for (const key of Object.keys(matrix[activityId] || {})) {
    if (!key.startsWith('error:')) continue;
    out[key.slice('error:'.length)] = Object.fromEntries(
      Object.keys(matrix[activityId][key]).map((e) => [e, getWeight(matrix, activityId, key, e)])
    );
  }
  return out;
}

/**
 * 채점 설정(scoring.json)에 요소 정의와 활동별 오류 가중치 행을 채워 돌려준다(원본은 건드리지 않는다).
 * 파이썬 matrix.inject 와 같다: 점수에 들어가는(in_score) 오류 유형의 행만 act.weights 에 둔다.
 * weights 를 넘기면 그 값을 쓴다(테스트에서 가짜 가중치를 넣는 방법). 안 넘기면 실제(전부 0) 값이다.
 */
export function loadConfig({ weights = realWeights, scoring = scoringJson, c = constructs } = {}) {
  const cfg = clone(scoring);
  cfg.elements = Object.fromEntries(
    c.elements.map((e) => [e.id, { name: e.name, weighted: true, tier: e.tier, category: e.category ?? null }])
  );
  const matrix = loadMatrix(cfg, weights);
  for (const [aid, act] of Object.entries(cfg.activities)) {
    const rows = errorRows(matrix, aid);
    act.weights = Object.fromEntries(
      Object.entries(rows).filter(([k]) => cfg.error_types[k.split(':')[0]]?.in_score)
    );
  }
  return cfg;
}
