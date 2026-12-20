"""청기백기 채점. 지시를 일정 간격으로 이어서 들려 주므로 입력 흐름 전체를 지시별 창으로 나눠 판정한다.

- 창: 지시 i의 창은 [i의 시작, i+1의 시작). 마지막 지시는 [시작, 시작+interval_ms).
- 결정점: 동사 어미가 갈리는 시각. 반응시간(RT)은 결정점부터 잰다.
- 판정 코드: COR 정반응 / OMI 무반응 / NEGV 부정 위반(sub=hasty 결정점 전, comprehension 결정점 후) /
  FLG 깃발 오류 / DIR 방향 오류 / FLD 깃발+방향 오류 / ORD 순서 오류 / LAT 늦은 반응(앞 지시의 키를 다음 지시 시작 뒤에 누름) /
  EXT 부정 지시에서 금지 키가 아닌 키를 누름. 지시에 속하지 않는 입력은 stream_extra, 정답 개수를 넘는 입력은 trial의 extra_inputs.
- 정반응인데 결정점보다 빨리 누르면 정답이며 early=True로 표시한다.
"""
from __future__ import annotations

import statistics
from dataclasses import dataclass, field

from activities.cheongbaek_flags import config
from activities.cheongbaek_flags.items import Item, split_action

ERROR_CODES = ("OMI", "NEGV", "FLG", "DIR", "FLD", "ORD", "LAT", "EXT")


@dataclass
class Presented:
    item: Item
    onset_ms: float
    decision_ms: list[float] | None = None  # 부분별 결정점(지시 시작 기준 ms). 없으면 결정점 지표는 비운다
    decision_source: str | None = None
    practice: bool = False
    level: int | None = None


@dataclass
class Press:
    action: str  # 논리 키(bu, bd, wu, wd)
    t_ms: float
    late: bool = False


def remove_chatter(presses: list[tuple[str, float]], chatter_ms: float | None = None) -> list[tuple[str, float]]:
    """같은 키가 chatter_ms 안에 다시 들어오면 채터링으로 보고 뺀다."""
    gap = config.CHATTER_MS if chatter_ms is None else chatter_ms
    out: list[tuple[str, float]] = []
    last: dict[str, float] = {}
    for key, t in sorted(presses, key=lambda x: x[1]):
        if gap and key in last and t - last[key] <= gap:
            continue
        last[key] = t
        out.append((key, t))
    return out


def window_bounds(stream: list[Presented], interval_ms: float) -> list[tuple[float, float]]:
    out = []
    for i, p in enumerate(stream):
        end = stream[i + 1].onset_ms if i + 1 < len(stream) else p.onset_ms + interval_ms
        out.append((p.onset_ms, end))
    return out


def _mismatch_code(pressed: str, expected: str) -> str:
    pf, pd = split_action(pressed)
    ef, ed = split_action(expected)
    if pf == ef:
        return "DIR"
    if pd == ed:
        return "FLG"
    return "FLD"


def _decision_abs(pr: Presented, part_index: int) -> float | None:
    if not pr.decision_ms:
        return None
    return pr.onset_ms + pr.decision_ms[part_index]


def classify_trial(pr: Presented, presses: list[Press]) -> dict:
    """한 지시의 판정. presses는 이 지시의 창 안 입력 + 앞 지시에서 넘어온 늦은 입력(late=True), 시간순."""
    item = pr.item
    expected, forbidden = item.expected, item.forbidden
    parts_expected = [i for i, p in enumerate(item.parts) if not p.negated]
    parts_forbidden = {p.action: i for i, p in enumerate(item.parts) if p.negated}
    own = [p for p in presses if not p.late]
    keys = [p.action for p in presses]
    res = {"result": None, "sub": None, "early": False, "rt_ms": None, "extra_inputs": 0, "pressed": keys, "partial": False}

    if not expected:  # 순수 부정: 아무것도 누르지 않아야 한다
        if not presses:
            res["result"] = "COR"
            return res
        viol = next((p for p in presses if p.action in parts_forbidden), None)
        if viol is not None:
            dp = _decision_abs(pr, parts_forbidden[viol.action])
            res["result"] = "NEGV"
            res["sub"] = None if dp is None else ("hasty" if viol.t_ms < dp else "comprehension")
            res["rt_ms"] = None if dp is None else viol.t_ms - dp
        else:
            res["result"] = "EXT"
        return res

    if not presses:
        res["result"] = "OMI"
        return res
    viol = next((p for p in presses if p.action in parts_forbidden), None)
    if viol is not None and viol.action not in expected:
        dp = _decision_abs(pr, parts_forbidden[viol.action])
        res["result"] = "NEGV"
        res["sub"] = None if dp is None else ("hasty" if viol.t_ms < dp else "comprehension")
        res["rt_ms"] = None if dp is None else viol.t_ms - dp
        return res

    n = len(expected)
    head = presses[:n]
    res["extra_inputs"] = max(0, len(own) - n) if not any(p.late for p in presses) else max(0, len(presses) - n)
    got = [p.action for p in head]
    if got == expected:
        if any(p.late for p in head):
            res["result"] = "LAT"
            return res
        res["result"] = "COR"
        dps = [_decision_abs(pr, parts_expected[i]) for i in range(n)]
        if dps[0] is not None:
            res["rt_ms"] = head[0].t_ms - dps[0]
            res["early"] = any(p.t_ms < dp for p, dp in zip(head, dps))
        return res
    if len(got) < n and got == expected[: len(got)]:
        res["result"] = "OMI"
        res["partial"] = True
        return res
    if n == 2 and len(got) == 2 and got == expected[::-1]:
        res["result"] = "ORD"
        return res
    j = next(i for i in range(len(got)) if got[i] != expected[i])
    res["result"] = _mismatch_code(got[j], expected[j])
    return res


