"""활동의 시행 단위 기록에서 지표값(config/activity_indicators.json의 지표 id)을 계산한다.

- 새 활동 3개(청기백기, 모양 방향 바꾸기, 소음 속 듣기): 저장된 시행 기록(trials.json의 detail)에서 계산한다. 연습 시행은 모든 계산에서 뺀다.
- 기존 활동: 채점 평가(core.scoring.session.evaluate 결과)에서 얻을 수 있는 것만 채운다. 값이 없으면 None(요소 점수에서 빠지고 0으로 계산하지 않는다).
공통 지표 rt_mean, rt_median, rt_sd는 모든 활동에서 반응시간 목록이 있으면 채운다.
"""
from __future__ import annotations

import statistics

NEW_ACTIVITIES = ("cheongbaek_flags", "shape_direction_switch", "listening_in_noise")
CATALOG_OF_APP = {"voice_response": "voice_react", "cheonggi_baekgi": "flag_game", "dictation": "repeat_say", "recall_answer": "memory_answer", "song_word": "song_word"}


def _rt_stats(rts: list[float]) -> dict:
    rts = [r for r in rts if r is not None]
    return {"rt_mean": statistics.fmean(rts) if rts else None, "rt_median": statistics.median(rts) if rts else None,
            "rt_sd": statistics.stdev(rts) if len(rts) > 1 else None}


def _pct(num: int, den: int):
    return None if not den else 100.0 * num / den


def details_of(trials) -> list[dict]:
    """CommonTrial 목록에서 연습이 아닌 시행의 detail. 건너뜀(skip)·무효는 뺀다."""
    out = []
    for t in trials:
        detail = dict(t.detail or {})
        if detail.get("practice") or (t.condition or {}).get("practice") or t.invalid:
            continue
        detail.setdefault("_trial", {"outcome_label": t.outcome_label, "condition": dict(t.condition or {})})
        out.append(detail)
    return out


def from_trials(activity_id: str, trials) -> dict[str, float | None]:
    """새 활동 3개의 지표값."""
    details = details_of(trials)
    if not details:
        return {}
    if activity_id == "cheongbaek_flags":
        from activities.cheongbaek_flags import scoring as sc

        s = sc.summarize(details, sum(len(d.get("stream_extra") or []) for d in details))
        k = s["accuracy_by_kind"]
        return {"accuracy": s["accuracy"], "accuracy_single": k["single"], "accuracy_compound": k["compound"], "accuracy_neg_action": k["neg_action"],
                "accuracy_pure_neg": k["pure_neg"], "negation_violation_rate": s["negation_violation_rate"],
                "early_rate_among_correct": s["early_rate_among_correct"], "flag_error_rate": s["flag_error_rate"],
                "direction_error_rate": s["direction_error_rate"], "omission_rate": s["omission_rate"], "extra_input_count": s["extra_input_count"],
                "rt_mean": s["rt_mean"], "rt_median": s["rt_median"], "rt_sd": s["rt_sd"]}
    if activity_id == "shape_direction_switch":
        from activities.shape_direction_switch import scoring as sc

        s = sc.summarize(details)
        return {"accuracy": s["accuracy"], "accuracy_shape_rule": s["accuracy_by_rule"]["shape"], "accuracy_direction_rule": s["accuracy_by_rule"]["direction"],
                "accuracy_switch_cue_trials": s["accuracy_switch_cue_trials"], "accuracy_repeat_cue_trials": s["accuracy_repeat_cue_trials"],
                "switch_cost_rt_ms": s["switch_cost_rt_ms"], "switch_cost_accuracy": s["switch_cost_accuracy"], "switch_failure_rate": s["switch_failure_rate"],
                "rule_maintenance_failure_rate": s["rule_maintenance_failure_rate"], "omission_rate": s["omission_rate"], "early_count": s["early_count"],
                "rt_mean": s["rt_mean"], "rt_median": s["rt_median"], "rt_sd": s["rt_sd"]}
    if activity_id == "listening_in_noise":
        n = len(details)
        scores = [d.get("score") for d in details if d.get("score") is not None]
        changed = [d for d in details if d.get("has_change") or d["_trial"]["condition"].get("has_change")]
        return {"accuracy": None if not scores else 100.0 * statistics.fmean(scores), "accuracy_changed_info": _pct(sum(1 for d in changed if d.get("status") == "correct"), len(changed)),
                "no_response_rate": _pct(sum(1 for d in details if d.get("status") in ("timeout", "dont_know")), n),
                "pre_change_rate": _pct(sum(1 for d in details if d.get("error_type") == "pre_change"), n),
                "cross_info_rate": _pct(sum(1 for d in details if d.get("error_type") == "cross_info"), n), **_rt_stats([d.get("submit_latency_ms") for d in details])}
    return {}


