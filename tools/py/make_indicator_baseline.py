"""경로 ② (지표 → 정규화 → 요소 점수)의 파이썬 "정답지": tests/fixtures/python_indicator_baseline.json

- 새 활동 3개: 시행 기록(detail) → 지표 (core/constructs/indicators.py 의 from_trials)
- 기존 활동 5개: 채점 평가(session.evaluate 결과) → 지표 (from_evaluations). 평가 결과는 파이썬 앱이 만든 값을 그대로 입력으로 쓴다.
- 지표 → 요소 점수 (element_scores): 가짜 가중치와 실제 가중치(전부 0) 두 경우
정규화(normalize)와 요소 점수 시나리오는 python_baseline.json(2-2)에 이미 있다.
씨앗을 고정했다(같은 씨앗이면 같은 파일). 읽기 전용: legacy_python은 수정하지 않는다.

실행: .venv-v2\\Scripts\\python.exe tools\\py\\make_indicator_baseline.py
"""
import json
import os
import random
import sys
from pathlib import Path
from types import SimpleNamespace

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "legacy_python"))

from activities.cheongbaek_flags import items as cbi, scoring as cbs  # noqa: E402
from activities.shape_direction_switch import scoring as sds, trials as sdt  # noqa: E402
from core.constructs import element_scores as es, indicators as ind, matrix  # noqa: E402
from core.scoring import classifiers as cl, engine, session  # noqa: E402

SEED = 20261113
rng = random.Random(SEED)
FAKE = ROOT / "tests" / "fixtures" / "fake_weights_for_test.json"
CFG = engine.load_config()


def jround(value):
    return json.loads(json.dumps(value, ensure_ascii=False, allow_nan=False))


def wrap(detail, practice=False, invalid=False, condition=None):
    """CommonTrial 에서 지표 계산이 쓰는 4개 칸. 파이썬 앱처럼 연습 시행은 invalid=True 로도 표시된다."""
    return SimpleNamespace(detail=detail, condition=condition or {}, invalid=invalid or practice, outcome_label=None)


def trial_json(t):
    return {"detail": jround(t.detail), "condition": jround(t.condition), "invalid": t.invalid, "outcome_label": t.outcome_label}


# ======================================================================== 1. 새 활동 3개: 시행 기록 -> 지표
ALL_ITEMS = cbi.all_items()


def cb_scenario():
    interval = rng.choice([2000, 3000, 4000])
    items = [rng.choice(ALL_ITEMS) for _ in range(rng.randint(2, 8))]
    onsets, t = [], rng.choice([0, 500])
    for _ in items:
        onsets.append(t)
        t += interval
    dec_mode = rng.choice(["full", "none"])
    stream, presses = [], []
    for it, on in zip(items, onsets):
        dec = sorted(rng.randint(250, 1500) for _ in it.parts) if dec_mode == "full" else None
        practice = rng.random() < 0.15
        stream.append(cbs.Presented(it, float(on), dec, "test" if dec else None, practice, None))
        d0 = dec[0] if dec else 600
        b = rng.choices(["correct", "omit", "wrong", "viol", "extra"], weights=[50, 10, 15, 15, 10])[0]
        exp, forb = list(it.expected), list(it.forbidden)
        if b == "correct":
            presses += [(a, on + d0 + rng.randint(-250, 800) + 400 * j) for j, a in enumerate(exp)]
        elif b == "wrong" and exp:
            presses.append((rng.choice([a for a in cbi.ACTIONS if a != exp[0]]), on + d0 + rng.randint(0, 700)))
        elif b == "viol":
            presses.append((rng.choice(forb) if forb else rng.choice(cbi.ACTIONS), on + rng.randint(0, 1800)))
        elif b == "extra":
            presses += [(a, on + d0 + rng.randint(0, 600) + 300 * j) for j, a in enumerate(exp)] + [(rng.choice(cbi.ACTIONS), on + rng.randint(100, interval - 100))]
    if rng.random() < 0.4:  # 모든 지시 창 밖의 입력(첫 지시 전, 마지막 창 끝 뒤)도 섞는다: 시행 밖 입력 수(stream_extra)가 지표에 더해지는지 보려는 것
        presses.append((rng.choice(cbi.ACTIONS), onsets[0] - rng.randint(1, 400)))
    if rng.random() < 0.4:
        presses.append((rng.choice(cbi.ACTIONS), onsets[-1] + interval + rng.randint(1, 800)))
    out = cbs.score_stream(stream, presses, interval)
    extra = out["stream_extra"]
    trials = []
    for i, tr in enumerate(out["trials"]):
        detail = {**tr, "stream_extra": extra if i == 0 else []}  # 파이썬 앱과 같은 모양(첫 시행에 시행 밖 입력)
        trials.append(wrap(detail, practice=bool(tr["practice"]), invalid=rng.random() < 0.04))
    return trials


