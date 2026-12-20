// 반응시간(중앙값, 변동성)과 지시키 누르기 min_rt_ms 필터: 파이썬과 JS 비교.
// 정답지 = tools/py/make_rt_baseline.py (파이썬 참조 구현 audhat_score.py 의 score(), 앱 경로 session.py 의 _rt_stats(), 지시키 누르기 원자료 -> 분류기 -> 집계 -> 점수).
//
// 구성
//  1. 같아야 하는 것: 통과해야 한다.
//  2. 알려진 차이: 파이썬과 JS가 다르게 나오는 것 중 "그대로 두기로 정한" 3가지(A, C, D)를 현재 동작 그대로 기록해 둔다.
//     (B = 점수 계산 안의 min_rt_ms 필터는 사용자 결정에 따라 JS에 추가했고, 이제 1번 그룹에서 파이썬과 같음을 확인한다.)
//     A, C, D는 JS를 앱 경로(상담가 화면이 쓰는 session.py)에 맞춰 둔 것이며, 앱 경로와 같음을 함께 확인한다.
import { describe, it, expect, afterAll } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { scoreActivity, flagGame } from '../src/core/scoring/engine.js';
import { pyRound } from '../src/core/scoring/util.js';
import rt from './fixtures/python_rt_baseline.json';
import { numberStats } from './helpers.js';

const MIN_RT = 10; // 지시키 누르기 min_rt_ms (설정 값. 아래에서 설정과 같은지도 확인한다)
const RECORD_ONLY = ['repeat_say', 'memory_answer']; // 발화 지연은 기록만 하는 활동
const close = (a, b) => {
  const d = Math.abs(a - b);
  if (d === 0) numberStats.identical++;
  else numberStats.maxAbsDiff = Math.max(numberStats.maxAbsDiff, d);
  return d <= Math.max(1e-9 * Math.max(Math.abs(a), Math.abs(b)), 1e-9);
};

function cfgFor(variant) {
  const cfg = loadConfig();
  for (const [path, value] of rt.variants[variant]) {
    let node = cfg;
    for (const k of path.slice(0, -1)) node = node[k];
    node[path[path.length - 1]] = value;
  }
  return cfg;
}
const penOf = (js) => (js.rtPen === null ? null : pyRound(js.rtPen, 3));

// 어떤 항목이 "알려진 차이"에 해당하는지(해당하면 1번 그룹에서 그 항목만 건너뛰고 2번 그룹에서 따로 확인한다)
const isRecordOnly = (c) => RECORD_ONLY.includes(c.activity);
// 앱 경로(_rt_stats)는 분류기가 이미 거른 목록을 받는 함수라 10ms 미만을 거르지 않는다 → 그런 입력은 앱 경로와 비교하지 않는다
const isBelowMin = (c) => c.activity === 'flag_game' && c.input.rt.some((x) => x < MIN_RT);

describe('설정 확인', () => {
  it('지시키 누르기 min_rt_ms는 10이고, 변동성 최소 시행 수는 아직 미확정(null)이다', () => {
    const cfg = loadConfig();
    expect(cfg.activities.flag_game.rt.min_rt_ms).toBe(MIN_RT);
    expect(cfg.scoring.rt_metric.min_trials).toBeNull();
    expect(cfg.scoring.rt_metric.statistic).toBe('cv');
  });
});

