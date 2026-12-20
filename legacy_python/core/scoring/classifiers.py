"""오류 자동 분류기(audhat_engine.js의 파이썬 포트).

규칙은 audhat_engine.js를 한 줄씩 옮긴 것이며 바꾸지 않았다. 결과가 JS 엔진과 같은지는 tests/test_scoring_parity.py가
QJSEngine으로 JS를 실행해 비교한다. 입력 형식과 결과 키(한글 포함)도 JS와 같게 둔다.
설정 값(반응 창 등)은 호출하는 쪽이 config에서 읽어 넣는다.
"""
from __future__ import annotations

import re
import statistics
from typing import Any


def _median(values: list[float]) -> float | None:
    return statistics.median(values) if values else None


def _mean(values: list[float]) -> float:
    return sum(values) / len(values)


def _pstdev(values: list[float]) -> float:
    m = _mean(values)
    return (sum((x - m) ** 2 for x in values) / len(values)) ** 0.5


def evt(code: str, **extra) -> dict:
    """오류 이벤트. c(크기)와 attr(문항 속성)은 값이 있을 때만 키로 둔다(JS의 undefined)."""
    out = {"code": code, "detail": "", "orig": code}
    out.update(extra)
    return out


def _count(errors: list[dict], code: str) -> int:
    return sum(1 for e in errors if e["code"] == code)


# ---------------------------------------------------------------- 구간 나누기(버튼 활동)
def split_segments(opps: list[dict], duration: float) -> list[dict]:
    """노래 속 단어 찾기의 초반/후반. opps: 목표 기회 {"t", "res"(HIT|LAT|OMI), "rt"}, 추가 입력 {"t", "res": "COM"}."""
    half = duration / 2
    seg = [dict(name="초반", T=0, hit=0, omi=0, com=0, lat=0, rt=[]), dict(name="후반", T=0, hit=0, omi=0, com=0, lat=0, rt=[])]
    for o in opps:
        s = seg[0 if o["t"] < half else 1]
        if o["kind"] == "T":
            s["T"] += 1
            if o.get("res") == "HIT":
                s["hit"] += 1
                s["rt"].append(o["rt"])
            elif o.get("res") == "LAT":
                s["lat"] += 1
                s["rt"].append(o["rt"])
            else:
                s["omi"] += 1
        else:
            s["com"] += 1
    return [{"name": s["name"], "목표기회": s["T"], "HIT율": s["hit"] / s["T"] if s["T"] else None,
             "누락률": s["omi"] / s["T"] if s["T"] else None, "추가입력": s["com"], "RT중앙값": _median(s["rt"])} for s in seg]


