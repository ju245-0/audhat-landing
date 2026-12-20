// 비교 테스트 도우미. 파이썬 쪽 기존 비교(legacy_python/core/scoring/js_engine.py 의 diff)와 같은 기준이다:
// 키 집합이 같아야 하고, 숫자는 상대 1e-9 / 절대 1e-9 안에서 같으면 같다(math.isclose 와 같은 식).
import { expect } from 'vitest';

export const REL_TOL = 1e-9;
export const ABS_TOL = 1e-9;

/** 숫자 비교 통계: 비트까지 같은 값 수와, 허용 오차 안에서만 같은 값 수, 가장 큰 차이 */
export const numberStats = { identical: 0, withinTolerance: 0, maxAbsDiff: 0 };

export function diffValues(a, b, path = '$', out = []) {
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    if (Array.isArray(a) !== Array.isArray(b)) { out.push(`${path}: 배열/객체 불일치`); return out; }
    if (Array.isArray(a)) {
      if (a.length !== b.length) { out.push(`${path}: 길이 ${a.length} != ${b.length}`); return out; }
      a.forEach((x, i) => diffValues(x, b[i], `${path}[${i}]`, out));
      return out;
    }
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      if (!(key in a) || !(key in b)) out.push(`${path}.${key}: 한쪽에만 있음`);
      else diffValues(a[key], b[key], `${path}.${key}`, out);
    }
    return out;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    const d = Math.abs(a - b);
    if (d === 0) { numberStats.identical++; return out; }
    numberStats.maxAbsDiff = Math.max(numberStats.maxAbsDiff, d);
    if (d <= Math.max(REL_TOL * Math.max(Math.abs(a), Math.abs(b)), ABS_TOL)) numberStats.withinTolerance++;
    else out.push(`${path}: ${a} != ${b}`);
    return out;
  }
  if (a !== b) out.push(`${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  return out;
}

/** 파이썬 기대값(expected)과 JS 결과(actual)가 같은지. JS 결과는 JSON을 한 번 거쳐 undefined 키를 없앤다(파이썬 쪽 비교와 같다). */
export function expectSame(expected, actual, label = '') {
  const roundTripped = actual === undefined ? undefined : JSON.parse(JSON.stringify(actual));
  expect(diffValues(expected, roundTripped).slice(0, 8), label).toEqual([]);
}
