"""한 세션의 원자료 -> 자동 분류 -> (상담가 정정 반영) -> 점수·요소·품질 평가.

- 분류는 `classifiers`(audhat_engine.js의 포트)가 자동으로 한다. 사람이 분류하는 곳은 없다.
- 상담가 정정은 원본(자동 분류)을 바꾸지 않고 별도 목록(corrections)으로 받아, 평가할 때만 덧씌운다.
- 점수 계산은 audhat_score.py(참조 구현)의 score()를 그대로 쓴다.
- 입력·장치 오류(INP), 미배정 입력(UNA), 정렬 실패(ALN), STT 불일치는 점수에서 제외하고 품질 플래그로만 센다.
- 점수는 참고용 초안이며 원자료 건수가 먼저 보이도록 `counts`를 따로 둔다.
"""
from __future__ import annotations

import statistics
from copy import deepcopy
from typing import Any

from core.scoring import classifiers as cl
from core import difficulty
from core.scoring.engine import APP_TO_CONFIG, DRAFT_LABEL, ELEMENT_KEYS, config_info, load_config, score_module, window_params

INSUFFICIENT = "자료 부족"
SCHEMA = "audhat-scoring-record/1"

# 상담가가 정정으로 고를 수 있는 판정(오류 코드 목록, 빈 목록 = 오류 없음)
CORRECTION_CHOICES = {
    "voice_react": {"HIT(정반응)": [], "LAT(지연 정반응)": ["LAT"], "OMI(누락)": ["OMI"], "WRG(오답키)": ["WRG"], "COM(추가 입력)": ["COM"]},
    "flag_game": {"정답": [], "SHT": ["SHT"], "INS": ["INS"], "WRG": ["WRG"], "NEG": ["NEG"], "EXT": ["EXT"], "NRS": ["NRS"],
                  "WRG+SHT": ["WRG", "SHT"], "WRG+INS": ["WRG", "INS"]},
    "repeat_say": {"정확": [], "DEL": ["DEL"], "ADD": ["ADD"], "ORD": ["ORD"], "NRS": ["NRS"], "DEL+ADD": ["DEL", "ADD"]},
    "memory_answer": {"정답": [], "WRG": ["WRG"], "NRS": ["NRS"]},
    "song_word": {"HIT": [], "LAT": ["LAT"], "OMI": ["OMI"]},  # 정답(목표 단어) 하나의 판정
}
# 노래 속 단어 찾기의 추가 입력 하나에 대한 정정: 추가 입력으로 유지하거나, 점수에서 뺀다
SONG_EXTRA_CHOICES = {"추가 입력(유지)": ["COM"], "점수에서 제외": []}


# ---------------------------------------------------------------- 자동 분류
def classify(cfg: dict, config_aid: str, raw: dict, confirmed: set[int] | None = None) -> list[dict]:
    """원자료로 분류기를 돌린다. 결과는 분류기 출력(원본)의 목록(목소리 반응하기는 문제마다 1개, 나머지는 1개)."""
    if config_aid == "voice_react":
        out = []
        for problem in raw["problems"]:
            inp = {"windowMs": problem["windowMs"], "lateEndMs": problem["lateEndMs"], "marginMs": problem.get("marginMs"), "utterances": problem["utterances_in"],
                   "presses": problem["presses"], "refSpeaker": problem["reference_speaker"]}
            res = cl.voice_react(cfg, inp)
            res["problem_index"] = problem["problem_index"]
            out.append(res)
        return out
    if config_aid == "flag_game":
        trials = [{"instr": t["instr"], "resp": t["resp"], "rt": t["rt"]} for t in raw["trials"]]
        return [cl.flag_game(cfg, trials)]
    if config_aid == "repeat_say":
        return [cl.repeat_say(cfg, raw["rows"], confirmed)]
    if config_aid == "memory_answer":
        return [cl.memory_answer(cfg, raw["rows"])]
    if config_aid == "song_word":
        inp = raw["input"]
        if inp.get("windowMs") is None or inp.get("lateTolMs") is None:
            # 반응 창 길이 또는 늦은 구간 폭이 없으면 분류하지 않고 점수도 계산하지 않는다("자료 부족"). 입력은 그대로 보존된다.
            return [{"n": len(inp["targets"]), "n_rep": 0, "report": None, "errors": [], "rt": [], "rt_hit": [], "rt_late": [], "rows": [],
                     "notes": ["hit 범위 또는 late 범위 길이가 없어 분류하지 않음"],
                     "counts": {"HIT": 0, "LAT": 0, "OMI": 0, "COM": 0, "INP": 0}, "rates": {}, "segments": []}]
        return [cl.song_word(cfg, inp)]
    raise KeyError(config_aid)