# ---------------------------------------------------------------- 노래 속 단어 찾기
def song_word(cfg: dict, inp: dict) -> dict:
    """정답(목표 단어 시각) 하나마다 hit / late / miss, 그리고 추가 입력.
    - hit: 정답 시각 ~ +hit 범위(windowMs) 안에서 처음 누름. late: 그 뒤 ~ +late 범위(lateTolMs) 안에서 처음 누름(오류 크기 = 1 - late_weight).
    - miss(OMI): 두 범위 모두에서 안 누름.
    - 추가 입력(COM): 어떤 정답의 범위에도 속하지 않는 입력, 이미 hit/late로 판정된 뒤의 입력, 정답 시각보다 일찍 누른 입력.
    - 두 정답의 범위가 겹치면 입력은 아직 처리되지 않은 가장 이른 정답에 배정한다. 범위 경계는 포함한다.
    비목표 기회와 "정상 거부"는 없다(inp["nontargets"]가 있어도 쓰지 않는다)."""
    W, tol = inp["windowMs"] or 0, inp["lateTolMs"] or 0  # JS에서 null은 0으로 계산된다(앱은 null이면 분류를 호출하지 않는다)
    act = cfg["activities"]["song_word"]
    implaus = (act.get("rt") or {}).get("implausible_ms") or 150
    late_weight = (act.get("late_hit") or {}).get("weight", 0.5)
    targets = sorted(inp["targets"])
    notes: list[str] = []
    margin = inp.get("marginMs")  # [v2 안전 규칙] None이면 끝을 줄이지 않는다(v1 동작). 값이 있으면 어떤 범위의 끝도 (다음 정답 시각 - margin)을 넘지 않는다
    caps = [float("inf") if margin is None or i + 1 >= len(targets) else targets[i + 1] - margin for i in range(len(targets))]
    hit_end = [min(t + W, caps[i]) for i, t in enumerate(targets)]
    late_end = [min(t + W + tol, caps[i]) for i, t in enumerate(targets)]
    for a, b in zip(targets, targets[1:]):
        if b - a < W + tol:
            if margin is None:
                notes.append(f"정답 범위 중첩: {_fmt(a)} ms와 {_fmt(b)} ms (입력은 아직 처리되지 않은 가장 이른 정답에 배정)")
            elif b - margin < a + W + tol:
                notes.append(f"정답 범위 단축: {_fmt(a)} ms와 {_fmt(b)} ms (범위의 끝은 다음 정답 시각 - {_fmt(margin)} ms까지)")
    judged: list[dict | None] = [None] * len(targets)  # {"press", "zone"}
    extras: list[dict] = []
    inp_err: list[float] = []
    presses = sorted(inp["presses"])
    prev = None
    for p in presses:
        if prev is not None and p - prev <= 1:
            inp_err.append(p)
            prev = p
            continue
        prev = p
        slot = None
        for i, t in enumerate(targets):
            if judged[i] is not None:
                continue
            if t <= p <= hit_end[i]:
                slot = (i, "hit")
                break
            if hit_end[i] < p <= late_end[i]:
                slot = (i, "late")
                break
        if slot is not None:
            judged[slot[0]] = {"press": p, "zone": slot[1]}
            continue
        if any(t <= p <= late_end[i] for i, t in enumerate(targets) if judged[i] is not None):
            reason = "이미 처리된 정답에 또 누름"
        else:
            reason = "어떤 정답의 범위에도 속하지 않음(정답 시각보다 일찍 또는 범위 뒤)"
        extras.append({"press": p, "reason": reason})
    errors: list[dict] = []
    rt: list[float] = []
    rt_hit: list[float] = []
    rt_late: list[float] = []
    rows: list[dict] = []
    opps: list[dict] = []
    hits = lats = 0
    for i, t in enumerate(targets):
        j = judged[i]
        note = ""
        rtv = None
        if j is None:
            res = "OMI"
            errors.append(evt("OMI", detail=f"목표 {_fmt(t)} ms"))
        else:
            rtv = j["press"] - t
            rt.append(rtv)
            if j["zone"] == "hit":
                res = "HIT"
                hits += 1
                rt_hit.append(rtv)
            else:
                res = "LAT"
                lats += 1
                rt_late.append(rtv)
                errors.append(evt("LAT", c=1 - late_weight, detail=f"목표 {_fmt(t)} ms, RT {_fmt(rtv)} ms"))
            if rtv < implaus:
                note = f"RT {implaus} ms 미만: 예기 반응 의심"
        opps.append({"kind": "T", "t": t, "res": res, "rt": rtv})
        rows.append({"기회": "목표", "시각": t, "입력": None if j is None else j["press"], "판정": res, "RT": rtv, "비고": note})
    for e in extras:
        errors.append(evt("COM", detail=f"추가 입력 {_fmt(e['press'])} ms: {e['reason']}"))
        opps.append({"kind": "E", "t": e["press"], "res": "COM"})
        rows.append({"기회": "추가 입력", "시각": e["press"], "입력": e["press"], "판정": "추가 입력", "RT": None, "비고": e["reason"]})
    for p in inp_err:
        rows.append({"기회": "—", "시각": None, "입력": p, "판정": "INP", "RT": None, "비고": "중복 입력(점수 제외)"})
    T = len(targets)
    pr = act.get("post_report") or {"enabled": False}
    report, n_rep = None, 0
    if pr.get("enabled"):
        actual = inp.get("actualCount")
        n_act = actual if actual is not None else T
        b_cnt = len(presses) - len(inp_err)
        reported = inp.get("reported")
        if reported is None:
            report = {"N": n_act, "R": None, "B": b_cnt, "status": "보고 없음: 보고 쪽을 점수에서 뺌"}
        else:
            n_rep = 1 if n_act > 0 else 0
            diff = reported - n_act
            size = min(pr.get("size_cap") or 1, abs(diff) / n_act) if n_act > 0 else None
            report = {"N": n_act, "R": reported, "B": b_cnt, "signed": diff, "abs": abs(diff), "press_minus_report": b_cnt - reported,
                      "abs_press_minus_report": abs(b_cnt - reported), "size": size,
                      "status": "정확" if diff == 0 else ("실제보다 많이 보고" if diff > 0 else "실제보다 적게 보고")}
            if size:
                errors.append(evt("CNT", c=size, detail=f"보고 {_fmt(reported)}회 / 실제 {_fmt(n_act)}회 ({'+' if diff > 0 else ''}{_fmt(diff)})"))
            elif n_act <= 0:
                notes.append("실제 목표 단어 수가 0이라 사후 보고를 채점하지 않음")
    dur = inp.get("durationMs") or max([t + W + tol for t in targets] + [1])
    omi = _count(errors, "OMI")
    return {"n": T, "n_rep": n_rep, "report": report, "errors": errors, "rt": rt, "rt_hit": rt_hit, "rt_late": rt_late, "rows": rows,
            "notes": notes,
            "counts": {"HIT": hits, "LAT": lats, "OMI": omi, "COM": len(extras), "INP": len(inp_err)},
            "rates": {"hit": hits / T if T else None, "lat": lats / T if T else None, "omi": omi / T if T else None},
            "segments": split_segments(opps, dur)}


