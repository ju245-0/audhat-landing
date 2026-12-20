// 모양 방향 바꾸기 채점. legacy_python/activities/shape_direction_switch/scoring.py 를 옮긴 것(규칙은 바꾸지 않았다).
//
// 시행마다 '첫 입력'으로 판정한다(추가 입력은 개수만 센다).
// 시행 시간표: 단서 → 준비 시간 → 자극 시작 → 반응 창(자극 시작 후 150~2000 ms) → 시행 간 간격.
// 판정 코드: COR 정반응 / SWF 전환 실패(바뀐 단서 직후 이전 규칙의 키) / RMF 규칙 유지 실패(새 단서가 없거나 같은 규칙 단서인데 다른 규칙의 키) /
// WRL 규칙 안 오류(같은 규칙의 반대 키) / OMI 무반응 / EARLY 이른 반응(준비 시간 중이거나 자극 후 150 ms 미만) / LATE 늦은 반응(반응 창 뒤).
// 세션 첫 단서 직후에 다른 규칙의 키를 누르면 RMF(바뀐 단서가 아니므로).
//
// 데이터 모양: trial = { index, rule, cue_type, position, shape, direction, practice, phase } (makeTrial 로 만든다)
//             presses = [[논리 키(t, s, wu, wd), t_ms], ...]  (이 시행의 준비 시간 시작부터 다음 시행 단서 전까지, 시간순)
import constants from '../../config/activity_scoring.json';
import { fmean, median, rate, stdev } from './util.js';

const C = constants.shape_direction_switch;

export const ERROR_CODES = ['SWF', 'RMF', 'WRL', 'OMI', 'EARLY', 'LATE'];
export const SCORING_VERSION = C.scoring_version;
export const RESPONSE_WINDOW_MS = C.response_window_ms; // [150, 2000]

/** 시행 객체. 파이썬 Trial 의 stimulus_word / correct / key_under 를 값으로 채운다. */
export function makeTrial(fields) {
  const t = { practice: false, phase: null, cue_rule: null, ...fields };
  t.key_under = (rule) => (rule === 'shape' ? C.key_of_shape[t.shape] : C.key_of_direction[t.direction]);
  t.stimulus_word = `${C.shape_word[t.shape]} ${C.direction_word[t.direction]}`;
  t.correct = t.key_under(t.rule);
  return t;
}

/** words = { shape_ms, direction_ms, source } : 자극 안에서 모양/방향 낱말이 시작하는 시각. 없으면 자극 시작 기준. */
export function classifyTrial(trial, presses, stimOnsetMs, prepStartMs = null, words = null) {
  const [lo, hi] = RESPONSE_WINDOW_MS;
  const shapeOff = words?.shape_ms || 0.0;
  const dirOff = words?.direction_ms || 0.0;
  const ruleOff = trial.rule === 'shape' ? shapeOff : dirOff;
  const res = {
    result: null, rt_ms: null, rt_stim_ms: null, shape_word_onset_ms: stimOnsetMs + shapeOff, direction_word_onset_ms: stimOnsetMs + dirOff,
    word_onset_source: words?.source ?? null, pressed: null, extra_inputs: Math.max(0, presses.length - 1), other_rule_key_correct: null, early_kind: null,
  };
  if (presses.length === 0) { res.result = 'OMI'; return res; }
  const [key, t] = presses[0];
  res.pressed = key;
  const rel = t - stimOnsetMs;
  res.rt_stim_ms = rel;
  if (rel < lo) {
    res.result = 'EARLY';
    res.early_kind = rel < 0 ? 'prep' : 'post_onset';
    res.rt_ms = rel;
    return res;
  }
  if (rel > hi) { res.result = 'LATE'; res.rt_ms = rel; return res; }
  res.rt_ms = rel - ruleOff;
  if (key === trial.correct) {
    res.result = 'COR';
  } else if (C.rule_of_key[key] === trial.rule) {
    res.result = 'WRL';
  } else {
    const other = trial.rule === 'shape' ? 'direction' : 'shape';
    res.other_rule_key_correct = key === trial.key_under(other);
    res.result = trial.position === 0 && trial.cue_type === 'switch' ? 'SWF' : 'RMF';
  }
  return res;
}

