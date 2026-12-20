"""반응시간(중앙값, 변동성)과 지시키 누르기 min_rt_ms 필터의 파이썬 "정답지": tests/fixtures/python_rt_baseline.json

파이썬에는 반응시간 요약이 두 군데 있다. 이 파일은 둘 다 같은 입력으로 돌린 결과를 담는다.
- 참조 구현: docs/audhat_scoring/audhat_score.py 의 score() -> rt, rt_penalty, S (테스트가 "파이썬 기준"으로 쓰는 쪽)
- 앱 경로: core/scoring/session.py 의 _rt_stats() (상담가 화면과 저장 기록이 쓰는 쪽)
또 지시키 누르기 원자료를 분류기 -> 집계(_rt_items) -> 점수까지 파이썬으로 돌린 결과도 담는다(min_rt_ms 필터 위치 비교용).

읽기 전용: legacy_python은 수정하지 않는다.
실행: .venv-v2\\Scripts\\python.exe tools\\py\\make_rt_baseline.py
"""
import copy
import json
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "legacy_python"))

from core.scoring import classifiers as cl, engine, session  # noqa: E402

SEED = 20261113
rng = random.Random(SEED)
CFG = engine.load_config()
SM = engine.score_module()


def jround(value):
    return json.loads(json.dumps(value, ensure_ascii=False, allow_nan=False))


def patched(patch):
    cfg = copy.deepcopy(CFG)
    for path, value in patch:
        node = cfg
        for key in path[:-1]:
            node = node[key]
        node[path[-1]] = value
    return cfg


VARIANTS = {
    "real": [],  # 실제 설정: 변동성 최소 시행 수 미확정(null)
    "global_min3_cv": [(["scoring", "rt_metric", "min_trials"], 3)],  # 전체 기본 3, 활동별 값 없음(노래는 null로 적혀 있음)
    "global_min3_sd": [(["scoring", "rt_metric", "min_trials"], 3), (["scoring", "rt_metric", "statistic"], "sd")],
    "global_min3_median_only": [(["scoring", "rt_metric", "min_trials"], 3), (["scoring", "rt_metric", "statistic"], "median_only")],
    "flag_game_min2": [(["activities", "flag_game", "rt", "min_trials"], 2)],  # 활동별 값이 전체 기본보다 우선
    "global_min3_flag_game_min2": [(["scoring", "rt_metric", "min_trials"], 3), (["activities", "flag_game", "rt", "min_trials"], 2)],
}

BASE = {
    "voice_react": {"n": 12, "errors": [{"code": "OMI"}, {"code": "LAT"}]},
    "song_word": {"n": 20, "n_nt": 20, "n_rep": 1, "errors": [{"code": "OMI"}, {"code": "COM"}]},
    "flag_game": {"n": 30, "items": 12, "errors": [{"code": "SHT", "item": "t1"}]},
    "repeat_say": {"n": 10, "errors": [{"code": "DEL", "c": 0.2}]},
    "memory_answer": {"n": 8, "errors": [{"code": "NRS"}]},
}
RT_LISTS = [
    [], [500], [500, 700], [650, 700, 820, 610, 740], [5, 9, 700, 800], [10, 10, 10], [9.999, 10, 10.001, 300],
    [520, 610, 700, 580, 900, 1200], [3, 4, 5], [10, 700],
    [round(rng.uniform(150, 1400), 1) for _ in range(9)], [round(rng.uniform(5, 2500), 1) for _ in range(25)],
]

direct = []
for vname, patch in VARIANTS.items():
    cfg_v = patched(patch)
    for aid, base in BASE.items():
        for rts in RT_LISTS:
            data = {**base, "rt": rts}
            try:
                py = SM.score(cfg_v, {aid: data})[0][aid]
            except Exception as e:  # 파이썬이 처리하지 못하는 입력(예: 평균 0)은 기록해 둔다
                py = {"error": type(e).__name__}
            try:
                app = session._rt_stats(cfg_v, aid, [x for x in rts], [x for x in rts])
            except Exception as e:
                app = {"error": type(e).__name__}
            direct.append({"variant": vname, "activity": aid, "input": data,
                           "python_reference": {"rt": jround(py.get("rt")), "rt_penalty": py.get("rt_penalty"), "S": py.get("S"), "B": py.get("B"), "error": py.get("error")},
                           "python_app": jround(app)})

# ---- B. 지시키 누르기 원자료: 분류기 -> 집계 -> 점수 (min_rt_ms 필터 위치 비교)
FLAG_SETS = {
    "boundary": ["청1 > 청 @5", "청1 > 청 @9.99", "청1 > 청 @10", "청1 > 청 @10.01", "청1 > 청 @640", "청1 > 청", "청1 > 백 @700", "!백 > @100", "!백 > 백 @120",
                 "청1 백1 > 청/백 @12", "청2 > 청청 @0", "청1 > ", "청2 !백 청1 > 청청//청 @11"],
    "all_below_min": ["청1 > 청 @1", "청1 > 청 @2", "청2 > 청청 @9"],
    "mixed_normal": ["청2 !백 > 청청/ @640", "백1 청2 > 백/청청 @590", "청1 > 청 @700", "청1 > 청 @610", "청1 > 청 @740", "청1 > 백 @500"],
    "exactly_ten": ["청1 > 청 @10", "청1 > 청 @10", "청1 > 청 @10"],
}
flag = []
for name, lines in FLAG_SETS.items():
    trials = [cl.parse_flag_line(line) for line in lines]
    raw = {"trials": [{"instr": t["instr"], "resp": t["resp"], "rt": t["rt"]} for t in trials]}
    results = session.classify(CFG, "flag_game", raw)
    classifier_rt = results[0]["rt"]
    items_rt = [rt for _, rt in session._rt_items(CFG, "flag_game", results, raw)]
    d = {k: results[0][k] for k in ("n", "items", "errors", "rt")}
    end_to_end = {}
    for vname in ("real", "global_min3_cv", "flag_game_min2"):
        out = SM.score(patched(VARIANTS[vname]), {"flag_game": d})[0]["flag_game"]
        end_to_end[vname] = {"rt": jround(out["rt"]), "rt_penalty": out["rt_penalty"], "S": out["S"]}
    flag.append({"name": name, "lines": lines, "trials": jround(trials), "classifier_rt": jround(classifier_rt), "aggregate_rt": jround(items_rt), "d": jround(d),
                 "end_to_end": end_to_end})

baseline = {"_comment": "반응시간·min_rt_ms 비교용 파이썬 정답지. tools/py/make_rt_baseline.py가 만든다. 직접 고치지 않는다.", "seed": SEED,
            "variants": {k: [[p, v] for p, v in patch] for k, patch in VARIANTS.items()}, "direct": direct, "flag_pipeline": flag}
dest = ROOT / "tests" / "fixtures" / "python_rt_baseline.json"
dest.write_text(json.dumps(baseline, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n", encoding="utf-8")
errs = sum(1 for c in direct if c["python_reference"].get("error") or c["python_app"].get("error"))
print(f"저장: {dest.relative_to(ROOT)} ({dest.stat().st_size / 1e3:.0f} KB) | 직접 입력 {len(direct)}건(파이썬이 처리 못 한 {errs}건) | 지시키 누르기 원자료 {len(flag)}세트")