def _fmt(value) -> str:
    """JS 문자열 이어붙이기와 같은 숫자 표기(정수형 실수는 소수점 없이)."""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


# ---------------------------------------------------------------- 목소리 반응하기
def voice_react(cfg: dict, inp: dict) -> dict:
    W0, LE0, ut = inp["windowMs"], inp["lateEndMs"], inp["utterances"]
    margin = inp.get("marginMs")  # [v2 안전 규칙] None이면 끝을 줄이지 않는다(v1 동작). 값이 있으면 창의 끝은 (다음 발화 시작 - margin)을 넘지 않는다
    implaus = (cfg["activities"]["voice_react"].get("rt") or {}).get("implausible_ms") or 150
    per = [{"i": i, "spk": u["spk"], "t": u["t"], "trans": i > 0 and ut[i - 1]["spk"] != u["spk"], "presses": []} for i, u in enumerate(ut)]
    notes: list[str] = []
    inp_err: list[dict] = []
    ordered = sorted(inp["presses"], key=lambda p: p["t"])
    prev = None
    for p in ordered:
        if prev is not None and p["t"] - prev["t"] <= 1 and p["key"] == prev["key"]:
            inp_err.append(p)
            prev = p
            continue
        prev = p
        idx = 0
        for u in per:
            if u["t"] <= p["t"]:
                idx = u["i"]
        per[idx]["presses"].append(p)
    errors: list[dict] = []
    rt: list[float] = []
    rows: list[dict] = []
    hits = lats = oms = coms = wrgs = trans = nont = 0
    for u in per:
        exp = "F" if u["spk"] == inp["refSpeaker"] else "J"
        cap = float("inf") if margin is None or u["i"] + 1 >= len(ut) else ut[u["i"] + 1]["t"] - margin - u["t"]
        W, LE = min(W0, cap), min(LE0, cap)
        first = u["presses"][0] if u["presses"] else None
        extra = max(0, len(u["presses"]) - 1)
        note, rtv = "", None
        if u["trans"]:
            trans += 1
            if first is None:
                res = "OMI"
                oms += 1
                errors.append(evt("OMI", detail=f"발화 {u['i'] + 1} ({u['spk']})"))
            else:
                dt = first["t"] - u["t"]
                rtv = dt
                if dt > LE:
                    res = "OMI"
                    oms += 1
                    errors.append(evt("OMI", detail=f"발화 {u['i'] + 1}: 구간 밖 입력 {_fmt(dt)} ms(기록)"))
                    note = f"{_fmt(LE)} ms 초과 입력은 OMI + 기록"
                    rtv = None
                elif first["key"] != exp:
                    res = "WRG"
                    wrgs += 1
                    errors.append(evt("WRG", detail=f"발화 {u['i'] + 1}: 정답 {exp}, 입력 {first['key']}"))
                elif dt <= W:
                    res = "HIT"
                    hits += 1
                    rt.append(dt)
                else:
                    res = "LAT"
                    lats += 1
                    rt.append(dt)
                    errors.append(evt("LAT", detail=f"발화 {u['i'] + 1}: {_fmt(dt)} ms"))
                if rtv is not None and rtv < implaus:
                    note += ("; " if note else "") + f"RT {implaus} ms 미만: 예기 반응 의심"
        else:
            nont += 1
            if first is not None:
                res = "COM"
                coms += 1
                errors.append(evt("COM", detail=f"발화 {u['i'] + 1}" + ("(첫 발화)" if u["i"] == 0 else "") + f": 전환 없음인데 {first['key']} 입력"))
            else:
                res = "정상 거부"
        rows.append({"발화": u["i"] + 1, "화자": u["spk"], "시각": u["t"], "전환": "전환" if u["trans"] else ("첫 발화" if u["i"] == 0 else "비전환"),
                     "정답키": exp if u["trans"] else "—", "입력": f"{first['key']} @{_fmt(first['t'])}" if first else "—", "판정": res, "RT": rtv,
                     "비고": (f"추가 입력 {extra}회(기록만)" if extra else "") + (("; " if extra else "") + note if note else "")})
    for p in inp_err:
        rows.append({"발화": "—", "화자": "—", "시각": p["t"], "전환": "—", "정답키": "—", "입력": p["key"], "판정": "INP", "RT": None, "비고": "중복 입력(점수 제외)"})
    return {"n": len(ut), "errors": errors, "rt": rt, "rows": rows, "notes": notes,
            "counts": {"전환": trans, "비전환": nont, "HIT": hits, "LAT": lats, "OMI": oms, "WRG": wrgs, "COM": coms, "INP": len(inp_err)},
            "rates": {"hit": hits / trans if trans else None, "lat": lats / trans if trans else None, "omi": oms / trans if trans else None,
                      "wrg": wrgs / trans if trans else None, "com": coms / nont if nont else None}}