describe('1. 같아야 하는 것: 지시키 누르기 원자료 → 분류기 → 집계 → 점수 (min_rt_ms 필터)', () => {
  for (const s of rt.flag_pipeline) {
    it(`${s.name}: JS 분류기가 거른 반응시간 목록이 파이썬 분류기·집계와 같다`, () => {
      const js = flagGame(loadConfig(), s.trials);
      expect(js.rt).toEqual(s.classifier_rt);
      expect(s.aggregate_rt).toEqual(s.classifier_rt); // 파이썬 안에서도 분류기와 집계(_rt_items)가 같은 필터를 쓴다
    });

    for (const variant of Object.keys(s.end_to_end)) {
      it(`${s.name}: 끝에서 끝까지 점수(${variant}) — 중앙값, 변동성, rt_penalty, S가 같다`, () => {
        const cfg = cfgFor(variant);
        const r = flagGame(cfg, s.trials);
        const js = scoreActivity(cfg, 'flag_game', { n: r.n, items: r.items, errors: r.errors, rt: r.rt });
        const py = s.end_to_end[variant];
        expect(js.rt === null, '반응시간 있음/없음').toBe(py.rt === null);
        if (py.rt) {
          expect(js.rt.median).toBe(py.rt.median);
          expect(js.rt.cv === undefined, '변동성 산출 여부').toBe(py.rt.cv === undefined);
          if (py.rt.cv !== undefined) expect(close(js.rt.cv, py.rt.cv)).toBe(true);
        }
        expect(penOf(js)).toBe(py.rt_penalty);
        expect(pyRound(js.S, 1)).toBe(py.S);
      });
    }
  }

  it('경계: 정확히 10ms는 포함하고 10ms 미만(9.99)은 뺀다', () => {
    const s = rt.flag_pipeline.find((x) => x.name === 'boundary');
    const r = flagGame(loadConfig(), s.trials);
    expect(r.rt).toContain(10);
    expect(r.rt).not.toContain(9.99);
    expect(r.rt).not.toContain(5);
    expect(r.rt).toContain(10.01);
  });

  it('부정 지시만 있는 문항, 응답이 없는 문항, 오답 문항의 반응시간은 넣지 않는다', () => {
    const s = rt.flag_pipeline.find((x) => x.name === 'boundary');
    // 정답이면서 긍정 지시가 있고 반응이 있는 문항(@10, @10.01, @640, @12, @11)만 남는다
    expect(flagGame(loadConfig(), s.trials).rt).toEqual([10, 10.01, 640, 12, 11]);
  });
});