def _song_key(kind: str, t: float) -> str:
    """항목 키: 목표(정답) = T<시각>, 추가 입력 = E<입력 시각>."""
    return ("T" if kind in ("목표", "T") else "E") + f"{t:g}"


def _item_of(config_aid: str, detail: str, problem_index: int | None = None) -> str | None:
    """분류기 detail 문구의 번호로 항목 키를 만든다(분류기는 JS와 같게 두기 위해 항목 키를 내지 않는다)."""
    import re

    if config_aid == "voice_react":
        m = re.match(r"발화 (\d+)", detail)
        return f"p{problem_index}u{m.group(1)}" if m else None
    if config_aid == "flag_game":
        m = re.match(r"시행 (\d+)", detail)
        return f"t{m.group(1)}" if m else None
    if config_aid == "song_word":
        m = re.match(r"(목표|추가 입력) (\d+(?:\.\d+)?) ms", detail)
        return _song_key(m.group(1), float(m.group(2))) if m else ("report" if detail.startswith("보고 ") else None)
    if config_aid == "repeat_say":
        m = re.match(r"문장 (\d+)", detail)
        return f"s{m.group(1)}" if m else None
    if config_aid == "memory_answer":
        m = re.match(r"질문 (\d+)", detail)
        return f"q{m.group(1)}" if m else None
    return None


def _item_rows(config_aid: str, results: list[dict]) -> list[dict]:
    """화면용 항목 목록(원본 자동 판정). item 키는 정정의 대상 식별자."""
    rows: list[dict] = []
    for res in results:
        pi = res.get("problem_index")
        for r in res["rows"]:
            if config_aid == "voice_react":
                if not isinstance(r["발화"], int):
                    continue
                rows.append({"item": f"p{pi}u{r['발화']}", "label": f"문제 {pi + 1} · 발화 {r['발화']} ({r['화자']}, {r['전환']})",
                             "input": r["입력"], "auto": r["판정"], "rt": r["RT"], "note": r["비고"], "expected": r["정답키"]})
            elif config_aid == "flag_game":
                rows.append({"item": f"t{r['시행']}", "label": f"시행 {r['시행']} ({r['지시']})", "input": r["응답"], "auto": r["태그"],
                             "rt": None, "note": r["지시별"], "expected": ""})
            elif config_aid == "repeat_say":
                auto = r["상태"] if r["상태"] != "자동 채점" else "/".join(
                    [x for x, v in (("DEL", r["DEL"]), ("ADD", r["ADD"]), ("ORD", r["ORD"])) if v != "—"]) or ("NRS" if r["비고"] == "NRS" else "정확")
                rows.append({"item": f"s{r['문장']}", "label": f"문장 {r['문장']}", "input": r["응답"], "auto": auto, "rt": None,
                             "note": r["비고"], "expected": r["원문"], "confidence": r["신뢰도"], "hold": r["상태"] != "자동 채점"})
            elif config_aid == "memory_answer":
                rows.append({"item": f"q{r['질문']}", "label": f"질문 {r['질문']} ({r['유형']})", "input": r["응답"], "auto": r["판정"], "rt": None,
                             "note": " ".join(x for x in (r["태그"], r["비고"]) if x), "expected": r["허용답"]})
            elif config_aid == "song_word":
                special = r["기회"] == "—"  # 입력 오류(INP): 점수에서 제외, 정정 대상 아님
                extra = r["기회"] == "추가 입력"
                key = f"x{len(rows) + 1}" if special else _song_key(r["기회"], r["시각"])
                label = f"{r['판정']} (점수 제외)" if special else (f"추가 입력 {r['시각']:g} ms" if extra else f"정답 {r['시각']:g} ms")
                rows.append({"item": key, "label": label, "input": r["입력"], "auto": r["판정"], "rt": r["RT"], "note": r["비고"],
                             "expected": "" if special else ("누르지 않음" if extra else "Space"), "excluded": special, "extra": extra})
    return rows


