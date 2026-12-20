// 활동의 시행 단위 기록에서 지표값(src/config/activity_indicators.json 의 지표 id)을 계산한다.
// legacy_python/core/constructs/indicators.py 를 옮긴 것(규칙은 바꾸지 않았다).
//
// - 새 활동 3개(청기백기, 모양 방향 바꾸기, 소음 속 듣기): 저장된 시행 기록(trials 의 detail)에서 계산한다. 연습 시행은 모든 계산에서 뺀다.
// - 기존 활동: 채점 평가(evaluate 결과)에서 얻을 수 있는 것만 채운다. 값이 없으면 null(요소 점수에서 빠지고 0으로 계산하지 않는다).
// 공통 지표 rt_mean, rt_median, rt_sd 는 모든 활동에서 반응시간 목록이 있으면 채운다.
//
// 데이터 모양:
//   trial       = { detail: {...}, condition: {...}, invalid: false, outcome_label: null }   (파이썬 CommonTrial 에서 쓰는 4개 칸)
//   evaluation  = 채점 평가 결과 중 { score: {S}, insufficient, counts, n, d: {rt}, song_metrics, flag_metrics }
import { fmean, median, rate as pct, stdev } from '../scoring/util.js';
import * as cheongbaek from '../scoring/cheongbaek.js';
import * as shapeSwitch from '../scoring/shapeSwitch.js';

export const NEW_ACTIVITIES = ['cheongbaek_flags', 'shape_direction_switch', 'listening_in_noise'];

/** 반응시간 목록(null은 뺀다)의 평균, 중앙값, 표본 표준편차. 값이 없으면 null. */
export function rtStats(rts) {
  const r = rts.filter((x) => x !== null && x !== undefined);
  return {
    rt_mean: r.length ? fmean(r) : null,
    rt_median: r.length ? median(r) : null,
    rt_sd: r.length > 1 ? stdev(r) : null,
  };
}

/** 연습, 무효(invalid) 시행을 뺀 시행의 detail 목록. */
export function detailsOf(trials) {
  const out = [];
  for (const t of trials) {
    const detail = { ...(t.detail || {}) };
    if (detail.practice || (t.condition || {}).practice || t.invalid) continue;
    if (!('_trial' in detail)) detail._trial = { outcome_label: t.outcome_label ?? null, condition: { ...(t.condition || {}) } };
    out.push(detail);
  }
  return out;
}

/** 새 활동 3개의 지표값. 시행이 없으면 {}. */
export function fromTrials(activityId, trials) {
  const details = detailsOf(trials);
  if (details.length === 0) return {};
  if (activityId === 'cheongbaek_flags') {
    const s = cheongbaek.summarize(details, details.reduce((acc, d) => acc + (d.stream_extra || []).length, 0));
    const k = s.accuracy_by_kind;
    return {
      accuracy: s.accuracy, accuracy_single: k.single, accuracy_compound: k.compound, accuracy_neg_action: k.neg_action,
      accuracy_pure_neg: k.pure_neg, negation_violation_rate: s.negation_violation_rate,
      early_rate_among_correct: s.early_rate_among_correct, flag_error_rate: s.flag_error_rate,
      direction_error_rate: s.direction_error_rate, omission_rate: s.omission_rate, extra_input_count: s.extra_input_count,
      rt_mean: s.rt_mean, rt_median: s.rt_median, rt_sd: s.rt_sd,
    };
  }
  if (activityId === 'shape_direction_switch') {
    const s = shapeSwitch.summarize(details);
    return {
      accuracy: s.accuracy, accuracy_shape_rule: s.accuracy_by_rule.shape, accuracy_direction_rule: s.accuracy_by_rule.direction,
      accuracy_switch_cue_trials: s.accuracy_switch_cue_trials, accuracy_repeat_cue_trials: s.accuracy_repeat_cue_trials,
      switch_cost_rt_ms: s.switch_cost_rt_ms, switch_cost_accuracy: s.switch_cost_accuracy, switch_failure_rate: s.switch_failure_rate,
      rule_maintenance_failure_rate: s.rule_maintenance_failure_rate, omission_rate: s.omission_rate, early_count: s.early_count,
      rt_mean: s.rt_mean, rt_median: s.rt_median, rt_sd: s.rt_sd,
    };
  }
  if (activityId === 'listening_in_noise') {
    const n = details.length;
    const scores = details.map((d) => d.score).filter((x) => x !== null && x !== undefined);
    const changed = details.filter((d) => d.has_change || d._trial.condition.has_change);
    return {
      accuracy: scores.length === 0 ? null : 100.0 * fmean(scores),
      accuracy_changed_info: pct(changed.filter((d) => d.status === 'correct').length, changed.length),
      no_response_rate: pct(details.filter((d) => d.status === 'timeout' || d.status === 'dont_know').length, n),
      pre_change_rate: pct(details.filter((d) => d.error_type === 'pre_change').length, n),
      cross_info_rate: pct(details.filter((d) => d.error_type === 'cross_info').length, n),
      ...rtStats(details.map((d) => d.submit_latency_ms)),
    };
  }
  return {};
}

