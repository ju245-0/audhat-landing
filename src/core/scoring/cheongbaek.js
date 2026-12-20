// 청기백기 채점. legacy_python/activities/cheongbaek_flags/scoring.py 를 옮긴 것(규칙은 바꾸지 않았다).
//
// 지시를 일정 간격으로 이어서 들려 주므로 입력 흐름 전체를 지시별 창으로 나눠 판정한다.
// - 창: 지시 i의 창은 [i의 시작, i+1의 시작). 마지막 지시는 [시작, 시작+interval_ms).
// - 결정점: 동사 어미가 갈리는 시각. 반응시간(RT)은 결정점부터 잰다.
// - 판정 코드: COR 정반응 / OMI 무반응 / NEGV 부정 위반(sub=hasty 결정점 전, comprehension 결정점 후) /
//   FLG 깃발 오류 / DIR 방향 오류 / FLD 깃발+방향 오류 / ORD 순서 오류 / LAT 늦은 반응(앞 지시의 키를 다음 지시 시작 뒤에 누름) /
//   EXT 부정 지시에서 금지 키가 아닌 키를 누름. 지시에 속하지 않는 입력은 stream_extra, 정답 개수를 넘는 입력은 trial의 extra_inputs.
// - 정반응인데 결정점보다 빨리 누르면 정답이며 early=true 로 표시한다.
//
// 데이터 모양(JSON 그대로 쓸 수 있는 평범한 객체):
//   item      = { item_id, kind, text, expected: [키...], forbidden: [키...], parts: [{ action, negated }, ...] }
//   presented = { item, onset_ms, decision_ms: [ms...] | null, decision_source, practice, level }
//   presses   = [[논리 키(bu, bd, wu, wd), t_ms], ...]
import constants from '../../config/activity_scoring.json';
import { fmean, median, rate, sameList, stdev } from './util.js';

const C = constants.cheongbaek_flags;
const ACTION_PARTS = C.action_parts;

export const ERROR_CODES = ['OMI', 'NEGV', 'FLG', 'DIR', 'FLD', 'ORD', 'LAT', 'EXT'];
export const SCORING_VERSION = C.scoring_version;

export const splitAction = (action) => ACTION_PARTS[action]; // [깃발, 방향]

/** 같은 키가 chatterMs 안에 다시 들어오면 채터링(버튼 신호 문제)으로 보고 뺀다. */
export function removeChatter(presses, chatterMs = null) {
  const gap = chatterMs === null ? C.chatter_ms : chatterMs;
  const out = [];
  const last = new Map();
  [...presses].sort((a, b) => a[1] - b[1]).forEach(([key, t]) => {
    if (gap && last.has(key) && t - last.get(key) <= gap) return;
    last.set(key, t);
    out.push([key, t]);
  });
  return out;
}

export function windowBounds(stream, intervalMs) {
  return stream.map((p, i) => [p.onset_ms, i + 1 < stream.length ? stream[i + 1].onset_ms : p.onset_ms + intervalMs]);
}

function mismatchCode(pressed, expected) {
  const [pf, pd] = splitAction(pressed);
  const [ef, ed] = splitAction(expected);
  if (pf === ef) return 'DIR';
  if (pd === ed) return 'FLG';
  return 'FLD';
}

function decisionAbs(pr, partIndex) {
  if (!pr.decision_ms || pr.decision_ms.length === 0) return null; // 파이썬의 `not pr.decision_ms`(None 또는 빈 목록)
  return pr.onset_ms + pr.decision_ms[partIndex];
}

/** 한 지시의 판정. presses는 이 지시의 창 안 입력 + 앞 지시에서 넘어온 늦은 입력(late=true), 시간순. 각 입력 = { action, t_ms, late }. */
export function classifyTrial(pr, presses) {
  const item = pr.item;
  const expected = item.expected;
  const partsExpected = [];
  const partsForbidden = new Map();
  item.parts.forEach((p, i) => {
    if (!p.negated) partsExpected.push(i);
    else partsForbidden.set(p.action, i);
  });
  const own = presses.filter((p) => !p.late);
  const res = { result: null, sub: null, early: false, rt_ms: null, extra_inputs: 0, pressed: presses.map((p) => p.action), partial: false };

  if (expected.length === 0) { // 순수 부정: 아무것도 누르지 않아야 한다
    if (presses.length === 0) { res.result = 'COR'; return res; }
    const viol = presses.find((p) => partsForbidden.has(p.action));
    if (viol !== undefined) {
      const dp = decisionAbs(pr, partsForbidden.get(viol.action));
      res.result = 'NEGV';
      res.sub = dp === null ? null : (viol.t_ms < dp ? 'hasty' : 'comprehension');
      res.rt_ms = dp === null ? null : viol.t_ms - dp;
    } else {
      res.result = 'EXT';
    }
    return res;
  }

  if (presses.length === 0) { res.result = 'OMI'; return res; }
  const viol = presses.find((p) => partsForbidden.has(p.action));
  if (viol !== undefined && !expected.includes(viol.action)) {
    const dp = decisionAbs(pr, partsForbidden.get(viol.action));
    res.result = 'NEGV';
    res.sub = dp === null ? null : (viol.t_ms < dp ? 'hasty' : 'comprehension');
    res.rt_ms = dp === null ? null : viol.t_ms - dp;
    return res;
  }

  const n = expected.length;
  const head = presses.slice(0, n);
  res.extra_inputs = !presses.some((p) => p.late) ? Math.max(0, own.length - n) : Math.max(0, presses.length - n);
  const got = head.map((p) => p.action);
  if (sameList(got, expected)) {
    if (head.some((p) => p.late)) { res.result = 'LAT'; return res; }
    res.result = 'COR';
    const dps = Array.from({ length: n }, (_, i) => decisionAbs(pr, partsExpected[i]));
    if (dps[0] !== null) {
      res.rt_ms = head[0].t_ms - dps[0];
      res.early = head.some((p, i) => p.t_ms < dps[i]);
    }
    return res;
  }
  if (got.length < n && sameList(got, expected.slice(0, got.length))) {
    res.result = 'OMI';
    res.partial = true;
    return res;
  }
  if (n === 2 && got.length === 2 && sameList(got, [...expected].reverse())) { res.result = 'ORD'; return res; }
  let j = 0;
  while (j < got.length && got[j] === expected[j]) j++; // 파이썬: 처음으로 다른 위치
  res.result = mismatchCode(got[j], expected[j]);
  return res;
}