# ---------------------------------------------------------------- 집계 (+ 정정)
def _tag_errors(config_aid: str, results: list[dict]) -> list[dict]:
    errors: list[dict] = []
    for res in results:
        pi = res.get("problem_index")
        for e in res["errors"]:
            tagged = dict(e)
            tagged["item"] = _item_of(config_aid, e.get("detail", ""), pi)
            errors.append(tagged)
    return errors


def _rt_items(cfg: dict, config_aid: str, results: list[dict], raw: dict) -> list[tuple[str | None, float]]:
    """RT를 항목과 묶는다. 정정된 항목의 RT는 빼기 위해서다."""
    out: list[tuple[str | None, float]] = []
    for res in results:
        if config_aid == "voice_react":
            pi = res["problem_index"]
            for r in res["rows"]:
                if isinstance(r["발화"], int) and r["판정"] in ("HIT", "LAT") and r["RT"] is not None:
                    out.append((f"p{pi}u{r['발화']}", r["RT"]))
        elif config_aid == "flag_game":
            min_rt_ms = (cfg["activities"]["flag_game"].get("rt") or {}).get("min_rt_ms")
            for r in res["rows"]:
                trial = raw["trials"][r["시행"] - 1]
                tags = r["태그"].split(", ")
                if (r["응답"] != "(없음)" and all(t == "정답" for t in tags) and trial.get("rt") is not None
                        and any(i["type"] == "pos" for i in trial["instr"]) and (min_rt_ms is None or trial["rt"] >= min_rt_ms)):
                    out.append((f"t{r['시행']}", trial["rt"]))
        elif config_aid == "song_word":
            for r in res["rows"]:
                if r["기회"] == "목표" and r["RT"] is not None and r["판정"] in ("HIT", "LAT"):
                    out.append((_song_key("목표", r["시각"]), r["RT"]))
    return out


def _size_for(config_aid: str, item: str, code: str, n_codes: int, raw: dict, cfg: dict) -> float | None:
    """정정으로 새로 만든 오류 이벤트의 크기. None이면 config의 기본 크기(severity)를 쓴다."""
    if config_aid == "flag_game":  # 오류 1건 = 지시 1개(무응답은 문항의 지시 수). 오류가 하나라도 있으면 그 문항은 오답이다
        if code == "NRS":
            return float(len(raw["trials"][int(item[1:]) - 1]["instr"]))
        return 1.0
    if config_aid == "song_word" and code == "LAT":
        return 1 - ((cfg["activities"]["song_word"].get("late_hit") or {}).get("weight", 0.5))  # late는 late_weight만큼만 정답으로 인정
    if config_aid == "repeat_say":
        idx = int(item[1:]) - 1
        words = len(cl._norm(raw["rows"][idx]["ref"]))
        return min(1.0, n_codes / words) / n_codes if words else 1.0
    return None


def aggregate(cfg: dict, config_aid: str, raw: dict, results: list[dict], corrections: list[dict] | None = None) -> dict:
    """분류 결과를 점수 입력(d)으로 모으고, 정정을 덧씌운다."""
    errors = _tag_errors(config_aid, results)
    rts = _rt_items(cfg, config_aid, results, raw)
    applied = 0
    for corr in corrections or []:
        if corr.get("kind") != "set_outcome":
            continue
        item = corr["item"]
        errors = [e for e in errors if e.get("item") != item]
        rts = [(i, v) for i, v in rts if i != item]
        codes = corr.get("codes") or []
        for code in codes:
            ev = cl.evt(code, detail=f"{item}: 상담가 정정")
            size = _size_for(config_aid, item, code, len(codes), raw, cfg)
            if size is not None:
                ev["c"] = size
            if config_aid == "memory_answer" and code == "WRG":
                ev["attr"] = next((r["qtype"] for i, r in enumerate(raw["rows"]) if f"q{i + 1}" == item), "fact")
            ev["item"] = item
            ev["corrected"] = True
            errors.append(ev)
        applied += 1
    n = sum(r["n"] for r in results)
    d: dict[str, Any] = {"n": n, "errors": errors, "rt": [v for _, v in rts]}
    if config_aid == "song_word":
        d["n_rep"] = sum(r["n_rep"] for r in results)
    if config_aid == "flag_game":
        d["aln_rate"] = results[0]["aln_rate"]
        d["items"] = sum(r["items"] for r in results)  # 문항 수(활동 점수 = 정답 문항 수 / 문항 수)
    return {"d": d, "applied": applied, "rt_items": rts}