# ---------------------------------------------------------------- 지시키 누르기
def parse_flag_line(line: str) -> dict:
    """형식: "청2 !백 > 청청/ @640"   (지시 > 응답 @RT)"""
    rtv, s = None, line.strip()
    m = re.search(r"@\s*(\d+(?:\.\d+)?)\s*$", s)
    if m:
        rtv = float(m.group(1))
        s = s[:m.start()].strip()
    parts = s.split(">")
    instr_txt = parts[0].strip()
    resp = re.sub(r"\s+", "", parts[1]) if len(parts) > 1 else ""
    instr = []
    for tok in instr_txt.split():
        neg = tok.startswith("!")
        body = tok[1:] if neg else tok
        key = body[0]
        try:
            cnt = int(body[1:])
        except ValueError:
            cnt = None
        instr.append({"type": "neg", "key": key} if neg else {"type": "pos", "key": key, "count": cnt if cnt is not None else 1})
    return {"instr": instr, "resp": resp, "rt": rtv, "text": line.strip()}


def flag_game(cfg: dict, trials: list[dict]) -> dict:
    """지시키 누르기: 한 문제(시행)는 누른 키 순서가 정답 키 순서와 정확히 같을 때만 정답이다(core/scoring/flag_alignment.py).
    오답이면 편집 거리 정렬로 이유(SHT, INS, NEG, WRG, EXT, NRS, 설명용 TDL)를 모두 기록한다. 오류는 지시마다 1건(NRS는 지시 수만큼)."""
    from core.scoring import flag_alignment as fa

    act = cfg["activities"]["flag_game"]
    min_rt = (act.get("rt") or {}).get("min_rt_ms")  # 이 값(ms)보다 짧은 반응시간은 제외
    policy = act.get("extra_input_policy") or "leading"
    errors: list[dict] = []
    rt: list[float] = []
    rows: list[dict] = []
    n = nrs = correct_items = first_ok = self_fixed = 0
    names = {"SHT": "횟수 부족", "INS": "횟수 초과", "NEG": "부정 위반", "WRG": "다른 키", "EXT": "추가 입력", "NRS": "무응답", "TDL": "지시 구분 오류"}
    for ti, tr in enumerate(trials):
        instr = tr["instr"]
        k = len(instr)
        n += k
        resp = tr["resp"] or ""
        instr_txt = " ".join(("!" + x["key"]) if x["type"] == "neg" else f"{x['key']}{x['count']}" for x in instr)
        res = fa.classify(instr, resp, policy)
        first_ok += 1 if res["first_ok"] else 0
        if res["correct"]:
            correct_items += 1
            if tr.get("rt") is not None and any(x["type"] == "pos" for x in instr) and resp and (min_rt is None or tr["rt"] >= min_rt):
                rt.append(tr["rt"])
            rows.append({"시행": ti + 1, "지시": instr_txt, "응답": resp or "(없음)", "지시별": "정답", "태그": "정답"})
            continue
        tags: list[str] = []
        for code, index in res["reasons"]:
            tags.append(code)
            if code == "NRS":
                nrs += 1
                errors.append(evt("NRS", c=k, detail=f"시행 {ti + 1}: 무응답(지시 {k}개)"))
            elif code == "EXT":
                errors.append(evt("EXT", detail=f"시행 {ti + 1}: 추가 입력(어느 지시에도 속하지 않음)"))
            elif code == "TDL":
                errors.append(evt("TDL", detail=f"시행 {ti + 1}: 지시 구분(Space) 오류"))
            else:
                x = instr[index]
                label = ("!" + x["key"]) if x["type"] == "neg" else f"{x['key']}{x['count']}"
                errors.append(evt(code, detail=f"시행 {ti + 1} 지시 {index + 1} ({label}, {names[code]})"))
        if res["self_corrected"]:
            self_fixed += 1
        reasons = ", ".join(f"{names[c]}{'' if i is None else f'(지시 {i + 1})'}" for c, i in res["reasons"])
        rows.append({"시행": ti + 1, "지시": instr_txt, "응답": resp or "(없음)", "지시별": reasons + (" · 자기 수정(참고)" if res["self_corrected"] else ""),
                     "태그": ", ".join(tags) + (" +자기수정" if res["self_corrected"] else "")})
    return {"n": n, "items": len(trials), "errors": errors, "rt": rt, "rows": rows, "notes": [], "aln_rate": 0,
            "counts": {"시행": len(trials), "정답": correct_items, "무응답": nrs, "SHT": _count(errors, "SHT"), "INS": _count(errors, "INS"),
                       "NEG": _count(errors, "NEG"), "WRG": _count(errors, "WRG"), "EXT": _count(errors, "EXT"), "TDL": _count(errors, "TDL"),
                       "자기수정": self_fixed, "첫반응정확": first_ok}}