/** 지시 목록(stream)과 입력([action, t_ms]) 전체를 판정한다. 반환: { trials, stream_extra, scoring_version }. */
export function scoreStream(stream, presses, intervalMs) {
  const clean = removeChatter(presses);
  const bounds = windowBounds(stream, intervalMs);
  const per = stream.map(() => []);
  const streamExtra = [];
  for (const [action, t] of clean) {
    const idx = bounds.findIndex(([a, b]) => a <= t && t < b);
    if (idx === -1) streamExtra.push({ action, t_ms: t });
    else per[idx].push({ action, t_ms: t, late: false });
  }
  // 늦은 반응: 앞 지시가 아직 필요로 하는 키를 다음 지시 창의 맨 앞에서 누른 경우
  for (let i = 1; i < stream.length; i++) {
    const prevExp = stream[i - 1].item.expected;
    const prevHave = per[i - 1].map((p) => p.action);
    if (prevExp.length === 0 || !sameList(prevHave, prevExp.slice(0, prevHave.length))) continue;
    const need = prevExp.slice(prevHave.length);
    const curExp = stream[i].item.expected;
    let moved = 0;
    while (
      moved < per[i].length && moved < need.length && per[i][moved].action === need[moved] &&
      !(moved === 0 && curExp.length > 0 && per[i][0].action === curExp[0])
    ) {
      per[i][moved].late = true;
      moved++;
    }
    if (moved) {
      per[i - 1].push(...per[i].slice(0, moved));
      per[i] = per[i].slice(moved);
    }
  }
  const trials = stream.map((pr, i) => {
    const r = classifyTrial(pr, per[i]);
    return {
      ...r,
      item_id: pr.item.item_id, kind: pr.item.kind, text: pr.item.text, onset_ms: pr.onset_ms, practice: pr.practice ?? false, level: pr.level ?? null,
      decision_source: pr.decision_source ?? null, expected: pr.item.expected, forbidden: pr.item.forbidden,
      press_times_ms: per[i].map((p) => p.t_ms),
    };
  });
  return { trials, stream_extra: streamExtra, scoring_version: SCORING_VERSION };
}

/** 지표. 연습 시행은 제외한다. 분모가 0이면 null(점수 아님). */
export function summarize(trials, streamExtra = 0) {
  const t = trials.filter((x) => !x.practice);
  const n = t.length;
  const cor = t.filter((x) => x.result === 'COR');
  const negTrials = t.filter((x) => x.forbidden.length > 0);
  const pure = t.filter((x) => x.kind === 'pure_neg');
  const viol = negTrials.filter((x) => x.result === 'NEGV');
  const byKind = Object.fromEntries(
    C.kinds.map((k) => [k, rate(t.filter((x) => x.kind === k && x.result === 'COR').length, t.filter((x) => x.kind === k).length)])
  );
  const rts = cor.filter((x) => x.rt_ms !== null && !x.early).map((x) => x.rt_ms);
  const count = (pred) => t.filter(pred).length;
  return {
    n_trials: n,
    accuracy: rate(cor.length, n),
    accuracy_by_kind: byKind,
    nogo_accuracy: rate(pure.filter((x) => x.result === 'COR').length, pure.length),
    negation_violation_rate: rate(viol.length, negTrials.length),
    negation_violation_hasty: viol.filter((x) => x.sub === 'hasty').length,
    negation_violation_comprehension: viol.filter((x) => x.sub === 'comprehension').length,
    early_rate_among_correct: rate(cor.filter((x) => x.early).length, cor.length),
    flag_error_rate: rate(count((x) => x.result === 'FLG' || x.result === 'FLD'), n),
    direction_error_rate: rate(count((x) => x.result === 'DIR' || x.result === 'FLD'), n),
    omission_rate: rate(count((x) => x.result === 'OMI'), n),
    error_counts: Object.fromEntries(ERROR_CODES.map((c) => [c, count((x) => x.result === c)])),
    extra_input_count: streamExtra + t.reduce((acc, x) => acc + x.extra_inputs, 0),
    rt_n: rts.length,
    rt_mean: rts.length ? fmean(rts) : null,
    rt_median: rts.length ? median(rts) : null,
    rt_sd: rts.length > 1 ? stdev(rts) : null,
  };
}