def _count_codes(errors: list[dict]) -> dict[str, int]:
    out: dict[str, int] = {}
    for e in errors:
        out[e["code"]] = out.get(e["code"], 0) + 1
    return out


def _sum_counts(results: list[dict]) -> dict[str, Any]:
    total: dict[str, Any] = {}
    for res in results:
        for k, v in res["counts"].items():
            total[k] = total.get(k, 0) + v
    return total


def _raw_counts(config_aid: str, results: list[dict], errors: list[dict], d: dict, raw_other_keys=()) -> dict[str, int]:
    """원자료 건수(정반응·오류 유형별). 점수가 아니라 이것이 먼저 보인다."""
    c = _sum_counts(results)
    by = _count_codes(errors)
    if config_aid == "voice_react":
        hit = c["HIT"]
        return {"HIT": hit, "LAT": by.get("LAT", 0), "WRG": by.get("WRG", 0), "OMI": by.get("OMI", 0), "COM": by.get("COM", 0), "INP": c["INP"]}
    if config_aid == "flag_game":
        out = {k: by.get(k, 0) for k in ("SHT", "INS", "NEG", "WRG", "EXT", "NRS")}
        out["TDL"] = by.get("TDL", 0)
        out["자기수정"] = c["자기수정"]
        return out
    if config_aid == "repeat_say":
        return {"DEL": by.get("DEL", 0), "ADD": by.get("ADD", 0), "ORD": by.get("ORD", 0), "NRS": by.get("NRS", 0), "STT": c["보류_제외"]}
    if config_aid == "memory_answer":
        return {"HIT": c["정답"], "WRG": by.get("WRG", 0), "NRS": by.get("NRS", 0)}
    if config_aid == "song_word":
        return {"HIT": c["HIT"], "LAT": by.get("LAT", 0), "OMI": by.get("OMI", 0), "COM": by.get("COM", 0), "CNT": by.get("CNT", 0),
                "UNA": len(raw_other_keys), "INP": c["INP"]}
    return by


def _quality(config_aid: str, results: list[dict], raw: dict, cfg: dict) -> dict:
    c = _sum_counts(results)
    flags: dict[str, Any] = {}
    notes: list[str] = []
    if config_aid in ("voice_react", "song_word"):
        flags["INP"] = c.get("INP", 0)
    if config_aid == "song_word":
        flags["UNA"] = len(raw.get("other_keys", []))  # Space가 아닌 키는 점수에 넣지 않는 입력(UNA): 품질 플래그만
        report = raw.get("report") or {}
        if report.get("status") == "INVALID":
            notes.append(f"사후 보고를 숫자로 해석할 수 없어 보고 쪽을 점수에서 제외했습니다(입력: {report.get('raw_text')!r})")
        elif report.get("status") == "NO_RESPONSE":
            notes.append("사후 보고를 하지 않아 보고 쪽을 점수에서 제외했습니다")
        for error in raw.get("pack_errors", []):
            notes.append(f"음원 팩 검증 실패: {error}")
    if config_aid == "flag_game":
        flags["practice_excluded"] = raw.get("practice_count", 0)
        flags["chatter_ignored"] = raw.get("chatter_ignored", 0)  # 채터링으로 판정 전에 뺀 입력 수
    if config_aid == "repeat_say":
        flags["STT_hold_or_excluded"] = c.get("보류_제외", 0)
    if config_aid == "memory_answer":
        flags["review_flags"] = sum(1 for r in results[0]["rows"] if r["비고"] or r["태그"])
    for res in results:
        notes += res.get("notes", [])
    return {"flags": flags, "notes": notes}