# ---------------------------------------------------------------- 받아 말하기
def _norm(s: str) -> list[str]:
    return re.sub(r"[.,!?'\"~…·]", " ", s.lower()).split()


def _lcs_align(a: list[str], b: list[str]) -> dict:
    m, n = len(a), len(b)
    dp = [[0] * (n + 1) for _ in range(m + 1)]
    for i in range(m - 1, -1, -1):
        for j in range(n - 1, -1, -1):
            dp[i][j] = dp[i + 1][j + 1] + 1 if a[i] == b[j] else max(dp[i + 1][j], dp[i][j + 1])
    ma, mb = [False] * m, [False] * n
    i = j = 0
    while i < m and j < n:
        if a[i] == b[j]:
            ma[i] = mb[j] = True
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            i += 1
        else:
            j += 1
    return {"ma": ma, "mb": mb, "len": dp[0][0]}


def repeat_say(cfg: dict, rows: list[dict], confirmed: set[int] | None = None) -> dict:
    """confirmed: 상담가가 판정 보류를 확인(확정)한 문장 번호(0부터). 그 문장은 신뢰도와 관계없이 자동 채점한다."""
    confirmed = confirmed or set()
    tiers = cfg["engines"]["voice_answer"]["stt"].get("confidence_tiers") or {"auto_score_min": 0.9, "review_min": 0.7}
    errors: list[dict] = []
    out: list[dict] = []
    rtl: list[float] = []
    holds: list[int] = []
    n_valid = sum_k = sum_n = matched = exact = 0
    wer_list: list[float] = []
    nrs_size = cfg["scoring"]["repeat_say"]["nrs_size"]
    for idx, r in enumerate(rows):
        ref, resp = _norm(r["ref"]), _norm(r.get("resp") or "")
        n_ref = len(ref)
        conf = 1 if r.get("conf") is None else r["conf"]
        status = "자동 채점"
        if idx not in confirmed:
            if conf < tiers["review_min"]:
                status = "제외(재시도)"
            elif conf < tiers["auto_score_min"]:
                status = cfg["activities"]["repeat_say"].get("stt_hold_label") or "판정 보류"
        if r.get("rt") is not None:
            rtl.append(r["rt"])
        if status != "자동 채점":
            holds.append(idx + 1)
            out.append({"문장": idx + 1, "원문": r["ref"], "응답": r.get("resp"), "신뢰도": conf, "상태": status, "DEL": "—", "ADD": "—", "ORD": "—", "크기": "—", "비고": "점수 제외(STT)"})
            continue
        n_valid += 1
        if not resp:
            errors.append(evt("NRS", c=nrs_size, detail=f"문장 {idx + 1}: 발화 없음"))
            out.append({"문장": idx + 1, "원문": r["ref"], "응답": "(없음)", "신뢰도": conf, "상태": status, "DEL": "—", "ADD": "—", "ORD": "—", "크기": nrs_size, "비고": "NRS"})
            sum_n += n_ref
            sum_k += n_ref
            wer_list.append(1)
            continue
        al = _lcs_align(ref, resp)
        dele = [w for i, w in enumerate(ref) if not al["ma"][i]]
        add = [w for j, w in enumerate(resp) if not al["mb"][j]]
        ord_words: list[str] = []
        if cfg["activities"]["repeat_say"].get("ord_priority"):
            for w in list(dele):
                if w in add:
                    ord_words.append(w)
                    add.remove(w)
                    dele.remove(w)
        k = len(dele) + len(add) + len(ord_words)
        sum_k += k
        sum_n += n_ref
        matched += al["len"]
        wer_list.append(k / n_ref if n_ref else 0)
        if k == 0:
            exact += 1
        size = min(1, k / n_ref) if k else 0
        each = size / k if k else 0
        for w in dele:
            errors.append(evt("DEL", c=each, detail=f"문장 {idx + 1}: '{w}' 탈락"))
        for w in add:
            errors.append(evt("ADD", c=each, detail=f"문장 {idx + 1}: '{w}' 첨가"))
        for w in ord_words:
            errors.append(evt("ORD", c=each, detail=f"문장 {idx + 1}: '{w}' 도치"))
        out.append({"문장": idx + 1, "원문": r["ref"], "응답": r.get("resp"), "신뢰도": conf, "상태": status, "DEL": ", ".join(dele) or "—",
                    "ADD": ", ".join(add) or "—", "ORD": ", ".join(ord_words) or "—", "크기": f"{size:.2f}" if k else 0,
                    "비고": f"k={k} ÷ 단어 {n_ref}" if k else "일치"})
    return {"n": n_valid, "errors": errors, "rt": [], "rt_latency": rtl, "rows": out,
            "notes": ["STT 신뢰도로 점수에서 빠진 문장: " + ", ".join(str(h) for h in holds)] if holds else [],
            "counts": {"채점문장": n_valid, "보류_제외": len(holds), "DEL": _count(errors, "DEL"), "ADD": _count(errors, "ADD"),
                       "ORD": _count(errors, "ORD"), "NRS": _count(errors, "NRS")},
            "metrics": {"단어정확도": matched / sum_n if sum_n else None, "문장완전일치율": exact / n_valid if n_valid else None,
                        "WER(합산, 맞춤)": sum_k / sum_n if sum_n else None, "WER(문장 평균, 맞춤)": _mean(wer_list) if wer_list else None},
            "holds": holds}


