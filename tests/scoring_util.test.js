import { describe, it, expect } from 'vitest';
import { pyRound, fmean, median, stdev, rate, levenshtein } from '../src/core/scoring/util.js';
import baseline from './fixtures/python_scoring_baseline.json';

describe('pyRound = 파이썬 round(x, 자릿수)', () => {
  it(`파이썬이 만든 ${baseline.python_round.length}개 사례와 모두 정확히 같다 (정확히 절반인 값 포함)`, () => {
    const bad = baseline.python_round.filter((c) => !Object.is(pyRound(c.x, c.nd), c.expected));
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('JS toFixed와 달라지는 대표 사례: 0.0625를 소수 3자리로 → 0.062 (짝수 쪽)', () => {
    expect(pyRound(0.0625, 3)).toBe(0.062);
    expect(Number((0.0625).toFixed(3))).toBe(0.063); // JS는 정확히 절반이면 올린다(이 차이를 pyRound가 메운다)
    expect(pyRound(2.5, 0)).toBe(2);
    expect(pyRound(3.5, 0)).toBe(4);
    expect(pyRound(null, 3)).toBeNull();
  });
});

describe('통계 도구', () => {
  it('fmean, median, stdev', () => {
    expect(fmean([1, 2, 3, 4])).toBe(2.5);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(stdev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138089935, 8); // 표본 표준편차
  });

  it('rate: 분모가 0이면 null(점수가 아니라 값 없음)', () => {
    expect(rate(1, 0)).toBeNull();
    expect(rate(1, 3)).toBe((100.0 * 1) / 3);
  });

  it('levenshtein이 파이썬(철자 거리)과 같다', () => {
    for (const c of baseline.recall_answer.levenshtein) expect(levenshtein(c.a, c.b), `${c.a}/${c.b}`).toBe(c.expected);
  });
});