def _rt_stats(cfg: dict, config_aid: str, rts: list[float], latencies: list[float]) -> dict:
    act = cfg["activities"][config_aid]
    rt_cfg = act.get("rt") or {}
    metric = cfg["scoring"]["rt_metric"]
    if rt_cfg.get("record_only"):
        return {"record_only": True, "n": len(latencies), "median": statistics.median(latencies) if latencies else None,
                "min": min(latencies) if latencies else None, "max": max(latencies) if latencies else None,
                "cv": (statistics.pstdev(latencies) / statistics.mean(latencies)) if len(latencies) >= 2 else None,
                "note": "발화 시작 지연은 기록만 하며 점수·요소·주간 집계에 쓰지 않음"}
    out: dict[str, Any] = {"record_only": False, "n": len(rts)}
    if not rts:
        return {**out, "median": None, "cv": None, "note": INSUFFICIENT}
    out.update({"median": statistics.median(rts), "min": min(rts), "max": max(rts)})
    min_n = rt_cfg["min_trials"] if rt_cfg.get("min_trials") is not None else metric.get("min_trials")
    if min_n is None or len(rts) < min_n:
        out["cv"] = None
        out["note"] = f"{INSUFFICIENT}: 변동성은 최소 정답 시행 수({'미확정' if min_n is None else min_n}) 이상일 때만 산출"
    else:
        out["cv"] = statistics.pstdev(rts) / statistics.mean(rts)
    return out


def _halves(config_aid: str, results: list[dict], errors: list[dict]) -> list[dict] | None:
    """[가정] 지속 주의 보조 지표: 항목 순서 기준 초반/후반의 정확도·누락률(엔진에 구간 계산이 없어 앱에서 나눔)."""
    if config_aid == "voice_react":
        trans = [(res["problem_index"], r) for res in results for r in res["rows"] if isinstance(r["발화"], int) and r["전환"] == "전환"]
        label = lambda pi, r: f"p{pi}u{r['발화']}"  # noqa: E731
        items = [(label(pi, r), r["판정"]) for pi, r in trans]
        err_items = {e["item"]: e["code"] for e in errors if e.get("item")}
    elif config_aid == "flag_game":
        items = [(f"t{r['시행']}", r["태그"]) for r in results[0]["rows"] if "ALN" not in r["태그"]]
        err_items = {e["item"]: e["code"] for e in errors if e.get("item")}
    else:
        return None
    if len(items) < 2:
        return None
    mid = len(items) / 2
    out = []
    for name, part in (("초반", items[: int(mid + 0.5) if len(items) % 2 else int(mid)]), ("후반", items[int(mid + 0.5) if len(items) % 2 else int(mid):])):
        n = len(part)
        omi = sum(1 for it, _ in part if err_items.get(it) in ("OMI", "NRS"))
        bad = sum(1 for it, _ in part if it in err_items)
        out.append({"name": name, "n": n, "accuracy": (n - bad) / n if n else None, "omission_rate": omi / n if n else None})
    return out


