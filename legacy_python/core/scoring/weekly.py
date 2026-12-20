"""주간 요소별 결산(설계안 11절). 활동 점수를 평균내지 않고, 그 주의 모든 유효 시행에서 요소별 오류 부담을 다시 모은다.

- 테스트 세션은 제외한다(config test_mode.exclude_session_from_weekly).
- 요소 비율 R(k) = L(k) / X(k): audhat_score.weekly()(참조 구현)와 같은 규칙. 원자료(건수)를 함께 돌려준다.
- 버튼 반응 활동만 RT 중앙값·변동성을 활동별로 따로 보인다. 음성 활동 발화 지연은 쓰지 않는다.
- 전주 비교는 값만 나란히(향상/악화 판정 없음).
"""
from __future__ import annotations

import statistics
from datetime import date, timedelta
from typing import Any

from core.constructs import indicators as construct_indicators
from core.constructs.element_scores import element_scores
from core.scoring import records
from core.scoring.engine import APP_TO_CONFIG, ELEMENT_KEYS, load_config, score_module
from core.scoring.session import INSUFFICIENT, evaluate

BUTTON_ACTIVITIES = ("voice_react", "song_word", "flag_game")
APP_ACTIVITIES = ("voice_response", "cheonggi_baekgi", "dictation", "recall_answer", "song_word")


def week_range(today: date) -> tuple[date, date]:
    start = today - timedelta(days=today.weekday())  # 월요일
    return start, start + timedelta(days=6)


def load_session_evaluations(repository, user_id: str, start: date, end: date, cfg: dict,
                             activities=APP_ACTIVITIES) -> list[dict]:
    """기간 안의 채점 기록을 평가한다(정정 반영). 테스트 세션 표시는 그대로 두고 결산에서 거른다."""
    out = []
    for app_aid in activities:
        for session_date, folder, payload in repository.session_folders(user_id, app_aid):
            day = date.fromisoformat(session_date)
            if not (start <= day <= end):
                continue
            for part, record in records.load_records(folder):  # 노래 속 단어는 곡마다 채점 기록이 하나씩 있다
                corrections = records.effective_corrections(records.load_correction_log(folder, part))
                out.append({"activity_id": app_aid, "config_activity": record["config_activity"], "session_id": payload["session_id"],
                            "date": session_date, "test_mode": bool(record.get("test_mode") or payload.get("test_mode")),
                            "evaluation": evaluate(cfg, record, corrections), "corrections": len(corrections), "part": part})
    return out


def load_new_activity_items(repository, user_id: str, start: date, end: date) -> list[dict]:
    """[v2] 새 활동 3개(테스트·시연 모드 전용)의 세션별 지표값. 시행 기록(trials.json)에서 계산한다."""
    from core.integration.schema import CommonTrial
    import json

    out = []
    for aid in construct_indicators.NEW_ACTIVITIES:
        for session_date, folder, payload in repository.session_folders(user_id, aid):
            if not (start <= date.fromisoformat(session_date) <= end):
                continue
            try:
                trials = [CommonTrial.from_dict(t) for t in json.loads((folder / "trials.json").read_text(encoding="utf-8"))]
            except (OSError, ValueError, TypeError):
                continue
            out.append({"activity_id": aid, "date": session_date, "test_mode": bool(payload.get("test_mode")), "indicators": construct_indicators.from_trials(aid, trials)})
    return out


def week_elements(cfg: dict, used: list[dict], new_items: list[dict]) -> dict:
    """요소별 주간 값 = 정규화한 지표값의 가중 평균. 지표값은 그 주 세션들의 평균을 쓴다(core/constructs/element_scores.py).
    가중치가 전부 0인 요소는 "가중치 미설정", 가중치는 있는데 이번 주 자료가 없으면 "자료 부족"."""
    buckets: dict[str, dict[str, list[float]]] = {}
    for s in used:
        ev = s["evaluation"]
        if ev["insufficient"]:
            continue
        cat = s["config_activity"]
        for ind, value in construct_indicators.from_evaluations(cat, [ev]).items():
            if value is not None:
                buckets.setdefault(cat, {}).setdefault(ind, []).append(value)
    for item in new_items:
        for ind, value in item["indicators"].items():
            if value is not None:
                buckets.setdefault(item["activity_id"], {}).setdefault(ind, []).append(value)
    indicators = {aid: {ind: statistics.fmean(vals) for ind, vals in inds.items()} for aid, inds in buckets.items()}
    result = element_scores(indicators, cfg)
    out = {}
    for k in ELEMENT_KEYS:
        r = result[k]
        if r["status"] == "unset":
            out[k] = cfg["report"]["unset_weight_label"]
        elif r["status"] == "no_data":
            out[k] = INSUFFICIENT
        else:
            out[k] = {"score": r["score"], "index": r["score"], "R": 1 - r["score"] / 100}
    return out


