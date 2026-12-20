"""AUDHAT config 검증 + 점수 계산 예시.

사용: python3 audhat_score.py audhat_config.yaml [events.json]
- 설정 오류(가중치 합, 없는 요소·오류 코드)를 검사한다.
- events.json이 있으면 점수를 계산하고, 없으면 내장 예시로 계산한다.
점수 규칙은 코드에 넣지 않고 모두 config에서 읽는다.
"""
import json
import sys
import statistics
import yaml


def _config_dir(path):
    import os
    from pathlib import Path
    return Path(os.environ.get("AUDHAT_CONFIG_DIR") or Path(__file__).resolve().parents[2] / "config")


def inject_constructs(cfg, config_dir=None):
    """v2: 요소 정의(config/constructs.json)와 활동별 오류 가중치 행(config/construct_weights.json)을 cfg에 채운다.
    core/constructs/matrix.py inject()와 같은 결과를 내는 독립 구현이다(이 파일은 core를 import하지 않는다)."""
    import os
    from pathlib import Path
    d = Path(config_dir) if config_dir else _config_dir(None)
    constructs = json.loads(Path(os.environ.get("AUDHAT_CONSTRUCTS") or d / "constructs.json").read_text(encoding="utf-8"))
    wpath = Path(os.environ.get("AUDHAT_CONSTRUCT_WEIGHTS") or d / "construct_weights.json")
    stored = json.loads(wpath.read_text(encoding="utf-8")).get("weights", {}) if wpath.exists() else {}
    ids = [e["id"] for e in constructs["elements"]]
    cfg["elements"] = {e["id"]: {"name": e["name"], "weighted": True, "tier": e["tier"], "category": e.get("category")}
                       for e in constructs["elements"]}
    for aid, act in cfg["activities"].items():
        rows = {key[len("error:"):]: row for key, row in stored.get(aid, {}).items() if key.startswith("error:")}
        out = {}
        for code in act.get("error_types", []):
            if cfg["error_types"].get(code, {}).get("in_score"):
                out[code] = {e: (rows.get(code) or {}).get(e, 0) for e in ids}
        for key, row in rows.items():
            if ":" in key and key.split(":")[0] in act.get("error_types", []) and cfg["error_types"].get(key.split(":")[0], {}).get("in_score"):
                out[key] = {e: row.get(e, 0) for e in ids}
        act["weights"] = out
    return cfg


def load(path):
    with open(path, encoding="utf-8") as f:
        return inject_constructs(yaml.safe_load(f))


def validate(cfg):
    errors, warns = [], []
    weighted = [k for k, v in cfg["elements"].items() if v.get("weighted")]
    tol = cfg["scoring"]["weight_sum_tolerance"]
    for aid, act in cfg["activities"].items():
        if act["engine"] not in cfg["engines"]:
            errors.append(f"{aid}: 알 수 없는 engine {act['engine']}")
        for code in act["error_types"]:
            if code not in cfg["error_types"]:
                errors.append(f"{aid}: 정의되지 않은 오류 코드 {code}")
        for key, row in act["weights"].items():
            base = key.split(":")[0]
            if base not in act["error_types"]:
                errors.append(f"{aid}: weights의 {key}가 error_types에 없음")
            if set(row) != set(weighted):
                errors.append(f"{aid}.{key}: 요소 키가 {sorted(weighted)}와 다름")
            elif any(v < 0 for v in row.values()):
                errors.append(f"{aid}.{key}: 음수 가중치")   # v2: 행의 합은 1.0이 아니어도 된다(전부 0 허용). 활동 점수는 가중치와 무관하다
        for code in act["error_types"]:
            if cfg["error_types"][code]["in_score"] and not any(
                k.split(":")[0] == code for k in act["weights"]
            ):
                errors.append(f"{aid}: {code}의 가중치 행이 없음")
    # 확정 전(null) 값 알림
    def walk(d, path=""):
        for k, v in d.items():
            p = f"{path}.{k}" if path else k
            if isinstance(v, dict):
                walk(v, p)
            elif v is None:
                warns.append(p)
    walk({"engines": cfg["engines"], "scoring": cfg["scoring"]})
    return errors, warns


def weight_row(act, error, attr):
    key = f"{error}:{attr}" if attr and f"{error}:{attr}" in act["weights"] else error
    return act["weights"][key]


def active_sides(act, data):
    """target_nontarget: 기회가 있는 쪽만 남기고 가중치를 다시 나눔 -> {쪽: (기회 수, 정규화된 가중치)}"""
    cnt = {"target": data.get("n", 0), "nontarget": data.get("n_nt", 0), "report": data.get("n_rep", 0)}
    w = {k: v for k, v in act["score_side_weights"].items() if cnt.get(k, 0) > 0}
    tot = sum(w.values())
    return {k: (cnt[k], w[k] / tot) for k in w} if tot else {}