def score_stream(stream: list[Presented], presses: list[tuple[str, float]], interval_ms: float) -> dict:
    """지시 목록(stream)과 입력(action, t_ms) 전체를 판정한다. 반환: {"trials": [...], "stream_extra": [...]}."""
    clean = remove_chatter(presses)
    bounds = window_bounds(stream, interval_ms)
    per: list[list[Press]] = [[] for _ in stream]
    stream_extra: list[dict] = []
    for action, t in clean:
        idx = next((i for i, (a, b) in enumerate(bounds) if a <= t < b), None)
        if idx is None:
            stream_extra.append({"action": action, "t_ms": t})
        else:
            per[idx].append(Press(action, t))
    # 늦은 반응: 앞 지시가 아직 필요로 하는 키를 다음 지시 창의 맨 앞에서 누른 경우
    for i in range(1, len(stream)):
        prev_item = stream[i - 1].item
        prev_exp = prev_item.expected
        prev_have = [p.action for p in per[i - 1]]
        if not prev_exp or prev_have != prev_exp[: len(prev_have)]:
            continue
        need = prev_exp[len(prev_have):]
        cur_exp = stream[i].item.expected
        moved = 0
        while moved < len(per[i]) and moved < len(need) and per[i][moved].action == need[moved] and not (moved == 0 and cur_exp and per[i][0].action == cur_exp[0]):
            per[i][moved].late = True
            moved += 1
        if moved:
            per[i - 1].extend(per[i][:moved])
            per[i] = per[i][moved:]
    trials = []
    for pr, ps in zip(stream, per):
        r = classify_trial(pr, ps)
        r.update({"item_id": pr.item.item_id, "kind": pr.item.kind, "text": pr.item.text, "onset_ms": pr.onset_ms, "practice": pr.practice, "level": pr.level,
                  "decision_source": pr.decision_source, "expected": pr.item.expected, "forbidden": pr.item.forbidden,
                  "press_times_ms": [p.t_ms for p in ps]})
        trials.append(r)
    return {"trials": trials, "stream_extra": stream_extra, "scoring_version": config.SCORING_VERSION}


def _rate(num: int, den: int) -> float | None:
    return None if den == 0 else 100.0 * num / den


def summarize(trials: list[dict], stream_extra: int = 0) -> dict:
    """지표. 연습 시행은 제외한다. 분모가 0이면 None(점수 아님)."""
    t = [x for x in trials if not x.get("practice")]
    n = len(t)
    cor = [x for x in t if x["result"] == "COR"]
    neg_trials = [x for x in t if x["forbidden"]]
    pure = [x for x in t if x["kind"] == "pure_neg"]
    viol = [x for x in neg_trials if x["result"] == "NEGV"]
    by_kind = {k: _rate(sum(1 for x in t if x["kind"] == k and x["result"] == "COR"), sum(1 for x in t if x["kind"] == k)) for k in config.KINDS}
    rts = [x["rt_ms"] for x in cor if x["rt_ms"] is not None and not x["early"]]
    out = {
        "n_trials": n,
        "accuracy": _rate(len(cor), n),
        "accuracy_by_kind": by_kind,
        "nogo_accuracy": _rate(sum(1 for x in pure if x["result"] == "COR"), len(pure)),
        "negation_violation_rate": _rate(len(viol), len(neg_trials)),
        "negation_violation_hasty": sum(1 for x in viol if x["sub"] == "hasty"),
        "negation_violation_comprehension": sum(1 for x in viol if x["sub"] == "comprehension"),
        "early_rate_among_correct": _rate(sum(1 for x in cor if x["early"]), len(cor)),
        "flag_error_rate": _rate(sum(1 for x in t if x["result"] in ("FLG", "FLD")), n),
        "direction_error_rate": _rate(sum(1 for x in t if x["result"] in ("DIR", "FLD")), n),
        "omission_rate": _rate(sum(1 for x in t if x["result"] == "OMI"), n),
        "error_counts": {c: sum(1 for x in t if x["result"] == c) for c in ERROR_CODES},
        "extra_input_count": stream_extra + sum(x["extra_inputs"] for x in t),
        "rt_n": len(rts),
        "rt_mean": statistics.fmean(rts) if rts else None,
        "rt_median": statistics.median(rts) if rts else None,
        "rt_sd": statistics.stdev(rts) if len(rts) > 1 else None,
    }
    return out