/** 기존 5개 활동: 채점 평가 목록(노래는 곡마다 하나)에서 얻을 수 있는 지표. configActivity = voice_react | song_word | flag_game | memory_answer | repeat_say */
export function fromEvaluations(configActivity, evaluations) {
  const scored = evaluations.filter((e) => e.score && !e.insufficient);
  if (scored.length === 0) return {};
  const out = { activity_score: fmean(scored.map((e) => e.score.S)) };
  const counts = {};
  for (const e of scored) for (const [code, n] of Object.entries(e.counts)) counts[code] = (counts[code] || 0) + n;
  const c = (code) => counts[code] || 0;
  const nTotal = scored.reduce((acc, e) => acc + e.n, 0);

  if (configActivity === 'voice_react') {
    const den = c('HIT') + c('LAT') + c('OMI') + c('WRG');
    Object.assign(out, {
      hit_rate: pct(c('HIT'), den), late_rate: pct(c('LAT'), den), omission_rate: pct(c('OMI'), den),
      wrong_key_rate: pct(c('WRG'), den), false_alarm_rate: pct(c('COM'), den + c('COM')),
    });
  } else if (configActivity === 'song_word') {
    const den = c('HIT') + c('LAT') + c('OMI');
    Object.assign(out, { hit_rate: pct(c('HIT'), den), late_rate: pct(c('LAT'), den), omission_rate: pct(c('OMI'), den), extra_input_count: Number(c('COM')) });
    const metrics = scored.map((e) => e.song_metrics || {});
    const acc = metrics.map((m) => m.report_accuracy).filter((x) => x !== null && x !== undefined);
    out.report_accuracy = acc.length === 0 ? null : 100.0 * fmean(acc);
    const hitRt = metrics.map((m) => m.rt_hit_median).filter((x) => x !== null && x !== undefined);
    const lateRt = metrics.map((m) => m.rt_late_median).filter((x) => x !== null && x !== undefined);
    out.rt_hit_median = hitRt.length ? fmean(hitRt) : null;
    out.rt_late_median = lateRt.length ? fmean(lateRt) : null;
  } else if (configActivity === 'flag_game') {
    const fm = scored.map((e) => e.flag_metrics || {});
    const items = fm.reduce((acc, m) => acc + (m.items || 0), 0);
    Object.assign(out, {
      self_correction_count: Number(fm.reduce((acc, m) => acc + (m.self_corrections || 0), 0)),
      delimiter_error_count: Number(fm.reduce((acc, m) => acc + (m.delimiter_errors || 0), 0)),
      first_correct_rate: !items ? null : (100.0 * fm.reduce((acc, m) => acc + (m.first_correct_rate || 0) * (m.items || 0), 0)) / items,
    });
  } else if (configActivity === 'memory_answer') {
    out.no_response_rate = pct(c('NRS'), nTotal);
  } else if (configActivity === 'repeat_say') {
    out.stt_hold_rate = pct(c('STT'), nTotal + c('STT'));
  }
  const rts = scored.flatMap((e) => (e.d || {}).rt || []);
  Object.assign(out, rtStats(rts));
  return out;
}