def sd_scenario():
    trials = sdt.generate(rng.randint(8, 44), rng.choice(["fixed4", "random2_5"]), rng.randint(0, 999))
    if rng.random() < 0.3:
        trials = sdt.practice_trials(rng.randint(0, 99)) + trials
    inputs, onsets, words = [], [], []
    for i, tr in enumerate(trials):
        on = 1000 + 3000 * i
        onsets.append(on)
        r = rng.random()
        if r < 0.55:
            p = [(tr.correct, on + rng.randint(150, 1900))]
        elif r < 0.65:
            p = []
        elif r < 0.8:
            p = [(rng.choice(["t", "s", "wu", "wd"]), on + rng.randint(150, 1900))]
        elif r < 0.9:
            p = [(rng.choice(["t", "s", "wu", "wd"]), on + rng.randint(-600, 149))]
        else:
            p = [(tr.correct, on + rng.randint(2001, 2800))]
        inputs.append(p)
        words.append({"shape_ms": float(rng.randint(0, 300)), "direction_ms": float(rng.randint(300, 800)), "source": "estimate"} if rng.random() < 0.5 else None)
    results = sds.score_session(trials, inputs, onsets, words)
    return [wrap(dict(r), practice=bool(r["practice"]), invalid=rng.random() < 0.03) for r in results]


STATUS = [("correct", None, 1.0), ("correct", None, 1.0), ("incorrect", "pre_change", 0.0), ("incorrect", "cross_info", 0.0), ("incorrect", "not_mentioned", 0.0),
          ("partial", "pre_change", 0.5), ("timeout", None, 0.0), ("dont_know", None, 0.0)]


def lin_scenario():
    out = []
    for _ in range(rng.randint(1, 12)):
        status, err, score = rng.choice(STATUS)
        has_change = rng.random() < 0.4
        detail = {"status": status, "error_type": err, "score": score if rng.random() > 0.05 else None, "has_change": has_change,
                  "submit_latency_ms": rng.choice([None, round(rng.uniform(1500, 9500), 1)])}
        cond = {"has_change": has_change} if rng.random() < 0.5 else {}
        if rng.random() < 0.5:
            detail.pop("has_change")  # 조건 쪽에만 있는 경우
            cond["has_change"] = has_change
        out.append(wrap(detail, practice=rng.random() < 0.08, invalid=rng.random() < 0.05, condition=cond))
    return out


from_trials_cases = []
for aid, make, count in [("cheongbaek_flags", cb_scenario, 50), ("shape_direction_switch", sd_scenario, 40), ("listening_in_noise", lin_scenario, 40)]:
    for i in range(count):
        trials = make()
        from_trials_cases.append({"activity": aid, "name": f"{aid}_{i}", "trials": [trial_json(t) for t in trials], "expected": jround(ind.from_trials(aid, trials))})