describe('1. 같아야 하는 것: 반응시간 목록을 직접 넣었을 때', () => {
  it('활동 점수 S, 반응 속도 페널티 rt_penalty는 모든 입력(360건)에서 같다', () => {
    for (const c of rt.direct) {
      const js = scoreActivity(cfgFor(c.variant), c.activity, c.input);
      expect(pyRound(js.S, 1), `S ${c.variant}/${c.activity}/${JSON.stringify(c.input.rt)}`).toBe(c.python_reference.S);
      expect(penOf(js), `rt_penalty ${c.variant}/${c.activity}`).toBe(c.python_reference.rt_penalty);
    }
  });

  it('중앙값과 변동성이 파이썬 참조 구현과 같다 — 10ms 미만 값이 섞인 입력 포함 (알려진 차이 A·C에 해당하는 항목만 뺀다)', () => {
    let compared = 0;
    let belowMinCompared = 0;
    for (const c of rt.direct) {
      if (isRecordOnly(c)) continue;
      const js = scoreActivity(cfgFor(c.variant), c.activity, c.input);
      const py = c.python_reference.rt;
      expect(js.rt === null, `rt 있음/없음 ${c.variant}/${c.activity}`).toBe(py === null);
      if (!py) continue;
      expect(js.rt.median).toBe(py.median);
      for (const key of ['cv', 'sd', 'median_only']) {
        if (c.activity === 'song_word' && py[key] === undefined && js.rt[key] !== undefined) continue; // 알려진 차이 C
        expect(js.rt[key] === undefined, `${key} 산출 여부 ${c.variant}/${c.activity}/${JSON.stringify(c.input.rt)}`).toBe(py[key] === undefined);
        if (py[key] !== undefined) expect(close(js.rt[key], py[key]), `${key} 값`).toBe(true);
      }
      compared++;
      if (isBelowMin(c)) belowMinCompared++;
    }
    // 기록 전용 활동 132건과 반응시간이 비어 있는 입력을 뺀 192건을 비교한다
    expect(compared).toBe(192);
    // min_rt_ms 필터가 걸리는 입력 2종([5,9,700,800], [9.999,10,10.001,300]) x 설정 6가지 = 12건도 실제로 비교했다
    expect(belowMinCompared).toBe(12);
  });

  it('앱 경로(session._rt_stats)와 비교: n, 중앙값, 최소/최대, 변동성(cv)이 같다', () => {
    let compared = 0;
    for (const c of rt.direct) {
      const cfg = cfgFor(c.variant);
      const js = scoreActivity(cfg, c.activity, c.input);
      const app = c.python_app;
      if (c.input.rt.length === 0 || isBelowMin(c)) continue; // 값이 없으면 JS는 rt 자체가 없다(앱은 n=0 요약). 10ms 미만 입력은 위 설명대로 비교하지 않는다
      expect(js.rt.n).toBe(app.n);
      expect(js.rt.median).toBe(app.median);
      expect(js.rt.min).toBe(app.min);
      expect(js.rt.max).toBe(app.max);
      if (isRecordOnly(c)) {
        // 기록 전용: 앱도 JS도 중앙값과 변동성(cv)을 기록만 한다(2개 이상일 때)
        expect(js.rt.record_only).toBe(true);
        expect(app.record_only).toBe(true);
        expect(js.rt.cv === undefined).toBe(app.cv === null);
        if (app.cv !== null) expect(close(js.rt.cv, app.cv)).toBe(true);
      } else if (cfg.scoring.rt_metric.statistic === 'cv') {
        const jsHas = js.rt.cv !== undefined && js.rt.cv !== null;
        // 앱 경로는 노래 속 단어의 min_trials: null 도 전체 기본값으로 되돌아간다 → JS와 같다(파이썬 참조 구현만 다르다: 알려진 차이 C)
        expect(jsHas, `cv 산출 여부 ${c.variant}/${c.activity}/${JSON.stringify(c.input.rt)}`).toBe(app.cv !== null);
        if (app.cv !== null) expect(close(js.rt.cv, app.cv)).toBe(true);
      }
      compared++;
    }
    expect(compared).toBeGreaterThan(250);
  });
});

describe('1. 같아야 하는 것: B — 점수 계산 안의 min_rt_ms 필터 (JS에 추가함)', () => {
  const find = (variant, activity, list) => rt.direct.find((c) => c.variant === variant && c.activity === activity && JSON.stringify(c.input.rt) === JSON.stringify(list));

  it('10ms 미만을 거른 뒤 중앙값을 낸다: [5, 9, 700, 800] → 750 (파이썬과 같다)', () => {
    const c = find('real', 'flag_game', [5, 9, 700, 800]);
    expect(c.python_reference.rt.median).toBe(750);
    expect(scoreActivity(cfgFor('real'), 'flag_game', c.input).rt.median).toBe(750);
  });

  it('전부 10ms 미만이면 반응시간이 비어 있다 (파이썬과 같다)', () => {
    const c = find('real', 'flag_game', [3, 4, 5]);
    expect(c.python_reference.rt).toBeNull();
    expect(scoreActivity(cfgFor('real'), 'flag_game', c.input).rt).toBeNull();
  });

  it('경계: 정확히 10ms는 남긴다 (>=)', () => {
    const c = find('real', 'flag_game', [10, 10, 10]);
    expect(scoreActivity(cfgFor('real'), 'flag_game', c.input).rt).toMatchObject({ n: 3, median: 10 });
  });

  it('이미 걸러진 목록을 다시 걸러도 결과가 같다 (실제 흐름에서 두 번 걸러져도 안전)', () => {
    const s = rt.flag_pipeline.find((x) => x.name === 'mixed_normal');
    const r = flagGame(loadConfig(), s.trials);
    const once = scoreActivity(loadConfig(), 'flag_game', { n: r.n, items: r.items, errors: r.errors, rt: r.rt });
    const raw = scoreActivity(loadConfig(), 'flag_game', { n: r.n, items: r.items, errors: r.errors, rt: [...r.rt, 3, 7] }); // 10ms 미만을 더 얹어도
    expect(raw.rt).toEqual(once.rt);
  });

  it('min_rt_ms가 없는 활동(목소리 반응, 노래 속 단어)은 거르지 않는다', () => {
    const c = find('real', 'voice_react', [5, 9, 700, 800]);
    expect(scoreActivity(cfgFor('real'), 'voice_react', c.input).rt.n).toBe(4);
    expect(c.python_reference.rt.median).toBe(scoreActivity(cfgFor('real'), 'voice_react', c.input).rt.median);
  });
});

