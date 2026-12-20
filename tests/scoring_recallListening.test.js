// 기억하고 답변하기 채점(소음 속 듣기가 그대로 불러 쓴다)과 소음 속 듣기 답변 채점이 파이썬과 같은 결과를 내는지.
// 입력: 문제은행(기억하고 답변하기)과 샘플 지문(소음 속 듣기)의 실제 질문에 정답/허용답/오답 후보/모름/빈 답 등을 넣은 답변 모음.
// 소음 속 듣기의 파이썬 기존 테스트(test_listening_in_noise.py)의 채점 사례(LIN_S01Q3, LIN_S03Q2)도 그대로 들어 있다.
import { describe, it, expect, afterAll } from 'vitest';
import { normalizeAnswer, normalizeResponseUnits, scoreResponse } from '../src/core/scoring/recallAnswer.js';
import { normalizeNumberAnswer, scoreAnswer } from '../src/core/scoring/listeningInNoise.js';
import baseline from './fixtures/python_scoring_baseline.json';
import { expectSame, numberStats } from './helpers.js';

const R = baseline.recall_answer;
const L = baseline.listening_in_noise;

describe('정규화', () => {
  it('normalizeAnswer가 파이썬과 같다', () => {
    for (const c of R.normalize_answer) expect(normalizeAnswer(c.text), JSON.stringify(c.text)).toBe(c.expected);
  });

  it('normalizeResponseUnits가 파이썬과 같다', () => {
    for (const c of R.response_units) expect(normalizeResponseUnits(c.text, c.n), `${c.text}/${c.n}`).toEqual(c.expected);
    expect(() => normalizeResponseUnits('a', 0)).toThrow();
  });

  it('normalizeNumberAnswer가 파이썬과 같다 (숫자 사이의 다시/의만 바꾼다)', () => {
    for (const c of L.normalize_number_answer) expect(normalizeNumberAnswer(c.text), JSON.stringify(c.text)).toBe(c.expected);
    expect(normalizeNumberAnswer('3 다시 2')).toBe('3-2');
    expect(normalizeNumberAnswer('3의 2')).toBe('3-2');
    expect(normalizeNumberAnswer('2호선')).toBe('2호선');
  });
});

describe(`기억하고 답변하기 채점 (${R.cases.length}개 답변, 질문 ${Object.keys(R.questions).length}개)`, () => {
  it('상태, 점수, 오류 유형, 맞은 단위, 검토 표시가 모두 같다', () => {
    const statuses = new Set();
    const errors = new Set();
    for (const c of R.cases) {
      const q = R.questions[c.qid];
      const out = scoreResponse(q, R.stories[q.story_id], c.response, { autoSubmitted: c.auto });
      expectSame(c.expected, out, `${c.qid} ${JSON.stringify(c.response)}`);
      statuses.add(out.status);
      if (out.error_type) errors.add(out.error_type);
    }
    expect([...statuses].sort()).toEqual(['correct', 'dont_know', 'incorrect', 'partial', 'timeout']);
    expect(errors.size).toBeGreaterThanOrEqual(3); // 여러 오류 유형을 실제로 거쳤다
  });
});

describe(`소음 속 듣기 답변 채점 (${L.cases.length}개 답변, 질문 ${Object.keys(L.questions).length}개)`, () => {
  it('상태, 점수, 오류 유형(pre_change, cross_info 포함)이 모두 같다', () => {
    const errors = new Set();
    for (const c of L.cases) {
      const q = L.questions[c.qid];
      const out = scoreAnswer(q, L.stories[q.story_id], c.response, { autoSubmitted: c.auto });
      expectSame(c.expected, out, `${c.qid} ${JSON.stringify(c.response)}`);
      if (out.error_type) errors.add(out.error_type);
    }
    expect(errors.has('pre_change')).toBe(true);
    expect(errors.has('cross_info')).toBe(true);
    expect(errors.has('not_mentioned')).toBe(true);
  });

  const answer = (qid, text, opts) => {
    const q = L.questions[qid];
    return scoreAnswer(q, L.stories[q.story_id], text, opts);
  };

  it('파이썬 기존 테스트의 사례: 정답, 변경 전 값, 다른 정보, 없는 값, 시간 초과, 모름', () => {
    expect(answer('LIN_S01Q3', '네 시').status).toBe('correct');
    expect(answer('LIN_S01Q3', '2시')).toMatchObject({ status: 'incorrect', error_type: 'pre_change' });
    expect(answer('LIN_S01Q3', '경비실').error_type).toBe('cross_info');
    expect(answer('LIN_S01Q3', '7시').error_type).toBe('not_mentioned');
    expect(answer('LIN_S01Q3', '', { autoSubmitted: true }).status).toBe('timeout');
    expect(answer('LIN_S01Q3', '모름').status).toBe('dont_know');
  });

  it.each(['7-4', '7다시4', '7 다시 4', '칠다시사', '칠 다시 사', '7의 4', '7의4'])('차 번호를 말한 방식 "%s"도 정답', (spoken) => {
    expect(answer('LIN_S03Q2', spoken).status).toBe('correct');
  });

  it('차 번호 변경 전 값은 pre_change', () => {
    expect(answer('LIN_S03Q2', '3다시2').error_type).toBe('pre_change');
    expect(answer('LIN_S03Q2', '3의 2').error_type).toBe('pre_change');
  });

  it('문제은행 원본을 바꾸지 않는다', () => {
    const q = L.questions.LIN_S03Q2;
    const before = JSON.stringify(q);
    answer('LIN_S03Q2', '7다시4');
    expect(JSON.stringify(q)).toBe(before);
  });
});

afterAll(() => {
  console.log(`[기억하고 답변하기·소음 속 듣기] 숫자 비교: 비트까지 같음 ${numberStats.identical}개, 허용 오차(1e-9) 안 ${numberStats.withinTolerance}개, 최대 차이 ${numberStats.maxAbsDiff}`);
});