for aid in ind.NEW_ACTIVITIES:  # 빈 목록, 연습뿐인 목록, 알 수 없는 활동
    from_trials_cases.append({"activity": aid, "name": f"{aid}_empty", "trials": [], "expected": jround(ind.from_trials(aid, []))})
from_trials_cases.append({"activity": "no_such_activity", "name": "unknown", "trials": [trial_json(wrap({"result": "COR"}))], "expected": jround(ind.from_trials("no_such_activity", [wrap({"result": "COR"})]))})

# ======================================================================== 2. 기존 5개 활동: 채점 평가 -> 지표
KEEP = ("score", "insufficient", "counts", "n", "song_metrics", "flag_metrics")


def evaluate_raw(aid, raw):
    ev = session.evaluate(CFG, {"config_activity": aid, "raw": raw, "activity_id": aid})
    out = {k: ev.get(k) for k in KEEP}
    out["d"] = {"rt": ev["d"]["rt"]}
    return jround(out)


PARAMS = engine.window_params(CFG)
FLAG_POOL = ["청1 > 청 @640", "청2 !백 > 청청/ @700", "청1 백1 > 청/백 @590", "!백 > ", "청2 > 청 @810", "청1 > 백 @500", "청3 > 청청청 @900", "백2 > ", "청1 !백 청2 > 청/백/청청 @500",
             "청1 > 청 @5", "청1 > 청 @10", "청2 > 백백", "!청 !백 > /"]
SONG_BASE = engine.song_word_params(CFG)


def raw_voice():
    problems = []
    for pi in range(rng.randint(1, 2)):
        k = rng.randint(4, 8)
        utt, t = [], 0
        for _ in range(k):
            utt.append({"spk": rng.choice("ABC"), "t": t})
            t += 3000
        presses = [{"key": rng.choice("FJ"), "t": u["t"] + rng.randint(100, 1500)} for u in utt if rng.random() < 0.7]
        problems.append({"problem_index": pi, **{k2: PARAMS[k2] for k2 in ("windowMs", "lateEndMs", "marginMs")}, "utterances_in": utt, "presses": presses, "reference_speaker": "A"})
    return {"problems": problems}


def raw_flag():
    lines = [rng.choice(FLAG_POOL) for _ in range(rng.randint(4, 12))]
    trials = [cl.parse_flag_line(line) for line in lines]
    return {"trials": [{"instr": t["instr"], "resp": t["resp"], "rt": t["rt"]} for t in trials]}


def raw_song():
    targets = sorted(rng.sample(range(1000, 60000, 900), rng.randint(3, 9)))
    presses = [t + rng.randint(100, 1800) for t in targets if rng.random() < 0.7] + [rng.randint(500, 60000) for _ in range(rng.randint(0, 3))]
    n = len(targets)
    return {"input": {**SONG_BASE, "targets": targets, "presses": presses, "reported": rng.choice([None, n, n + 1, max(0, n - 2)]), "actualCount": n, "durationMs": 62000}}


REPEAT_POOL = [("나는 오늘 학교에 갔다", "나는 오늘 학교에 갔다", 0.95), ("나는 오늘 학교에 갔다", "나는 학교에 갔다", 0.95), ("나는 오늘 학교에 갔다", "오늘 나는 학교에 갔다", 0.93),
               ("고양이가 창가에서 잤다", "고양이가 창가에서 자고 있다 오늘", 0.91), ("하나 둘 셋", "", 0.99), ("하나 둘 셋", "하나 둘 셋", 0.8), ("하나 둘 셋", "셋 둘 하나", 0.97), ("A b, c!", "a b c", 1)]
MEMORY_POOL = [(["사과"], "사과"), (["사과"], "사과를"), (["배"], "배를"), (["사과"], "사자"), (["사과"], ""), (["기차", "열차"], "기차"), (["고양이"], "고양 이!")]