def n_eff(act, data):
    """전체 기회 수. 쪽별로 따로 정규화하는 활동은 쪽 기회 수의 합.
    hit_late_extra(노래 속 단어 찾기): 정답 수 + 추가 입력(COM) 수"""
    if act.get("score_method") == "target_nontarget":
        return sum(n for n, _ in active_sides(act, data).values())
    if act.get("score_method") == "hit_late_extra":
        return data["n"] + sum(1 for e in data["errors"] if e["code"] == "COM")
    return data["n"]


def side_factor(act, data, code):
    """오류 크기에 곱할 배율 = 정규화 가중치 x N_eff / 그 쪽 기회 수 (쪽별 오류율 정규화)"""
    if act.get("score_method") != "target_nontarget":
        return 1.0
    side = act["error_sides"].get(code, "target")
    sides = active_sides(act, data)
    if side not in sides:
        return 0.0
    n_side, w = sides[side]
    return w * n_eff(act, data) / n_side


def max_burden(cfg, act, data, elems):
    """요소별 최대 가능 부담 X_k (노출 보정용)"""
    N = n_eff(act, data)
    if act.get("score_method") == "hit_late_extra":
        # 점수(정답률)에 들어가지 않는 오류(사후 보고 CNT)는 기회 1개(보고 1회)로 따로 센다
        outside = set(act.get("outside_score_codes") or [])
        main = [r for key, r in act["weights"].items() if key.split(":")[0] not in outside]
        out = {k: N * sum(r[k] for r in main) / len(main) for k in elems}
        for code in outside:
            rows = [r for key, r in act["weights"].items() if key.split(":")[0] == code]
            for k in elems:
                out[k] += data.get("n_rep", 0) * sum(r[k] for r in rows) / len(rows)
        return out
    if act.get("score_method") != "target_nontarget":
        rows = list(act["weights"].values())
        return {k: N * sum(r[k] for r in rows) / len(rows) for k in elems}
    out = {k: 0.0 for k in elems}
    for side, (n_side, w) in active_sides(act, data).items():
        codes = [c for c, sd in act["error_sides"].items() if sd == side]
        rows = [r for key, r in act["weights"].items() if key.split(":")[0] in codes]
        for k in elems:
            out[k] += N * w * sum(r[k] for r in rows) / len(rows)
    return out


def score(cfg, events):
    """events: {활동id: {"n": 기회수, "errors": [{"code","attr"?}], "rt": [ms,...]}}"""
    elems = [k for k, v in cfg["elements"].items() if v.get("weighted")]
    sev = cfg["scoring"]["severity"]
    out, total_L, total_X = {}, {k: 0.0 for k in elems}, {k: 0.0 for k in elems}
    for aid, data in events.items():
        if aid == "_meta":
            continue
        act = cfg["activities"][aid]
        L = {k: 0.0 for k in elems}
        outside = set(act.get("outside_score_codes") or [])      # 요소 부담(L)에는 넣지만 활동 점수(B, S)에는 넣지 않는 오류(예: 사후 보고 CNT)
        Ls = 0.0
        for e in data["errors"]:
            if not cfg["error_types"][e["code"]]["in_score"]:
                continue                      # INP, STT 제외
            c = e.get("c", sev.get(e["code"], sev["default"])) * side_factor(act, data, e["code"])   # c: 단어 단위 크기 등 이벤트별 덮어쓰기
            row = weight_row(act, e["code"], e.get("attr"))
            for k in elems:
                L[k] += c * row[k]
            if e["code"] not in outside:
                Ls += c   # v2: 활동 점수(B, S)는 요소 가중치와 무관하다. v1은 행의 합(=1.0)을 곱했으므로 결과가 같다
        N = n_eff(act, data)
        B = Ls / N
        sc = cfg["scoring"]["activity_score"]
        S = sc["scale"] * (1 - min(1, B)) if sc["clamp"] else sc["scale"] * (1 - B)
        if act.get("score_method") == "item_accuracy" and data.get("items"):
            # 문항 단위 정답률: 오류(설명용 TDL 포함)가 하나라도 붙은 문항은 오답이다
            wrong = len({e["item"] for e in data["errors"] if e.get("item") is not None})
            S = sc["scale"] * (data["items"] - wrong) / data["items"]
        Xk = max_burden(cfg, act, data, elems)
        for k in elems:
            total_L[k] += L[k]
            total_X[k] += Xk[k]
        rt = data.get("rt", []) if act.get("rt", {}).get("enabled") and not act["rt"].get("record_only") else []   # 음성 활동은 RT 미측정
        m = cfg["scoring"]["rt_metric"]
        min_ms = act.get("rt", {}).get("min_rt_ms")
        if min_ms is not None:
            rt = [x for x in rt if x >= min_ms]      # 너무 짧은 반응시간은 유효하지 않은 값으로 제외
        rt_out = None
        min_n = act.get("rt", {}).get("min_trials", m["min_trials"])
        if rt and min_n is not None and len(rt) >= min_n:
            mean = statistics.mean(rt)
            rt_out = {"median": statistics.median(rt),
                      m["statistic"]: (statistics.pstdev(rt) / mean) if m["statistic"] == "cv" else statistics.pstdev(rt)}
        elif rt:
            rt_out = {"median": statistics.median(rt), "note": "min_trials 미확정: 변동성 미산출"}
        rs = act.get("rt_scoring")
        rt_pen = None
        if rs and rs.get("enabled") and rt and None not in (rs.get("floor_ms"), rs.get("ceiling_ms"), rs.get("weight")):
            med = statistics.median(rt)
            rt_pen = min(1.0, max(0.0, (med - rs["floor_ms"]) / (rs["ceiling_ms"] - rs["floor_ms"])))
            Btot = (1 - rs["weight"]) * min(1, B) + rs["weight"] * rt_pen   # 오류 부담과 반응 속도 부담을 합성 (요소 프로파일에는 넣지 않음: E4 별도)
            S = sc["scale"] * (1 - Btot)
        out[aid] = {"L": L, "X": Xk, "B": round(B, 3), "S": round(S, 1), "rt": rt_out, "rt_penalty": None if rt_pen is None else round(rt_pen, 3)}
    profile = {}
    for k in elems:
        profile[k] = round(total_L[k] / total_X[k], 3) if total_X[k] else None
    return out, profile