# ---------------------------------------------------------------- 기억하고 답변하기
def _lev(a: str, b: str) -> int:
    m, n = len(a), len(b)
    d = [[i] + [0] * n for i in range(m + 1)]
    for j in range(n + 1):
        d[0][j] = j
    for i in range(1, m + 1):
        for j in range(1, n + 1):
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (0 if a[i - 1] == b[j - 1] else 1))
    return d[m][n]


def memory_answer(cfg: dict, rows: list[dict]) -> dict:
    act = cfg["activities"]["memory_answer"]
    min_len = act.get("contains_match_min_len") or 2
    errors: list[dict] = []
    out: list[dict] = []
    rtl: list[float] = []
    ok = 0
    for i, r in enumerate(rows):
        acc = [re.sub(r"\s+", "", s) for s in r["accepted"]]
        acc = [s for s in acc if s]
        resp = re.sub(r"[\s.,!?]", "", r.get("resp") or "")
        if r.get("rt") is not None:
            rtl.append(r["rt"])
        tag = note = ""
        if not resp:
            res = "NRS"
            errors.append(evt("NRS", detail=f"질문 {i + 1}: 무응답"))
        elif resp in acc:
            res = "정답"
            ok += 1
        elif any(len(a) >= min_len and a in resp for a in acc):
            res = "정답"
            ok += 1
            note = "조사 등이 붙은 정답(포함 판정, 플래그)"
        else:
            res = "WRG"
            errors.append(evt("WRG", attr=r["qtype"], detail=f"질문 {i + 1}: '{resp}' (질문 유형 {r['qtype']})"))
            sim = max([0] + [1 - _lev(a, resp) / max(len(a), len(resp)) for a in acc])
            if sim >= 0.5:
                tag = "발음 유사(태그만)"
            if r.get("review"):
                note = "의미 유사 → 오답 + 상담가 검토 필요"
        out.append({"질문": i + 1, "유형": r["qtype"], "허용답": ", ".join(r["accepted"]), "응답": r.get("resp") or "(없음)", "판정": res, "태그": tag, "비고": note})
    return {"n": len(rows), "errors": errors, "rt": [], "rt_latency": rtl, "rows": out, "notes": [],
            "counts": {"질문": len(rows), "정답": ok, "WRG": _count(errors, "WRG"), "NRS": _count(errors, "NRS")}}
