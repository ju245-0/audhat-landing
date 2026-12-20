// 모양 방향 바꾸기 채점이 파이썬(activities/shape_direction_switch/scoring.py)과 같은 결과를 내는지.
// 입력: legacy_python/tests/test_shape_direction_switch.py 의 입력 + 파이썬 문항 생성기가 만든 세션 60개(씨앗 고정, 무작위 입력).
import { describe, it, expect, afterAll } from 'vitest';
import { makeTrial, classifyTrial, scoreSession, summarize, RESPONSE_WINDOW_MS, SCORING_VERSION } from '../src/core/scoring/shapeSwitch.js';
import baseline from './fixtures/python_scoring_baseline.json';
import { expectSame, numberStats } from './helpers.js';

const B = baseline.shape_direction_switch;

describe('시행 객체', () => {
  it('자극 낱말과 정답 키를 파이썬 Trial과 같게 만든다', () => {
    for (const c of B.classify) {
      const t = makeTrial(c.trial);
      expect(t.stimulus_word, c.name).toBe(c.trial.stimulus_word);
      expect(t.correct, c.name).toBe(c.trial.correct);
    }
  });
});

describe('시행 하나 판정', () => {
  for (const c of B.classify) {
    it(c.name, () => {
      expectSame(c.expected, classifyTrial(makeTrial(c.trial), c.presses, c.stim_onset_ms, null, c.words));
    });
  }

  it('대표 값 직접 확인: 반응 창 150~2000ms (경계는 창 안)', () => {
    expect(RESPONSE_WINDOW_MS).toEqual([150, 2000]);
    const get = (n) => B.classify.find((c) => c.name === n).expected;
    expect(get('boundary_150').result).toBe('COR');
    expect(get('boundary_2000').result).toBe('COR');
    expect(get('early_prep')).toMatchObject({ result: 'EARLY', early_kind: 'prep' });
    expect(get('early_post_onset').early_kind).toBe('post_onset');
    expect(get('late').result).toBe('LATE');
    expect(get('swf_other_correct')).toMatchObject({ result: 'SWF', other_rule_key_correct: true });
    expect(get('rmf_repeat_cue').result).toBe('RMF');
  });
});

describe(`세션 전체 (${B.sessions.length}개: 판정 + 연속 오류 표시 + 요약)`, () => {
  it('파이썬과 같다', () => {
    const seen = new Set();
    for (const c of B.sessions) {
      const trials = c.trials.map(makeTrial);
      const results = scoreSession(trials, c.inputs, c.stim_onsets_ms, c.words);
      expectSame(c.expected, results, `${c.name} 판정`);
      expectSame(c.expected_summary, summarize(results), `${c.name} 요약`);
      results.forEach((r) => seen.add(r.result));
    }
    expect([...seen].sort()).toEqual(['COR', 'EARLY', 'LATE', 'OMI', 'RMF', 'SWF', 'WRL']); // 모든 판정 코드를 실제로 거쳤다
  });

  it('전환 비용은 첫 시행, 오류 직후, 이른 반응을 뺀다', () => {
    const c = B.summaries.find((s) => s.name === 'switch_cost_exclusions');
    const s = summarize(c.rows);
    expect(s.switch_cost_n).toEqual({ switch: 1, repeat: 2 });
    expect(s.switch_cost_rt_ms).toBe(900 - 650);
    expect(s.switch_cost_accuracy).toBe(0);
  });
});

describe('요약 (직접 만든 판정 목록)', () => {
  for (const c of B.summaries) it(c.name, () => expectSame(c.expected, summarize(c.rows)));

  it('분모가 0이면 값 없음(null)', () => {
    expect(summarize([]).accuracy).toBeNull();
  });

  it('채점 버전은 파이썬과 같다', () => {
    expect(SCORING_VERSION).toBe('sds-0.1');
  });
});

afterAll(() => {
  console.log(`[모양 방향 바꾸기] 숫자 비교: 비트까지 같음 ${numberStats.identical}개, 허용 오차(1e-9) 안 ${numberStats.withinTolerance}개, 최대 차이 ${numberStats.maxAbsDiff}`);
});