def weekly(cfg, sessions):
    """sessions: score()에 넣는 events 딕셔너리의 목록(주 내 여러 세션). 노출 보정 R_k."""
    elems = [k for k, v in cfg["elements"].items() if v.get("weighted")]
    w = cfg["weekly"]
    L = {k: 0.0 for k in elems}; X = {k: 0.0 for k in elems}
    for ev in sessions:
        if ev.get("_meta", {}).get("test") and cfg["test_mode"]["exclude_session_from_weekly"]:
            continue                      # 테스트 세션은 주간 결산에서 제외
        for aid, data in ev.items():
            if aid == "_meta":
                continue
            res, _ = score(cfg, {aid: data})
            m = w["activity_multiplier"].get(aid, 1.0)
            for k in elems:
                L[k] += m * res[aid]["L"][k]
                X[k] += m * res[aid]["X"][k]
    out = {}
    for k in elems:
        if not X[k] and not any(abs(r[k]) for a in cfg["activities"].values() for r in a["weights"].values()):
            out[k] = cfg["report"]["unset_weight_label"]   # v2: 요소의 가중치가 전부 0이면 점수 대신 "가중치 미설정"
        elif not X[k] or (w["min_valid_opportunities"] is not None and X[k] < w["min_valid_opportunities"]):
            out[k] = cfg["report"]["insufficient_data_label"]
        else:
            r = L[k] / X[k]
            out[k] = {"R": round(r, 3), "index": round(100 * (1 - min(1, r)), 1)}
    return out


EXAMPLE = {
    "repeat_say": {"n": 10, "errors": [{"code": "DEL"}, {"code": "ADD"}, {"code": "STT"}], "rt": [900, 1100, 950]},
    "memory_answer": {"n": 8, "errors": [{"code": "WRG", "attr": "inference"}, {"code": "NRS"}], "rt": []},
    "song_word": {"n": 20, "n_nt": 20, "n_rep": 1, "errors": [{"code": "OMI"}, {"code": "LAT"}, {"code": "COM"}, {"code": "CNT", "c": 0.25}, {"code": "UNA"}, {"code": "INP"}], "rt": [520, 610, 700, 580]},
    "flag_game": {"n": 30, "errors": [{"code": "OMI"}, {"code": "OMI"}, {"code": "WRG", "c": 0.5}, {"code": "INS", "c": 0.5}, {"code": "NEG"}, {"code": "INP"}],
                  "rt": [650, 700, 820, 610, 740]},
}

if __name__ == "__main__":
    cfg = load(sys.argv[1])
    errors, warns = validate(cfg)
    print("검증 오류:", errors or "없음")
    print("확정 전(null) 항목:", len(warns), "개")
    if errors:
        sys.exit(1)
    events = json.load(open(sys.argv[2], encoding="utf-8")) if len(sys.argv) > 2 else EXAMPLE
    res, profile = score(cfg, events)
    for aid, r in res.items():
        print(aid, r)
    print("요소별 오류 비율(R_k):", profile)
    print("주간(예시 2세션):", weekly(cfg, [events, events]))
