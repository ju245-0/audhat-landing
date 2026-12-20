"""모양 방향 바꾸기 채점. 시행마다 '첫 입력'으로 판정한다(추가 입력은 개수만 센다).

시행 시간표: 단서 → 준비 시간 → 자극 시작 → 반응 창(자극 시작 후 150~2000 ms) → 시행 간 간격.
판정 코드: COR 정반응 / SWF 전환 실패(바뀐 단서 직후 이전 규칙의 키) / RMF 규칙 유지 실패(새 단서가 없거나 같은 규칙 단서인데 다른 규칙의 키) /
WRL 규칙 안 오류(같은 규칙의 반대 키) / OMI 무반응 / EARLY 이른 반응(준비 시간 중이거나 자극 후 150 ms 미만) / LATE 늦은 반응(반응 창 뒤).
세션 첫 단서 직후에 다른 규칙의 키를 누르면 RMF(바뀐 단서가 아니므로).
"""
from __future__ import annotations

import statistics

from activities.shape_direction_switch import config
from activities.shape_direction_switch.trials import Trial

ERROR_CODES = ("SWF", "RMF", "WRL", "OMI", "EARLY", "LATE")


def classify_trial(trial: Trial, presses: list[tuple[str, float]], stim_onset_ms: float, prep_start_ms: float | None = None, words: dict | None = None) -> dict:
    """presses = [(key_name, t_ms)] (이 시행의 준비 시간 시작부터 다음 시행 단서 전까지, 시간순). t_ms는 stim_onset_ms와 같은 시계."""
    lo, hi = config.RESPONSE_WINDOW_MS
    # 반응시간(rt_ms)은 지금 규칙이 필요로 하는 낱말(모양 규칙이면 모양 낱말, 방향 규칙이면 방향 낱말)이 시작한 시각부터 잰다. 자극 시작부터 잰 값은 rt_stim_ms.
    shape_off = (words or {}).get("shape_ms") or 0.0
    dir_off = (words or {}).get("direction_ms") or 0.0
    rule_off = shape_off if trial.rule == "shape" else dir_off
    res = {"result": None, "rt_ms": None, "rt_stim_ms": None, "shape_word_onset_ms": stim_onset_ms + shape_off, "direction_word_onset_ms": stim_onset_ms + dir_off,
           "word_onset_source": (words or {}).get("source"), "pressed": None, "extra_inputs": max(0, len(presses) - 1), "other_rule_key_correct": None, "early_kind": None}
    if not presses:
        res["result"] = "OMI"
        return res
    key, t = presses[0]
    res["pressed"] = key
    rel = t - stim_onset_ms
    res["rt_stim_ms"] = rel
    if rel < lo:
        res["result"] = "EARLY"
        res["early_kind"] = "prep" if rel < 0 else "post_onset"
        res["rt_ms"] = rel
        return res
    if rel > hi:
        res["result"] = "LATE"
        res["rt_ms"] = rel
        return res
    res["rt_ms"] = rel - rule_off
    if key == trial.correct:
        res["result"] = "COR"
    elif config.RULE_OF_KEY[key] == trial.rule:
        res["result"] = "WRL"
    else:
        other = "direction" if trial.rule == "shape" else "shape"
        res["other_rule_key_correct"] = key == trial.key_under(other)
        res["result"] = "SWF" if (trial.position == 0 and trial.cue_type == "switch") else "RMF"
    return res


def score_session(trials: list[Trial], inputs: list[list[tuple[str, float]]], stim_onsets_ms: list[float], words: list | None = None) -> list[dict]:
    """전 시행 판정 + 연속 오류 표시. 연습 시행도 판정하되 summarize에서 뺀다."""
    out = []
    words = words or [None] * len(trials)
    for tr, pr, onset, w in zip(trials, inputs, stim_onsets_ms, words):
        r = classify_trial(tr, pr, onset, None, w)
        r.update({"index": tr.index, "rule": tr.rule, "cue_type": tr.cue_type, "position": tr.position, "stimulus": tr.stimulus_word,
                  "correct_key": tr.correct, "practice": tr.practice, "phase": tr.phase, "stim_onset_ms": onset, "post_switch_error_run": False})
        out.append(r)
    in_run = False
    for r in out:  # 전환 실패 뒤 정반응이 나오기 전까지 이어지는 오류는 표시만 한다(별도 오류 유형 아님)
        if r["result"] == "SWF":
            in_run = True
        elif r["result"] == "COR":
            in_run = False
        elif in_run:
            r["post_switch_error_run"] = True
    return out


