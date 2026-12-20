// 기존 5개 활동의 오류 분류기(engine.js, audhat_engine.js를 옮긴 것)가 파이썬 분류기(core/scoring/classifiers.py)와 같은 결과를 내는지.
// 입력은 legacy_python/tests/test_scoring_parity.py 의 입력과 같다.
import { describe, it, expect, afterAll } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import * as engine from '../src/core/scoring/engine.js';
import baseline from './fixtures/python_scoring_baseline.json';
import { expectSame, numberStats } from './helpers.js';

const cfg = loadConfig();

describe('분류기: 파이썬 결과와 같은가', () => {
  for (const c of baseline.classifiers) {
    it(`${c.fn} ${c.name ?? JSON.stringify(c.input).slice(0, 30)}`, () => {
      const actual = c.cfg ? engine[c.fn](cfg, c.input) : engine[c.fn](c.input);
      expectSame(c.expected, actual);
    });
  }

  it('대표 값 직접 확인: 지시키 누르기 예시의 오류 코드(SHT, INS, NEG, WRG, EXT, TDL)가 한 번씩', () => {
    const c = baseline.classifiers.find((x) => x.name === 'flag_examples');
    const counts = engine.flagGame(cfg, c.input).counts;
    expect({ SHT: counts.SHT, INS: counts.INS, NEG: counts.NEG, WRG: counts.WRG, EXT: counts.EXT, TDL: counts.TDL }).toEqual({ SHT: 1, INS: 1, NEG: 1, WRG: 1, EXT: 1, TDL: 1 });
    expect(counts.시행).toBe(9);
    expect(counts.정답).toBe(2);
  });
});

afterAll(() => {
  console.log(`[분류기 5개] 숫자 비교: 비트까지 같음 ${numberStats.identical}개, 허용 오차(1e-9) 안 ${numberStats.withinTolerance}개, 최대 차이 ${numberStats.maxAbsDiff}`);
});
