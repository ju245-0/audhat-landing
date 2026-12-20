"""파이썬 채점의 "정답지"를 만든다: tests/fixtures/python_baseline.json

JS로 옮긴 채점이 파이썬과 같은 값을 내는지 비교하는 테스트(tests/*.test.js)가 이 파일을 읽는다.
- 가짜 가중치(tests/fixtures/fake_weights_for_test.json)와 실제 가중치(전부 0) 두 경우를 모두 담는다.
- 경로 ① 입력은 legacy_python/tests/test_scoring_parity.py의 예시 입력을 그대로 쓰고 경계 사례를 더했다.
- 읽기 전용: legacy_python은 수정하지 않는다. 바이트코드 파일도 만들지 않는다.

실행: .venv-v2\\Scripts\\python.exe tools\\py\\make_python_baseline.py
"""
import json
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "legacy_python"))

from core.constructs import element_scores as es  # noqa: E402
from core.constructs import elements, matrix, normalize  # noqa: E402
from core.scoring import engine, yaml_compat  # noqa: E402

FAKE = ROOT / "tests" / "fixtures" / "fake_weights_for_test.json"
ENV = matrix.WEIGHTS_ENV


def use_weights(path):
    if path is None:
        os.environ.pop(ENV, None)
    else:
        os.environ[ENV] = str(path)


raw_cfg = yaml_compat.load_file(engine.config_path())
catalog = matrix.load_catalog()
ids = elements.element_ids()
SM = engine.score_module()

# ---------------------------------------------------------------- 1. 구조: 칸 목록
structure = {
    "element_ids": ids,
    "cell_keys": {aid: matrix.cell_keys(raw_cfg, aid, catalog) for aid in catalog["activities"]},
}

# ---------------------------------------------------------------- 2. 가중치 행렬 / inject (가중치별)
def matrix_block():
    cfg = engine.load_config()
    m = matrix.load_matrix(cfg)
    return {
        "matrix": m,
        "unset_elements": matrix.unset_elements(m),
        "injected_weights": {aid: act["weights"] for aid, act in cfg["activities"].items()},
    }


use_weights(FAKE)
by_weights = {"fake": matrix_block()}
use_weights(None)
by_weights["real"] = matrix_block()

# ---------------------------------------------------------------- 3. 경로 ① (오류 부담): 활동 점수, 주간 프로필
ROUTE1_CASES = [
    # (이름, 활동, 입력) -- 앞의 6개는 test_scoring_parity.py 와 같은 입력
    ("parity_repeat_say", "repeat_say", {"n": 10, "errors": [{"code": "DEL", "c": 0.2}, {"code": "ADD", "c": 0.2}, {"code": "STT"}], "rt": []}),
    ("parity_memory_answer", "memory_answer", {"n": 8, "errors": [{"code": "WRG", "attr": "inference"}, {"code": "WRG", "attr": "fact"}, {"code": "NRS"}], "rt": []}),
    ("parity_song_word_full", "song_word", {"n": 20, "n_nt": 20, "n_rep": 1, "errors": [{"code": "OMI"}, {"code": "LAT"}, {"code": "COM"}, {"code": "CNT", "c": 0.25}, {"code": "UNA"}, {"code": "INP"}], "rt": [520, 610, 700, 580]}),
    ("parity_song_word_no_report", "song_word", {"n": 20, "n_nt": 10, "n_rep": 0, "errors": [{"code": "OMI"}, {"code": "COM"}], "rt": [520, 610]}),
    ("parity_flag_game", "flag_game", {"n": 30, "items": 12, "errors": [{"code": "SHT", "item": "t1"}, {"code": "EXT", "item": "t1"}, {"code": "WRG", "item": "t2"}, {"code": "INS", "item": "t3"},
                                                                        {"code": "NEG", "item": "t4"}, {"code": "TDL", "item": "t5"}, {"code": "NRS", "c": 2, "item": "t6"}, {"code": "INP"}], "rt": [650, 700, 820, 610, 740]}),
    ("parity_voice_react", "voice_react", {"n": 12, "errors": [{"code": "OMI"}, {"code": "LAT"}, {"code": "COM"}, {"code": "WRG"}], "rt": [500, 620, 700]}),
    # 경계 사례
    ("edge_no_errors_repeat_say", "repeat_say", {"n": 10, "errors": [], "rt": []}),
    ("edge_all_wrong_memory", "memory_answer", {"n": 4, "errors": [{"code": "WRG", "attr": "fact"}, {"code": "WRG", "attr": "inference"}, {"code": "NRS"}, {"code": "NRS"}, {"code": "NRS"}], "rt": []}),
    ("edge_burden_over_one_voice", "voice_react", {"n": 2, "errors": [{"code": "OMI"}, {"code": "OMI"}, {"code": "WRG"}, {"code": "WRG"}], "rt": [800]}),
    ("edge_voice_no_rt", "voice_react", {"n": 12, "errors": [{"code": "OMI"}], "rt": []}),
    ("edge_flag_rt_below_min", "flag_game", {"n": 20, "items": 8, "errors": [{"code": "SHT", "item": "a"}], "rt": [5, 9, 700, 800]}),
    ("edge_flag_no_items", "flag_game", {"n": 20, "errors": [{"code": "SHT"}, {"code": "WRG"}], "rt": [700]}),
    ("edge_song_only_report_error", "song_word", {"n": 10, "n_nt": 0, "n_rep": 1, "errors": [{"code": "CNT", "c": 0.5}], "rt": [500, 900]}),
    ("edge_song_late_and_extra", "song_word", {"n": 5, "n_nt": 5, "n_rep": 0, "errors": [{"code": "LAT"}, {"code": "LAT"}, {"code": "COM"}, {"code": "COM"}, {"code": "COM"}], "rt": [900]}),
]