def _rate(num: int, den: int) -> float | None:
    return None if den == 0 else 100.0 * num / den


def _median(values: list[float]) -> float | None:
    return statistics.median(values) if values else None


def summarize(results: list[dict]) -> dict:
    """지표. 연습 제외. 전환 비용 계산에서는 세션 첫 시행, 오류 직후 시행, 이른 반응을 뺀다."""
    t = [r for r in results if not r["practice"]]
    n = len(t)
    cor = [r for r in t if r["result"] == "COR"]

    def eligible(i: int) -> bool:
        r = t[i]
        return i > 0 and t[i - 1]["result"] == "COR" and r["result"] != "EARLY"

    first_switch = [i for i, r in enumerate(t) if r["position"] == 0 and r["cue_type"] == "switch" and eligible(i)]
    first_repeat = [i for i, r in enumerate(t) if r["position"] == 0 and r["cue_type"] == "repeat" and eligible(i)]
    rt_sw = [t[i]["rt_ms"] for i in first_switch if t[i]["result"] == "COR"]
    rt_rp = [t[i]["rt_ms"] for i in first_repeat if t[i]["result"] == "COR"]
    acc_sw = _rate(sum(1 for i in first_switch if t[i]["result"] == "COR"), len(first_switch))
    acc_rp = _rate(sum(1 for i in first_repeat if t[i]["result"] == "COR"), len(first_repeat))
    switch_cue_trials = [r for r in t if r["position"] == 0 and r["cue_type"] == "switch"]
    maint_trials = [r for r in t if r["cue_type"] != "switch" or r["position"] > 0]
    rts = [r["rt_ms"] for r in cor]
    return {
        "n_trials": n,
        "accuracy": _rate(len(cor), n),
        "accuracy_by_rule": {rule: _rate(sum(1 for r in cor if r["rule"] == rule), sum(1 for r in t if r["rule"] == rule)) for rule in config.RULES},
        "accuracy_switch_cue_trials": _rate(sum(1 for r in switch_cue_trials if r["result"] == "COR"), len(switch_cue_trials)),
        "accuracy_repeat_cue_trials": _rate(sum(1 for r in t if r["position"] == 0 and r["cue_type"] == "repeat" and r["result"] == "COR"), sum(1 for r in t if r["position"] == 0 and r["cue_type"] == "repeat")),
        "switch_cost_rt_ms": None if not (rt_sw and rt_rp) else _median(rt_sw) - _median(rt_rp),
        "switch_cost_accuracy": None if acc_sw is None or acc_rp is None else acc_rp - acc_sw,
        "switch_cost_n": {"switch": len(first_switch), "repeat": len(first_repeat)},
        "switch_failure_rate": _rate(sum(1 for r in switch_cue_trials if r["result"] == "SWF"), len(switch_cue_trials)),
        "rule_maintenance_failure_rate": _rate(sum(1 for r in maint_trials if r["result"] == "RMF"), len(maint_trials)),
        "rt_n": len(rts),
        "rt_mean": statistics.fmean(rts) if rts else None,
        "rt_median": _median(rts),
        "rt_sd": statistics.stdev(rts) if len(rts) > 1 else None,
        "omission_rate": _rate(sum(1 for r in t if r["result"] == "OMI"), n),
        "early_count": sum(1 for r in t if r["result"] == "EARLY"),
        "error_counts": {c: sum(1 for r in t if r["result"] == c) for c in ERROR_CODES},
        "extra_input_count": sum(r["extra_inputs"] for r in t),
        "post_switch_error_run_trials": sum(1 for r in t if r["post_switch_error_run"]),
    }