def from_evaluations(config_activity: str, evaluations: list[dict]) -> dict[str, float | None]:
    """기존 5개 활동: 채점 평가 목록(노래는 곡마다 하나)에서 얻을 수 있는 지표."""
    scored = [e for e in evaluations if e.get("score") and not e.get("insufficient")]
    if not scored:
        return {}
    out: dict[str, float | None] = {"activity_score": statistics.fmean(e["score"]["S"] for e in scored)}
    counts: dict[str, int] = {}
    for e in scored:
        for code, n in e["counts"].items():
            counts[code] = counts.get(code, 0) + n
    n_total = sum(e["n"] for e in scored)
    if config_activity == "voice_react":
        den = counts.get("HIT", 0) + counts.get("LAT", 0) + counts.get("OMI", 0) + counts.get("WRG", 0)
        out.update(hit_rate=_pct(counts.get("HIT", 0), den), late_rate=_pct(counts.get("LAT", 0), den), omission_rate=_pct(counts.get("OMI", 0), den),
                   wrong_key_rate=_pct(counts.get("WRG", 0), den), false_alarm_rate=_pct(counts.get("COM", 0), den + counts.get("COM", 0)))
    elif config_activity == "song_word":
        den = counts.get("HIT", 0) + counts.get("LAT", 0) + counts.get("OMI", 0)
        out.update(hit_rate=_pct(counts.get("HIT", 0), den), late_rate=_pct(counts.get("LAT", 0), den), omission_rate=_pct(counts.get("OMI", 0), den),
                   extra_input_count=float(counts.get("COM", 0)))
        metrics = [e.get("song_metrics") or {} for e in scored]
        acc = [m["report_accuracy"] for m in metrics if m.get("report_accuracy") is not None]
        out["report_accuracy"] = None if not acc else 100.0 * statistics.fmean(acc)
        hit_rt = [m["rt_hit_median"] for m in metrics if m.get("rt_hit_median") is not None]
        late_rt = [m["rt_late_median"] for m in metrics if m.get("rt_late_median") is not None]
        out["rt_hit_median"] = statistics.fmean(hit_rt) if hit_rt else None
        out["rt_late_median"] = statistics.fmean(late_rt) if late_rt else None
    elif config_activity == "flag_game":
        fm = [e.get("flag_metrics") or {} for e in scored]
        items = sum(m.get("items", 0) for m in fm)
        out.update(self_correction_count=float(sum(m.get("self_corrections", 0) for m in fm)), delimiter_error_count=float(sum(m.get("delimiter_errors", 0) for m in fm)),
                   first_correct_rate=None if not items else 100.0 * sum((m.get("first_correct_rate") or 0) * m.get("items", 0) for m in fm) / items)
    elif config_activity == "memory_answer":
        out["no_response_rate"] = _pct(counts.get("NRS", 0), n_total)
    elif config_activity == "repeat_say":
        out["stt_hold_rate"] = _pct(counts.get("STT", 0), n_total + counts.get("STT", 0))
    rts = [v for e in scored for v in (e.get("d") or {}).get("rt", [])]
    out.update(_rt_stats(rts))
    return out