def raw_repeat():
    return {"rows": [{"ref": r, "resp": s, "conf": c, "rt": rng.choice([None, rng.randint(500, 1500)])} for r, s, c in (rng.choice(REPEAT_POOL) for _ in range(rng.randint(3, 8)))]}


def raw_memory():
    return {"rows": [{"accepted": a, "resp": r, "rt": rng.choice([None, rng.randint(600, 2000)]), "qtype": rng.choice(["fact", "inference"]), "review": rng.random() < 0.3}
                     for a, r in (rng.choice(MEMORY_POOL) for _ in range(rng.randint(3, 8)))]}


evals, skipped = {}, 0
for aid, make in [("voice_react", raw_voice), ("flag_game", raw_flag), ("song_word", raw_song), ("repeat_say", raw_repeat), ("memory_answer", raw_memory)]:
    evals[aid] = []
    while len(evals[aid]) < 14:
        try:
            evals[aid].append(evaluate_raw(aid, make()))
        except Exception:
            skipped += 1
from_eval_cases = []
for aid, pool in evals.items():
    sets = [[e] for e in pool] + [pool[i:i + 3] for i in range(0, len(pool) - 2, 3)] + [[]]
    insufficient = {**pool[0], "insufficient": "자료 부족: 테스트용"}
    sets.append([insufficient, pool[1]])
    sets.append([insufficient])
    for i, evs in enumerate(sets):
        from_eval_cases.append({"activity": aid, "name": f"{aid}_{i}", "evaluations": evs, "expected": jround(ind.from_evaluations(aid, evs))})

# ======================================================================== 3. 지표 -> 요소 점수 (모든 활동의 지표를 합친 입력)
by_activity = {}
for c in from_trials_cases:
    if c["expected"]:
        by_activity.setdefault(c["activity"], []).append(c["expected"])
for c in from_eval_cases:
    if c["expected"]:
        by_activity.setdefault(c["activity"], []).append(c["expected"])


def element_block(weights_path):
    if weights_path is None:
        os.environ.pop(matrix.WEIGHTS_ENV, None)
    else:
        os.environ[matrix.WEIGHTS_ENV] = str(weights_path)
    cfg = engine.load_config()
    m = matrix.load_matrix(cfg)
    return m


element_cases = []
for i in range(24):
    chosen = {aid: rng.choice(pool) for aid, pool in by_activity.items() if rng.random() < 0.7}
    if i == 0:
        chosen = {aid: pool[0] for aid, pool in by_activity.items()}  # 모든 활동이 있는 경우
    if i == 1:
        chosen = {}  # 아무 값도 없는 경우
    element_cases.append({"name": f"combined_{i}", "indicators": chosen})
for weights_name, path in (("fake", FAKE), ("real", None)):
    m = element_block(path)
    for c in element_cases:
        c[f"expected_{weights_name}"] = jround(es.element_scores(c["indicators"], CFG, m))
os.environ.pop(matrix.WEIGHTS_ENV, None)

baseline = {"_comment": "지표 계산·요소 점수 파이썬 정답지(2-4). tools/py/make_indicator_baseline.py가 만든다. 직접 고치지 않는다.", "seed": SEED,
            "from_trials": from_trials_cases, "from_evaluations": from_eval_cases, "element_scores": element_cases}
dest = ROOT / "tests" / "fixtures" / "python_indicator_baseline.json"
dest.write_text(json.dumps(baseline, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n", encoding="utf-8")
ok = sum(1 for c in element_cases if any(v["status"] == "ok" for v in c["expected_fake"].values()))
print(f"저장: {dest.relative_to(ROOT)} ({dest.stat().st_size / 1e6:.2f} MB)")
print(f"시행→지표 {len(from_trials_cases)}건 | 평가→지표 {len(from_eval_cases)}건 (평가 계산 중 파이썬이 처리 못 해 건너뛴 입력 {skipped}) | 요소 점수 {len(element_cases)}건 (가짜 가중치에서 점수가 나온 것 {ok})")