/** 전 시행 판정 + 연속 오류 표시. 연습 시행도 판정하되 summarize에서 뺀다. */
export function scoreSession(trials, inputs, stimOnsetsMs, words = null) {
  const ws = words || trials.map(() => null);
  const out = trials.map((tr, i) => ({
    ...classifyTrial(tr, inputs[i], stimOnsetsMs[i], null, ws[i]),
    index: tr.index, rule: tr.rule, cue_type: tr.cue_type, position: tr.position, stimulus: tr.stimulus_word, correct_key: tr.correct,
    practice: tr.practice, phase: tr.phase, stim_onset_ms: stimOnsetsMs[i], post_switch_error_run: false,
  }));
  let inRun = false;
  for (const r of out) { // 전환 실패 뒤 정반응이 나오기 전까지 이어지는 오류는 표시만 한다(별도 오류 유형 아님)
    if (r.result === 'SWF') inRun = true;
    else if (r.result === 'COR') inRun = false;
    else if (inRun) r.post_switch_error_run = true;
  }
  return out;
}

const med = (values) => (values.length ? median(values) : null);

/** 지표. 연습 제외. 전환 비용 계산에서는 세션 첫 시행, 오류 직후 시행, 이른 반응을 뺀다. */
export function summarize(results) {
  const t = results.filter((r) => !r.practice);
  const n = t.length;
  const cor = t.filter((r) => r.result === 'COR');
  const eligible = (i) => i > 0 && t[i - 1].result === 'COR' && t[i].result !== 'EARLY';
  const idx = (cueType) => t.map((r, i) => i).filter((i) => t[i].position === 0 && t[i].cue_type === cueType && eligible(i));
  const firstSwitch = idx('switch');
  const firstRepeat = idx('repeat');
  const rtSw = firstSwitch.filter((i) => t[i].result === 'COR').map((i) => t[i].rt_ms);
  const rtRp = firstRepeat.filter((i) => t[i].result === 'COR').map((i) => t[i].rt_ms);
  const accSw = rate(firstSwitch.filter((i) => t[i].result === 'COR').length, firstSwitch.length);
  const accRp = rate(firstRepeat.filter((i) => t[i].result === 'COR').length, firstRepeat.length);
  const switchCueTrials = t.filter((r) => r.position === 0 && r.cue_type === 'switch');
  const maintTrials = t.filter((r) => r.cue_type !== 'switch' || r.position > 0);
  const rts = cor.map((r) => r.rt_ms);
  const repeatCue = t.filter((r) => r.position === 0 && r.cue_type === 'repeat');
  const count = (pred) => t.filter(pred).length;
  return {
    n_trials: n,
    accuracy: rate(cor.length, n),
    accuracy_by_rule: Object.fromEntries(C.rules.map((rule) => [rule, rate(cor.filter((r) => r.rule === rule).length, t.filter((r) => r.rule === rule).length)])),
    accuracy_switch_cue_trials: rate(switchCueTrials.filter((r) => r.result === 'COR').length, switchCueTrials.length),
    accuracy_repeat_cue_trials: rate(repeatCue.filter((r) => r.result === 'COR').length, repeatCue.length),
    switch_cost_rt_ms: !(rtSw.length && rtRp.length) ? null : med(rtSw) - med(rtRp),
    switch_cost_accuracy: accSw === null || accRp === null ? null : accRp - accSw,
    switch_cost_n: { switch: firstSwitch.length, repeat: firstRepeat.length },
    switch_failure_rate: rate(switchCueTrials.filter((r) => r.result === 'SWF').length, switchCueTrials.length),
    rule_maintenance_failure_rate: rate(maintTrials.filter((r) => r.result === 'RMF').length, maintTrials.length),
    rt_n: rts.length,
    rt_mean: rts.length ? fmean(rts) : null,
    rt_median: med(rts),
    rt_sd: rts.length > 1 ? stdev(rts) : null,
    omission_rate: rate(count((r) => r.result === 'OMI'), n),
    early_count: count((r) => r.result === 'EARLY'),
    error_counts: Object.fromEntries(ERROR_CODES.map((c) => [c, count((r) => r.result === c)])),
    extra_input_count: t.reduce((acc, r) => acc + r.extra_inputs, 0),
    post_switch_error_run_trials: count((r) => r.post_switch_error_run),
  };
}