def summarize(cfg: dict, sessions: list[dict], start: date, end: date, new_items: list[dict] | None = None) -> dict:
    sm = score_module()
    excluded_test = [s for s in sessions if s["test_mode"] and cfg["test_mode"]["exclude_session_from_weekly"]]
    used = [s for s in sessions if s not in excluded_test]
    events, skipped = [], []
    valid_by_activity: dict[str, int] = {}
    quality_totals = {"INP": 0, "UNA": 0, "ALN": 0, "STT": 0}
    for s in used:
        ev = s["evaluation"]
        quality = ev["quality"]["flags"]
        quality_totals["INP"] += quality.get("INP", 0)
        quality_totals["UNA"] += quality.get("UNA", 0)
        quality_totals["ALN"] += quality.get("ALN", 0)
        quality_totals["STT"] += quality.get("STT_hold_or_excluded", 0)
        if ev["insufficient"]:
            skipped.append({"activity_id": s["activity_id"], "session_id": s["session_id"], "reason": ev["insufficient"]})
            continue
        events.append({s["config_activity"]: ev["d"]})
        valid_by_activity[s["activity_id"]] = valid_by_activity.get(s["activity_id"], 0) + ev["n"]
    L_tot = {k: 0.0 for k in ELEMENT_KEYS}
    X_tot = {k: 0.0 for k in ELEMENT_KEYS}
    new_used = [i for i in (new_items or []) if not (i["test_mode"] and cfg["test_mode"]["exclude_session_from_weekly"])]
    elements = week_elements(cfg, used, new_used)  # [v2] 요소 점수 = 정규화한 지표의 가중 평균
    if events:
        multipliers = cfg["weekly"]["activity_multiplier"]
        for ev_dict in events:
            for aid, data in ev_dict.items():
                res, _ = sm.score(cfg, {aid: data})
                for k in ELEMENT_KEYS:
                    L_tot[k] += multipliers.get(aid, 1.0) * res[aid]["L"][k]
                    X_tot[k] += multipliers.get(aid, 1.0) * res[aid]["X"][k]
    days_done = sorted({s["date"] for s in used})
    all_days = [(start + timedelta(days=i)).isoformat() for i in range((end - start).days + 1)]
    return {
        "period": [start.isoformat(), end.isoformat()], "elements": elements, "L": L_tot, "X": X_tot,
        "valid_trials": valid_by_activity, "valid_total": sum(valid_by_activity.values()),
        "excluded": {**quality_totals, "test_sessions": len(excluded_test), "insufficient_sessions": len(skipped)},
        "insufficient": skipped, "days_done": days_done, "days_missing": [d for d in all_days if d not in days_done],
        "rt": _rt_by_activity(cfg, used), "sus_drift": _sus_drift(cfg, used), "sessions": len(used),
        "raw_counts": _raw_counts(used),
    }


def _raw_counts(used: list[dict]) -> dict[str, dict[str, int]]:
    out: dict[str, dict[str, int]] = {}
    for s in used:
        bucket = out.setdefault(s["activity_id"], {})
        for code, n in s["evaluation"]["counts"].items():
            bucket[code] = bucket.get(code, 0) + n
    return out


def _rt_by_activity(cfg: dict, used: list[dict]) -> dict[str, dict]:
    """버튼 반응 활동만(누름 기준). 음성 활동의 발화 시작 지연은 쓰지 않는다."""
    out: dict[str, dict] = {}
    for s in used:
        if s["config_activity"] not in BUTTON_ACTIVITIES:
            continue
        ev = s["evaluation"]
        out.setdefault(s["activity_id"], {"rts": []})["rts"] += ev["d"]["rt"]
    metric = cfg["scoring"]["rt_metric"]
    result = {}
    for aid, data in out.items():
        rts = data["rts"]
        act = cfg["activities"][APP_TO_CONFIG[aid]]
        rt_cfg = act.get("rt") or {}
        min_n = rt_cfg["min_trials"] if rt_cfg.get("min_trials") is not None else metric.get("min_trials")
        entry: dict[str, Any] = {"n": len(rts), "median": statistics.median(rts) if rts else None, "cv": None}
        if rts and min_n is not None and len(rts) >= min_n and statistics.mean(rts):
            entry["cv"] = statistics.pstdev(rts) / statistics.mean(rts)
        else:
            entry["note"] = INSUFFICIENT
        result[aid] = entry
    return result


def _sus_drift(cfg: dict, used: list[dict]) -> dict | None:
    """세션별 (후반 − 초반) 정확도·누락률 차이의 주 단위 중앙값(버튼 반응 활동만)."""
    cfg_drift = cfg["weekly"].get("sus_drift") or {}
    if not cfg_drift.get("enabled"):
        return None
    acc, omi = [], []
    for s in used:
        seg = s["evaluation"].get("segments")
        if not seg or len(seg) < 2 or s["config_activity"] not in BUTTON_ACTIVITIES:
            continue
        first, second = seg[0], seg[1]
        if None in (first["accuracy"], second["accuracy"], first["omission_rate"], second["omission_rate"]):
            continue
        acc.append(second["accuracy"] - first["accuracy"])
        omi.append(second["omission_rate"] - first["omission_rate"])
    if not acc:
        return None
    return {"sessions": len(acc), "accuracy_change": statistics.median(acc), "omission_rate_change": statistics.median(omi)}


def weekly_for_user(repository, user_id: str, today: date, cfg: dict | None = None) -> dict:
    """이번 주와 지난주의 요소별 값을 나란히(해석 문구 없음)."""
    cfg = cfg or load_config()
    this_start, this_end = week_range(today)
    prev_start, prev_end = this_start - timedelta(days=7), this_start - timedelta(days=1)
    this_week = summarize(cfg, load_session_evaluations(repository, user_id, this_start, this_end, cfg), this_start, this_end,
                          load_new_activity_items(repository, user_id, this_start, this_end))
    prev_week = summarize(cfg, load_session_evaluations(repository, user_id, prev_start, prev_end, cfg), prev_start, prev_end,
                          load_new_activity_items(repository, user_id, prev_start, prev_end))
    return {"this_week": this_week, "previous_week": prev_week, "compare": cfg["weekly"]["compare_previous_week"]}
