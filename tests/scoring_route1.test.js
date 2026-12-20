// 경로 ① (오류 부담): 활동 점수, 요소 프로파일, 주간 결산. 정답지 = 파이썬 audhat_score.py (tools/py/make_python_baseline.py).
//
// 반올림에 대해: 파이썬 참조 구현은 B를 소수 3자리, S를 소수 1자리, rt_penalty를 소수 3자리, 주간 R을 소수 3자리, index를 소수 1자리로
// 반올림한 값을 내보낸다. JS 엔진은 반올림하지 않은 값을 낸다. 그래서 허용 오차를 두지 않고, JS 값에 "파이썬과 똑같은 반올림"(pyRound)을
// 적용한 뒤 정확히 같은지 본다. 합계(L, X)는 반올림 없이 1e-9 안에서 비교한다(합산 순서에 따른 부동소수점 차이를 위한 값이며 실제로는 대부분 비트까지 같다).
import { describe, it, expect, afterAll } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { scoreActivity, profile } from '../src/core/scoring/engine.js';
import { weekly } from '../src/core/scoring/weekly.js';
import { pyRound } from '../src/core/scoring/util.js';
import fake from './fixtures/fake_weights_for_test.json';
import baseline from './fixtures/python_baseline.json';
import { expectSame, numberStats } from './helpers.js';

const WEIGHTS = { fake: fake.weights, real: undefined }; // real = 실제 가중치(전부 0)
let checked = 0;

for (const kind of ['fake', 'real']) {
  const cfg = loadConfig(kind === 'fake' ? { weights: WEIGHTS.fake } : {});
  const block = baseline.by_weights[kind].route1;

  describe(`활동 점수 (${kind === 'fake' ? '가짜 가중치' : '실제 가중치 = 전부 0'})`, () => {
    for (const c of block.activity_scores) {
      it(c.name, () => {
        const js = scoreActivity(cfg, c.activity, c.input);
        const py = c.expected;
        expectSame(py.L, js.L, 'L');
        expectSame(py.X, js.X, 'X');
        expect(pyRound(js.B, 3), 'B').toBe(py.B);
        expect(pyRound(js.S, 1), 'S').toBe(py.S);
        expect(js.rtPen === null ? null : pyRound(js.rtPen, 3), 'rtPen').toBe(py.rt_penalty);
        checked++;
      });

      it(`${c.name} — 요소 프로파일(R)`, () => {
        const p = profile(cfg, [{ aid: c.activity, data: c.input }]);
        for (const [k, expected] of Object.entries(c.expected_profile)) {
          expect(p[k] === null ? null : pyRound(p[k].R, 3), k).toBe(expected);
        }
      });
    }
  });

  describe(`주간 결산 (${kind === 'fake' ? '가짜 가중치' : '실제 가중치 = 전부 0'})`, () => {
    for (const c of block.weekly) {
      it(c.name, () => {
        const js = weekly(cfg, c.sessions);
        for (const [k, expected] of Object.entries(c.expected)) {
          if (typeof expected === 'string') {
            expect(js[k], k).toBe(expected); // "가중치 미설정" / "자료 부족" 문구
          } else {
            expect(pyRound(js[k].R, 3), `${k}.R`).toBe(expected.R);
            expect(pyRound(js[k].index, 1), `${k}.index`).toBe(expected.index);
          }
        }
        expect(Object.keys(js).sort()).toEqual(Object.keys(c.expected).sort());
      });
    }
  });
}

describe('실제 가중치(전부 0)의 의미', () => {
  it('요소 점수 대신 "가중치 미설정"을 낸다 (0점이 아니다)', () => {
    const cfg = loadConfig();
    const session = { song_word: { n: 20, n_nt: 20, n_rep: 1, errors: [{ code: 'OMI' }], rt: [500] } };
    const out = weekly(cfg, [session]);
    expect(Object.values(out)).toEqual(Array(6).fill('가중치 미설정'));
  });

  it('활동 점수(S)는 요소 가중치와 무관하다: 가짜/실제 가중치에서 같다', () => {
    const real = loadConfig();
    const fk = loadConfig({ weights: WEIGHTS.fake });
    for (const c of baseline.by_weights.fake.route1.activity_scores) {
      expect(scoreActivity(real, c.activity, c.input).S, c.name).toBe(scoreActivity(fk, c.activity, c.input).S);
    }
  });
});

afterAll(() => {
  console.log(`[경로 ①] 활동 점수 ${checked}건 비교. 숫자 비교: 비트까지 같음 ${numberStats.identical}개, 허용 오차(1e-9) 안 ${numberStats.withinTolerance}개, 최대 차이 ${numberStats.maxAbsDiff}`);
});