_song = {"n": 20, "n_nt": 20, "n_rep": 1, "errors": [{"code": "OMI"}, {"code": "COM"}, {"code": "CNT", "c": 0.25}], "rt": [500, 600]}
_flag = {"n": 30, "items": 12, "errors": [{"code": "SHT", "item": "t1"}, {"code": "NEG", "item": "t2"}, {"code": "EXT", "item": "t3"}], "rt": [650] * 3}
_rep = {"n": 10, "errors": [{"code": "DEL", "c": 0.2}], "rt": []}
WEEKLY_CASES = [
    ("weekly_three_activities_twice", [{"song_word": _song, "flag_game": _flag, "repeat_say": _rep}] * 2),
    ("weekly_with_test_session", [{"song_word": _song, "flag_game": _flag, "repeat_say": _rep},
                                  {"song_word": _song, "flag_game": _flag, "repeat_say": _rep, "_meta": {"test": True}}]),
    ("weekly_only_voice", [{"voice_react": {"n": 12, "errors": [{"code": "OMI"}, {"code": "LAT"}], "rt": [500, 620]}}]),
    ("weekly_empty", []),
]


def route1_block():
    cfg = engine.load_config()
    cases = []
    for name, aid, data in ROUTE1_CASES:
        out, profile = SM.score(cfg, {aid: data})
        cases.append({"name": name, "activity": aid, "input": data, "expected": out[aid], "expected_profile": profile})
    weekly = [{"name": n, "sessions": s, "expected": SM.weekly(cfg, s)} for n, s in WEEKLY_CASES]
    return {"activity_scores": cases, "weekly": weekly}


use_weights(FAKE)
by_weights["fake"]["route1"] = route1_block()
use_weights(None)
by_weights["real"]["route1"] = route1_block()

# ---------------------------------------------------------------- 4. 경로 ② (지표): 정규화, 요소 점수
NORM_VALUES = [None, True, False, 0, 1, 10, 50, 100, 149.5, 150, 600, 1500, 1501, 2000, 2500, -5]
norm_cfg = normalize.load_normalization()
normalization_cases = []
for aid, entry in catalog["activities"].items():
    for ind in list(entry["indicators"]) + list(catalog["common_indicators"]):
        for v in NORM_VALUES:
            normalization_cases.append({"activity": aid, "indicator": ind["id"], "value": v,
                                        "expected": normalize.normalize(aid, ind, v, norm_cfg)})

UNIT_MID = {"percent": 60, "ms": 700, "count": 3, "ratio": 0.4}


def all_indicators(fn):
    out = {}
    for aid, entry in catalog["activities"].items():
        out[aid] = {i["id"]: fn(i) for i in list(entry["indicators"]) + list(catalog["common_indicators"])}
    return out


SCENARIOS = {
    "all_mid": all_indicators(lambda i: UNIT_MID.get(i.get("unit"), 1)),
    "all_extreme_low": all_indicators(lambda i: 0),
    "all_extreme_high": all_indicators(lambda i: 100 if i.get("unit") == "percent" else 2500),
    "common_rt_only": {aid: {"rt_mean": 620, "rt_median": 580, "rt_sd": 140} for aid in catalog["activities"]},
    "empty": {},
    "mostly_none": {**all_indicators(lambda i: None), "song_word": {"hit_rate": 80, "rt_median": 600}},
    "unknown_indicator_ids": {"song_word": {"no_such_indicator": 50, "hit_rate": 70}},
    "two_activities": {"voice_react": all_indicators(lambda i: UNIT_MID.get(i.get("unit"), 1))["voice_react"],
                       "cheongbaek_flags": all_indicators(lambda i: UNIT_MID.get(i.get("unit"), 1))["cheongbaek_flags"]},
}


def route2_block():
    cfg = engine.load_config()
    m = matrix.load_matrix(cfg)
    return [{"name": name, "indicators": inds, "expected": es.element_scores(inds, cfg, m, catalog, norm_cfg)} for name, inds in SCENARIOS.items()]


use_weights(FAKE)
by_weights["fake"]["element_scores"] = route2_block()
use_weights(None)
by_weights["real"]["element_scores"] = route2_block()

baseline = {
    "_comment": "파이썬 채점의 정답지. tools/py/make_python_baseline.py가 만든다(직접 고치지 않는다). 가짜 가중치(fake)와 실제 가중치(real, 전부 0) 두 경우.",
    "structure": structure,
    "normalization_cases": normalization_cases,
    "by_weights": by_weights,
}
dest = ROOT / "tests" / "fixtures" / "python_baseline.json"
dest.write_text(json.dumps(baseline, ensure_ascii=False, indent=1, allow_nan=False) + "\n", encoding="utf-8")

n_r1 = len(by_weights["fake"]["route1"]["activity_scores"])
n_w = len(by_weights["fake"]["route1"]["weekly"])
print(f"기준값 저장: {dest.relative_to(ROOT)} | 경로① 활동 점수 {n_r1}x2, 주간 {n_w}x2, 정규화 {len(normalization_cases)}건, 요소 점수 시나리오 {len(SCENARIOS)}x2")