def evaluate(cfg: dict, record: dict, corrections: list[dict] | None = None) -> dict:
    """저장된 record(원자료 포함)를 평가한다. 원본 자동 분류와 정정 반영 결과를 모두 돌려준다."""
    config_aid = record["config_activity"]
    raw = deepcopy(record["raw"])
    act = cfg["activities"][config_aid]
    confirmed = {int(c["item"][1:]) - 1 for c in (corrections or []) if c.get("kind") == "confirm_hold" and c["item"].startswith("s")}
    auto_results = classify(cfg, config_aid, raw)
    results = classify(cfg, config_aid, raw, confirmed) if confirmed else auto_results
    auto_agg = aggregate(cfg, config_aid, raw, auto_results)
    agg = aggregate(cfg, config_aid, raw, results, corrections)
    d = agg["d"]
    sm = score_module()
    insufficient = _insufficient(cfg, config_aid, act, d, raw)
    score_out = None
    elements: dict[str, Any] = {"L": None, "X": None, "R": None}
    if not insufficient:
        n_eff = sm.n_eff(act, d)
        if n_eff:
            res, profile = sm.score(cfg, {config_aid: d})
            score_out = res[config_aid]
            elements = {"L": score_out["L"], "X": score_out["X"], "R": profile}
        else:
            insufficient = "유효 기회 없음"
    latencies = [v for res in results for v in res.get("rt_latency", [])]
    rt_stats = _rt_stats(cfg, config_aid, d["rt"], latencies)
    rows = _item_rows(config_aid, results)
    corrected_items = {c["item"]: c for c in (corrections or []) if c.get("kind") == "set_outcome"}
    for row in rows:
        row["correction"] = corrected_items.get(row["item"])
    song_metrics = _song_metrics(score_out, d, rows, agg["rt_items"], results[0].get("report")) if config_aid == "song_word" else None
    flag_metrics = _flag_metrics(score_out, d, results) if config_aid == "flag_game" else None
    return {
        "activity": record.get("activity_id"), "config_activity": config_aid, "draft_label": DRAFT_LABEL,
        "counts": _raw_counts(config_aid, results, d["errors"], d, raw.get("other_keys", ())),
        "auto_counts": _raw_counts(config_aid, auto_results, auto_agg["d"]["errors"], auto_agg["d"], raw.get("other_keys", ())),
        "n": d["n"], "d": d, "error_distribution": _count_codes(d["errors"]), "errors": d["errors"],
        "score": None if score_out is None else {"S": score_out["S"], "B": score_out["B"], "rt_penalty": score_out["rt_penalty"]},
        "auto_score": _auto_score(cfg, config_aid, act, auto_agg["d"], raw),
        "insufficient": insufficient, "elements": elements, "rt": rt_stats,
        "quality": _quality(config_aid, results, raw, cfg), "rows": rows,
        "holds": [h for res in results for h in res.get("holds", [])], "metrics": results[0].get("metrics") if results else None,
        "segments": _song_segments(results) if config_aid == "song_word" else _halves(config_aid, results, d["errors"]),
        "corrections_applied": agg["applied"] + len(confirmed),
        "report_extra": results[0].get("report") if config_aid == "song_word" else None,
        "song": _song_info(cfg, act, raw) if config_aid == "song_word" else None,
        "song_metrics": song_metrics,
        "flag_metrics": flag_metrics,
    }


def _flag_metrics(score_out: dict | None, d: dict, results: list[dict]) -> dict:
    """지시키 누르기 요약: 문항 정답률(= 활동 점수), 오류 유형별 건수(설명용 TDL 별도), 자기 수정 건수, 첫 반응 정확 비율. 정정을 반영한 오류 목록에서 센다."""
    items = d.get("items", 0)
    wrong = len({e["item"] for e in d["errors"] if e.get("item")})
    by = _count_codes(d["errors"])
    counts = _sum_counts(results)
    return {"accuracy": None if score_out is None else score_out["S"], "items": items, "correct": items - wrong,
            "error_counts": {k: by.get(k, 0) for k in ("SHT", "INS", "NEG", "WRG", "EXT", "NRS")}, "delimiter_errors": by.get("TDL", 0),
            "self_corrections": counts.get("자기수정", 0),
            "first_correct_rate": (counts.get("첫반응정확", 0) / items) if items else None}


def _song_metrics(score_out: dict | None, d: dict, rows: list[dict], rt_items: list, report: dict | None) -> dict:
    """노래 속 단어 찾기 한 곡의 요약: 정답률(= 활동 점수 S), 보고 정확도(정답률과 따로), hit·late 반응시간 중앙값(점수와 따로).
    hit/late/miss/추가 입력 개수는 정정을 반영한 오류 목록에서 센다."""
    by = _count_codes(d["errors"])
    late, miss, extra = by.get("LAT", 0), by.get("OMI", 0), by.get("COM", 0)
    auto = {row["item"]: row["auto"] for row in rows}
    hit_rt = [v for item, v in rt_items if auto.get(item) == "HIT"]
    late_rt = [v for item, v in rt_items if auto.get(item) == "LAT"]
    size = (report or {}).get("size")
    report_accuracy = None if report is None or report.get("R") is None or size is None else 1 - size
    return {"accuracy": None if score_out is None else score_out["S"], "targets": d["n"], "hit": d["n"] - late - miss, "late": late, "miss": miss,
            "extra": extra, "report_accuracy": report_accuracy,
            "rt_hit_median": statistics.median(hit_rt) if hit_rt else None, "rt_late_median": statistics.median(late_rt) if late_rt else None}


