// 경로 ② (지표 → 정규화 → 요소 점수)가 파이썬(core/constructs/)과 같은 결과를 내는지.
// 정답지: python_baseline.json (정규화 1,280건, 요소 점수 시나리오), python_indicator_baseline.json (지표 계산, 평가 → 지표, 요소 점수).
import { describe, it, expect, afterAll } from 'vitest';
import { catalog, loadMatrix, rawScoring } from '../src/core/config.js';
import { normalize, ruleFor } from '../src/core/constructs/normalize.js';
import { elementScores } from '../src/core/constructs/elementScores.js';
import { fromTrials, fromEvaluations, detailsOf, rtStats, NEW_ACTIVITIES } from '../src/core/constructs/indicators.js';
import fake from './fixtures/fake_weights_for_test.json';
import base from './fixtures/python_baseline.json';
import indBase from './fixtures/python_indicator_baseline.json';
import { expectSame, numberStats } from './helpers.js';

const fakeMatrix = loadMatrix(rawScoring, fake.weights);
const realMatrix = loadMatrix(rawScoring);
const metaOf = (aid, id) => [...catalog.activities[aid].indicators, ...catalog.common_indicators].find((i) => i.id === id);

describe('정규화', () => {
  it(`${base.normalization_cases.length}개 사례가 파이썬과 정확히 같다 (80개 지표 x 값 16종)`, () => {
    const bad = [];
    for (const c of base.normalization_cases) {
      const got = normalize(c.activity, metaOf(c.activity, c.indicator), c.value);
      if (!Object.is(got, c.expected) && !(got === c.expected)) bad.push(`${c.activity}/${c.indicator}(${c.value}): py=${c.expected} js=${got}`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('직접 확인: 방향 뒤집기, 0~100 잘라내기, 값 없음/참거짓/neutral은 null', () => {
    const pct = { id: 'x', unit: 'percent', direction: 'higher_better' };
    const lowerMs = { id: 'rt_mean', unit: 'ms', direction: 'lower_better' };
    expect(normalize('a', pct, 60)).toBe(60);
    expect(normalize('a', pct, 150)).toBe(100); // 상한
    expect(normalize('a', pct, -5)).toBe(0); // 하한
    expect(normalize('a', lowerMs, 150)).toBe(100); // 빠를수록 좋음: 범위 150~1500
    expect(normalize('a', lowerMs, 1500)).toBe(0);
    expect(normalize('a', lowerMs, 825)).toBe(50);
    expect(normalize('a', pct, null)).toBeNull();
    expect(normalize('a', pct, undefined)).toBeNull();
    expect(normalize('a', pct, true)).toBeNull();
    expect(normalize('a', { ...pct, direction: 'neutral' }, 50)).toBeNull();
  });

  it('규칙 찾기 순서: 활동+지표 → 지표 → 단위 (비어 있는 규칙은 없는 것으로 본다)', () => {
    const cfg = { by_activity_indicator: { 'a/x': { method: 'linear', min: 0, max: 10 }, 'a/y': {} }, by_indicator: { x: { method: 'linear', min: 0, max: 50 }, y: { method: 'linear', min: 0, max: 20 } }, by_unit: { percent: { method: 'linear', min: 0, max: 100 } } };
    expect(ruleFor('a', 'x', 'percent', cfg).max).toBe(10);
    expect(ruleFor('b', 'x', 'percent', cfg).max).toBe(50);
    expect(ruleFor('a', 'y', 'percent', cfg).max).toBe(20); // 빈 {} 는 파이썬처럼 없는 것으로 본다
    expect(ruleFor('b', 'z', 'percent', cfg).max).toBe(100);
    expect(ruleFor('b', 'z', 'count', cfg)).toBeNull();
  });
});

describe('요소 점수', () => {
  for (const kind of ['fake', 'real']) {
    const matrix = kind === 'fake' ? fakeMatrix : realMatrix;
    it(`2-2 정답지의 시나리오 8개 (${kind === 'fake' ? '가짜 가중치' : '실제 가중치 = 전부 0'})`, () => {
      for (const s of base.by_weights[kind].element_scores) expectSame(s.expected, elementScores(s.indicators, { matrix }), s.name);
    });
    it(`지표 계산에서 이어지는 합친 입력 24개 (${kind === 'fake' ? '가짜 가중치' : '실제 가중치 = 전부 0'})`, () => {
      for (const c of indBase.element_scores) expectSame(c[`expected_${kind}`], elementScores(c.indicators, { matrix }), c.name);
    });
  }

  it('실제 가중치(전부 0)면 6개 요소 모두 "unset" (0점이 아니다)', () => {
    const out = elementScores(indBase.element_scores[0].indicators);
    expect(Object.values(out).map((v) => v.status)).toEqual(Array(6).fill('unset'));
    expect(Object.values(out).every((v) => v.score === null)).toBe(true);
  });

  it('가짜 가중치에서 값이 없으면 no_data, 값이 있으면 ok — 세 상태를 모두 실제로 거친다', () => {
    const statuses = new Set();
    for (const c of indBase.element_scores) {
      for (const v of Object.values(elementScores(c.indicators, { matrix: fakeMatrix }))) statuses.add(v.status);
    }
    for (const v of Object.values(elementScores({}, { matrix: fakeMatrix }))) statuses.add(v.status);
    for (const v of Object.values(elementScores({}))) statuses.add(v.status);
    expect([...statuses].sort()).toEqual(['no_data', 'ok', 'unset']);
  });

  it('점수는 0~100 안에 있고 가중 평균이다(직접 계산과 같다)', () => {
    const ind = { song_word: { hit_rate: 80, rt_median: 600 } };
    const out = elementScores(ind, { matrix: fakeMatrix });
    for (const v of Object.values(out)) if (v.status === 'ok') {
      expect(v.score).toBeGreaterThanOrEqual(0);
      expect(v.score).toBeLessThanOrEqual(100);
      const num = v.used.reduce((a, u) => a + u.weight * u.normalized, 0);
      expect(v.score).toBeCloseTo(num / v.weight_total, 12);
    }
  });
});

describe('지표 계산: 새 활동 3개 (시행 기록 → 지표)', () => {
  it(`${indBase.from_trials.length}건이 파이썬과 같다 (청기백기 50, 모양 방향 바꾸기 40, 소음 속 듣기 40 + 빈 목록 등)`, () => {
    for (const c of indBase.from_trials) expectSame(c.expected, fromTrials(c.activity, c.trials), c.name);
  });

  it('연습·무효 시행은 모든 계산에서 빠진다', () => {
    const t = (detail, extra = {}) => ({ detail, condition: {}, invalid: false, outcome_label: null, ...extra });
    expect(detailsOf([t({ practice: true }), t({ a: 1 }, { invalid: true }), t({ a: 2 }, { condition: { practice: true } }), t({ a: 3 })]).map((d) => d.a)).toEqual([3]);
    expect(fromTrials('listening_in_noise', [t({ status: 'correct', score: 1, practice: true })])).toEqual({}); // 연습뿐이면 지표 없음
  });

  it('분모가 0이면 값 없음(null), 시행이 없으면 {}', () => {
    expect(fromTrials('cheongbaek_flags', [])).toEqual({});
    const noChanged = fromTrials('listening_in_noise', [{ detail: { status: 'correct', score: 1, has_change: false, submit_latency_ms: null }, condition: {}, invalid: false }]);
    expect(noChanged.accuracy_changed_info).toBeNull();
    expect(noChanged.rt_mean).toBeNull();
    expect(fromTrials('no_such_activity', [{ detail: { result: 'COR' }, condition: {}, invalid: false }])).toEqual({});
  });

  it('반응시간 요약: 평균, 중앙값, 표본 표준편차 (null은 뺀다, 1개면 표준편차 없음)', () => {
    expect(rtStats([500, null, 700])).toEqual({ rt_mean: 600, rt_median: 600, rt_sd: expect.closeTo(141.4213562, 5) });
    expect(rtStats([500])).toEqual({ rt_mean: 500, rt_median: 500, rt_sd: null });
    expect(rtStats([])).toEqual({ rt_mean: null, rt_median: null, rt_sd: null });
    expect(NEW_ACTIVITIES).toEqual(['cheongbaek_flags', 'shape_direction_switch', 'listening_in_noise']);
  });
});

describe('지표 계산: 기존 5개 활동 (채점 평가 → 지표)', () => {
  it(`${indBase.from_evaluations.length}건이 파이썬과 같다 (파이썬 앱이 만든 평가 결과를 입력으로 사용)`, () => {
    for (const c of indBase.from_evaluations) expectSame(c.expected, fromEvaluations(c.activity, c.evaluations), c.name);
  });

  it('점수가 없거나 자료 부족인 평가는 빠지고, 전부 빠지면 {}', () => {
    expect(fromEvaluations('voice_react', [])).toEqual({});
    expect(fromEvaluations('voice_react', [{ score: null, counts: {}, n: 1 }])).toEqual({});
    expect(fromEvaluations('voice_react', [{ score: { S: 80 }, insufficient: '자료 부족', counts: {}, n: 1 }])).toEqual({});
  });
});

afterAll(() => {
  console.log(`[경로 ②] 숫자 비교: 비트까지 같음 ${numberStats.identical}개, 허용 오차(1e-9) 안 ${numberStats.withinTolerance}개, 최대 차이 ${numberStats.maxAbsDiff}`);
});