describe('2. 알려진 차이(그대로 두기로 정함): A, C, D — JS는 앱 경로(session.py)를 따른다', () => {
  const find = (variant, activity, list) => rt.direct.find((c) => c.variant === variant && c.activity === activity && JSON.stringify(c.input.rt) === JSON.stringify(list));
  const run = (c) => scoreActivity(cfgFor(c.variant), c.activity, c.input);

  it('A. 기록 전용 활동: 파이썬 참조 구현은 반응시간을 비우고(None), JS는 기록용으로 남긴다 (점수에는 둘 다 안 쓴다)', () => {
    const c = find('real', 'repeat_say', [500, 700]);
    expect(c.python_reference.rt).toBeNull();
    const js = run(c);
    expect(js.rt).toMatchObject({ record_only: true, n: 2, median: 600 });
    expect(js.rtPen).toBeNull();
    expect(c.python_app).toMatchObject({ record_only: true, n: 2, median: 600 }); // 앱 경로는 JS와 같다
  });

  it('C. 노래 속 단어: 설정에 min_trials: null 이 적혀 있으면 파이썬 참조 구현은 전체 기본값으로 되돌아가지 않고, JS(와 앱 경로)는 되돌아간다', () => {
    const c = find('global_min3_cv', 'song_word', [650, 700, 820, 610, 740]);
    expect(c.python_reference.rt.cv).toBeUndefined();
    expect(c.python_reference.rt.note).toBeDefined();
    expect(run(c).rt.cv).toBeCloseTo(0.1034496674, 9);
    expect(c.python_app.cv).toBeCloseTo(0.1034496674, 9);
  });

  it('D. 변동성 이름: 설정 statistic이 sd면 JS(와 파이썬 참조 구현)는 sd로 내고, 앱 경로는 항상 cv로 낸다', () => {
    const c = find('global_min3_sd', 'voice_react', [650, 700, 820, 610, 740]);
    const js = run(c);
    expect(js.rt.sd).toBeCloseTo(c.python_reference.rt.sd, 9);
    expect(js.rt.cv).toBeUndefined();
    expect(c.python_app.cv).toBeCloseTo(0.1034496674, 9);
  });

  it('현재 실제 설정과 실제 흐름(원자료 → 분류기 → 점수)에서는 위 차이가 결과에 영향을 주지 않는다', () => {
    // A: 점수·요소에 쓰이지 않음. C·D: 최소 시행 수가 미확정(null)이라 변동성은 어디서나 미산출.
    for (const s of rt.flag_pipeline) {
      const cfg = loadConfig();
      const r = flagGame(cfg, s.trials);
      const js = scoreActivity(cfg, 'flag_game', { n: r.n, items: r.items, errors: r.errors, rt: r.rt });
      expect(js.rt?.median ?? null).toBe(s.end_to_end.real.rt?.median ?? null);
      expect(js.rt?.cv).toBeUndefined();
    }
  });
});

afterAll(() => {
  console.log(`[반응시간] 숫자 비교: 비트까지 같음 ${numberStats.identical}개, 최대 차이 ${numberStats.maxAbsDiff}`);
});