def _song_segments(results: list[dict]) -> list[dict]:
    """노래 속 단어 찾기의 초반/후반(엔진 splitSegments). 구간별 기회 수가 적으면 비율이 크게 흔들린다."""
    return [{"name": s["name"], "n": s["목표기회"], "accuracy": s["HIT율"], "omission_rate": s["누락률"],
             "extra_inputs": s["추가입력"], "rt_median": s["RT중앙값"]} for s in results[0]["segments"]]


def _song_info(cfg: dict, act: dict, raw: dict) -> dict:
    """사용한 반응 창·늦은 구간 폭과 임시값(미확정) 여부, 음원 팩, 사후 보고 상태(실시간 입력과 분리 저장된 값)."""
    params = raw.get("params") or {}
    return {"params": params, "temporary": bool(params.get("response_window_temporary") or params.get("late_tolerance_temporary")),
            "pack": raw.get("pack"), "report": raw.get("report"),
            "current_config": {"window_ms": act.get("response_window_ms"), "late_tolerance_ms": (act.get("late_hit") or {}).get("tolerance_ms")}}


def _insufficient(cfg: dict, config_aid: str, act: dict, d: dict, raw: dict | None = None) -> str | None:
    if config_aid == "song_word":
        if raw and raw.get("pack_errors"):
            return "음원 팩 검증 실패라 점수를 계산하지 않음: " + "; ".join(raw["pack_errors"])
        if act.get("response_window_ms") is None or (act.get("late_hit") or {}).get("tolerance_ms") is None:
            return f"{INSUFFICIENT}: 반응 창 길이 또는 늦은 구간 폭이 아직 확정되지 않음(config가 null)"
    if config_aid == "flag_game" and act.get("alignment_fail_max") is not None and d.get("aln_rate", 0) > act["alignment_fail_max"]:
        return f"{INSUFFICIENT}: 정렬 실패 비율 {d['aln_rate'] * 100:.0f}% > {act['alignment_fail_max'] * 100:.0f}%"
    if not d["n"]:
        return "유효 기회 없음"
    return None


def _auto_score(cfg: dict, config_aid: str, act: dict, d: dict, raw: dict | None = None) -> float | None:
    if _insufficient(cfg, config_aid, act, d, raw):
        return None
    sm = score_module()
    n_eff = sm.n_eff(act, d)
    if not n_eff:
        return None
    return sm.score(cfg, {config_aid: d})[0][config_aid]["S"]


# ---------------------------------------------------------------- record 만들기
def build_record(app_activity_id: str, raw: dict, *, session_id: str, user_id: str, day_session_id: str | None,
                 test_mode: bool = False, audio_pack: dict | None = None, cfg: dict | None = None, created_at: str | None = None,
                 difficulty_info: dict | None = None) -> dict:
    """저장할 기록: 원자료 + 엔진이 자동 분류한 결과(원본 그대로) + config 버전 + 음원 팩 ID·버전. 정정은 여기에 쓰지 않는다."""
    cfg = cfg or load_config()
    config_aid = APP_TO_CONFIG[app_activity_id]
    results = classify(cfg, config_aid, raw)
    return {
        "schema": SCHEMA, "activity_id": app_activity_id, "config_activity": config_aid, "session_id": session_id, "user_id": user_id,
        "day_session_id": day_session_id, "created_at": created_at, "test_mode": bool(test_mode), "config": config_info(cfg),
        "audio_pack": audio_pack, "raw": raw, "auto": {"results": results},
        "difficulty": difficulty_info if difficulty_info is not None else difficulty.snapshot(app_activity_id),  # v2: 플레이한 난이도(프리셋/레벨)
    }
