// 청기백기 채점이 파이썬(activities/cheongbaek_flags/scoring.py)과 같은 결과를 내는지.
// 입력: legacy_python/tests/test_cheongbaek_flags.py 의 입력 + 씨앗을 고정한 무작위 시나리오 400개.
import { describe, it, expect, afterAll } from 'vitest';
import { scoreStream, summarize, removeChatter, classifyTrial, ERROR_CODES, SCORING_VERSION } from '../src/core/scoring/cheongbaek.js';
import baseline from './fixtures/python_scoring_baseline.json';
import { expectSame, numberStats } from './helpers.js';

const B = baseline.cheongbaek_flags;

function run(c) {
  const out = scoreStream(c.stream, c.presses, c.interval_ms);
  expectSame(c.expected, out, 'score_stream');
  expectSame(c.expected_summary, summarize(out.trials, out.stream_extra.length), 'summarize');
  return out;
}

describe('청기백기: 파이썬 기존 테스트의 입력', () => {
  for (const c of B.curated) it(c.name, () => { run(c); });

  it('대표 값 직접 확인', () => {
    const find = (n) => B.curated.find((c) => c.name === n);
    const r = (n) => scoreStream(find(n).stream, find(n).presses, find(n).interval_ms).trials;
    expect(r('correct_rt_from_decision')[0]).toMatchObject({ result: 'COR', early: false, rt_ms: 800 });
    expect(r('early_correct')[0]).toMatchObject({ result: 'COR', early: true, rt_ms: -200 });
    expect(r('negation_hasty')[0]).toMatchObject({ result: 'NEGV', sub: 'hasty' });
    expect(r('negation_comprehension')[0]).toMatchObject({ result: 'NEGV', sub: 'comprehension' });
    expect(r('late_previous_key').map((t) => t.result)).toEqual(['LAT', 'COR']);
    expect(r('same_key_next_is_current_correct').map((t) => t.result)).toEqual(['OMI', 'COR']);
    const out = scoreStream(find('extra_outside_windows_and_chatter').stream, find('extra_outside_windows_and_chatter').presses, 3000);
    expect(out.stream_extra.map((e) => e.t_ms)).toEqual([200, 5000]); // 1510의 채터링은 판정 전에 빠진다
    const s = summarize(...(() => { const o = scoreStream(find('summary_excludes_practice').stream, find('summary_excludes_practice').presses, 3000); return [o.trials, o.stream_extra.length]; })());
    expect(s.n_trials).toBe(3); // 연습 시행 제외
    expect(s.nogo_accuracy).toBe(0);
    expect(s.negation_violation_rate).toBe(100);
    expect(summarize([]).accuracy).toBeNull(); // 분모 0 → 값 없음
  });
});

describe(`청기백기: 무작위 시나리오 ${B.fuzz.length}개 (씨앗 고정)`, () => {
  it('판정, 결정점 기준 반응시간, 늦은 반응, 추가 입력, 채터링, 연습 제외, 요약이 모두 같다', () => {
    const codes = new Set();
    for (const c of B.fuzz) for (const t of run(c).trials) codes.add(t.result);
    expect(B.fuzz_skipped_by_python).toBe(0);
    // 시나리오가 판정 코드 대부분을 실제로 거쳤는지(비교가 의미 있는지)
    expect([...codes].filter((x) => ERROR_CODES.includes(x) || x === 'COR').length).toBeGreaterThanOrEqual(8);
  });
});

describe('작은 도구', () => {
  it('removeChatter: 같은 키가 30ms 안에 다시 오면 뺀다 (0이면 끈다)', () => {
    expect(removeChatter([['bu', 100], ['bu', 120], ['wu', 125], ['bu', 131]])).toEqual([['bu', 100], ['wu', 125], ['bu', 131]]);
    expect(removeChatter([['bu', 100], ['bu', 101]], 0)).toHaveLength(2);
  });

  it('결정점 목록이 비어 있어도(None과 같이) 결정점 지표는 비운다', () => {
    const item = { item_id: 'bu', kind: 'single', text: '청기 올려', expected: ['bu'], forbidden: [], parts: [{ action: 'bu', negated: false }] };
    const r = classifyTrial({ item, onset_ms: 0, decision_ms: [] }, [{ action: 'bu', t_ms: 500, late: false }]);
    expect(r).toMatchObject({ result: 'COR', rt_ms: null, early: false });
  });

  it('채점 버전은 파이썬과 같다', () => {
    expect(SCORING_VERSION).toBe(B.curated[0].expected.scoring_version);
  });
});

afterAll(() => {
  console.log(`[청기백기] 숫자 비교 누적: 비트까지 같음 ${numberStats.identical}개, 허용 오차(1e-9) 안 ${numberStats.withinTolerance}개, 최대 차이 ${numberStats.maxAbsDiff}`);
});
