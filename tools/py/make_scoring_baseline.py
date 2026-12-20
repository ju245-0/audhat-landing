"""2-3 구간의 파이썬 "정답지": tests/fixtures/python_scoring_baseline.json

JS로 옮긴 채점(분류기 5개, 청기백기, 모양 방향 바꾸기, 기억하고 답변하기, 소음 속 듣기)이 파이썬과 같은 값을 내는지 비교하는 데 쓴다.
- 입력은 legacy_python/tests/ 의 기존 테스트 입력을 그대로 쓰고, 씨앗을 고정한 무작위 시나리오를 더했다(같은 씨앗이면 같은 파일이 나온다).
- 읽기 전용: legacy_python은 수정하지 않는다.

실행: .venv-v2\\Scripts\\python.exe tools\\py\\make_scoring_baseline.py
"""
import dataclasses
import json
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "legacy_python"))

from activities.cheongbaek_flags import items as cbi, scoring as cbs  # noqa: E402
from activities.listening_in_noise import scoring as lin  # noqa: E402
from activities.recall_answer import normalization as ran, question_bank as qb, scoring as ras  # noqa: E402
from activities.recall_answer.spelling_adapter import spelling_distance  # noqa: E402
from activities.shape_direction_switch import config as sdc, scoring as sds, trials as sdt  # noqa: E402
from core.scoring import classifiers as cl, engine  # noqa: E402

SEED = 20261113
rng = random.Random(SEED)
CFG = engine.load_config()


def jround(value):
    """JSON을 한 번 거쳐 JS가 받는 것과 같은 모양(정수형 실수는 정수 등)으로 맞춘다."""
    return json.loads(json.dumps(value, ensure_ascii=False, allow_nan=False))


baseline: dict = {"_comment": "파이썬 채점 정답지(2-3). tools/py/make_scoring_baseline.py가 만든다. 직접 고치지 않는다.", "seed": SEED}

# ======================================================================== A. 기존 5개 활동 분류기 (엔진 JS와 같아야 한다)
FLAG_LINES = ["청2 !백 > 청청/ @640", "청2 > 청 @700", "청2 > 백백", "청2 > 백백백", "청2 > ", "!백 > ", "!백 > 백", "!백 > 청", "청1 백1 > 청", "청1 백1 > 청/",
              "청1 !백 청2 > 청/백/청청 @500", "!청 !백 > /", "청3 > 청청청청 @900"]
FLAG_EXAMPLE_LINES = ["청2 !백 청1 > 청청//청 @640", "청2 !백 청1 > 청//청 @700", "청2 !백 청1 > 청청//청청", "청2 !백 청1 > 청청/백/청", "청2 !백 청1 > 청백//청",
                      "청2 !백 청1 > 백청청//청", "청2 !백 청1 > ", "청2 !백 청1 > 청청/청", "백1 청2 > 백/청청 @590"]
params = engine.window_params(CFG)
utter_a = [{"spk": "A", "t": 0}, {"spk": "B", "t": 3000}, {"spk": "A", "t": 6000}, {"spk": "A", "t": 9000}, {"spk": "B", "t": 12000}]
utter_b = [{"spk": "A", "t": 0}, {"spk": "B", "t": 3000}, {"spk": "A", "t": 6000}]
utter_c = utter_a + [{"spk": "C", "t": 15000}]
voice_inputs = [
    {**params, "utterances": utter_a, "refSpeaker": "A", "presses": [{"key": "J", "t": 3400}, {"key": "J", "t": 6900}, {"key": "F", "t": 9300}, {"key": "J", "t": 12000.5}]},
    {**params, "utterances": utter_b, "refSpeaker": "A", "presses": [{"key": "J", "t": 3900}, {"key": "J", "t": 3900.5}, {"key": "F", "t": 7400}]},
    {**params, "utterances": utter_c, "refSpeaker": "A", "presses": [{"key": "J", "t": -50}, {"key": "J", "t": 3400}, {"key": "F", "t": 3500}, {"key": "F", "t": 6900}, {"key": "F", "t": 9300},
                                                                         {"key": "J", "t": 12900}, {"key": "J", "t": 12900.4}, {"key": "F", "t": 17000}]},
    {**params, "marginMs": None, "utterances": utter_a, "refSpeaker": "A", "presses": [{"key": "J", "t": 3400}, {"key": "F", "t": 6700}]},  # 안전 규칙 없음(v1 동작)
]
repeat_rows = [
    [{"ref": "나는 오늘 학교에 갔다", "resp": "나는 오늘 학교에 갔다", "conf": 0.95, "rt": 800}, {"ref": "나는 오늘 학교에 갔다", "resp": "나는 학교에 갔다", "conf": 0.95, "rt": 900},
     {"ref": "나는 오늘 학교에 갔다", "resp": "나는 오늘 큰 학교에 갔다", "conf": 0.95, "rt": 1000}, {"ref": "나는 오늘 학교에 갔다", "resp": "오늘 나는 학교에 갔다", "conf": 0.95, "rt": 700},
     {"ref": "나는 오늘 학교에 갔다", "resp": "", "conf": 0.95, "rt": None}, {"ref": "나는 오늘 학교에 갔다", "resp": "나는 오늘 학교에 갔다", "conf": 0.8, "rt": 900},
     {"ref": "나는 오늘 학교에 갔다", "resp": "나는 오늘 학교", "conf": 0.5, "rt": 900}],
    [{"ref": "나는 오늘 학교에 갔다", "resp": "나는 학교에 갔다", "conf": 0.95, "rt": 900}, {"ref": "나는 오늘 학교에 갔다", "resp": "오늘 나는 학교에 갔다", "conf": 0.95, "rt": 700},
     {"ref": "고양이가 창가에서 잤다", "resp": "고양이가 창가에서 자고 있다 오늘", "conf": 0.91, "rt": 1100}, {"ref": "A b, c!", "resp": "a b c", "conf": 1, "rt": None},
     {"ref": "하나 둘 셋", "resp": "", "conf": 0.99, "rt": None}, {"ref": "하나 둘 셋", "resp": "하나 둘 셋", "conf": 0.8, "rt": 900}, {"ref": "하나 둘 셋", "resp": "셋 둘 하나", "conf": None, "rt": 600}],
]
memory_rows = [
    [{"accepted": ["사과"], "resp": "사과", "rt": 900, "qtype": "fact", "review": False}, {"accepted": ["사과"], "resp": "사과를", "rt": 1000, "qtype": "fact", "review": False},
     {"accepted": ["배"], "resp": "배를", "rt": 1000, "qtype": "fact", "review": False}, {"accepted": ["사과"], "resp": "사자", "rt": 800, "qtype": "inference", "review": True},
     {"accepted": ["사과"], "resp": "", "rt": None, "qtype": "fact", "review": False}],
    [{"accepted": ["사과", "애플"], "resp": "사과를", "rt": 900, "qtype": "fact", "review": False}, {"accepted": ["배"], "resp": "배를 먹었어요", "rt": 1000, "qtype": "fact", "review": True},
     {"accepted": ["사과"], "resp": "사자", "rt": 800, "qtype": "inference", "review": True}, {"accepted": ["기차", "열차 "], "resp": "기차", "rt": None, "qtype": "inference", "review": False},
     {"accepted": ["사과"], "resp": "", "rt": None, "qtype": "fact", "review": False}, {"accepted": ["고양이"], "resp": "고양 이!", "rt": 700, "qtype": "fact", "review": False}],
]
song_base = {"windowMs": 1000, "lateTolMs": 500, "targets": [1000, 5000, 9000, 20000], "nontargets": [3000, 7000, 12000],
             "presses": [1300, 5900, 3200, 8000, 3200.5, 12500, 16000, 21700], "reported": 5, "actualCount": 4, "durationMs": 24000}
song_inputs = [
    {"windowMs": 1000, "lateTolMs": 500, "targets": [1000, 5000, 9000], "presses": [1300, 5900, 3200, 8000, 3200.5, 12000], "reported": 4, "actualCount": 3, "durationMs": 14000},
    song_base, {**song_base, "reported": None},
    {**engine.song_word_params(CFG), "targets": [1000, 1800, 5000], "presses": [1100, 1700, 2500, 5400, 5405], "reported": 3, "actualCount": 3, "durationMs": 9000},  # 정답 범위가 겹치는 경우 + 안전 규칙
    {"windowMs": 800, "lateTolMs": 700, "marginMs": 200, "targets": [1000, 2000], "presses": [900, 1500, 1700, 2100], "reported": None, "actualCount": 2, "durationMs": 5000},
]

classifiers = []
for line in FLAG_LINES:
    classifiers.append({"fn": "parseFlagLine", "cfg": False, "input": line, "expected": jround(cl.parse_flag_line(line))})
flag_sets = {"flag_all": FLAG_LINES, "flag_first3": FLAG_LINES[:3], "flag_examples": FLAG_EXAMPLE_LINES}
for name, lines in flag_sets.items():
    trials = [cl.parse_flag_line(line) for line in lines]
    classifiers.append({"fn": "flagGame", "cfg": True, "name": name, "input": jround(trials), "expected": jround(cl.flag_game(CFG, trials))})
for i, inp in enumerate(voice_inputs):
    classifiers.append({"fn": "voiceReact", "cfg": True, "name": f"voice_{i}", "input": inp, "expected": jround(cl.voice_react(CFG, inp))})
for i, rows in enumerate(repeat_rows):
    out = cl.repeat_say(CFG, rows)
    out.pop("holds", None)  # 파이썬 포트가 덧붙인 키(JS에는 없다). 기존 비교 테스트도 같은 방식으로 뺀다
    classifiers.append({"fn": "repeatSay", "cfg": True, "name": f"repeat_{i}", "input": rows, "expected": jround(out)})
for i, rows in enumerate(memory_rows):
    classifiers.append({"fn": "memoryAnswer", "cfg": True, "name": f"memory_{i}", "input": rows, "expected": jround(cl.memory_answer(CFG, rows))})
for i, inp in enumerate(song_inputs):
    classifiers.append({"fn": "songWord", "cfg": True, "name": f"song_{i}", "input": inp, "expected": jround(cl.song_word(CFG, inp))})
baseline["classifiers"] = classifiers

# ======================================================================== B. 청기백기
ALL_ITEMS = cbi.all_items()


def presented(spec, onset=0.0, decision=None, practice=False, level=None):
    item = cbi.build_item(spec)
    return item, cbs.Presented(item, onset, decision, "test" if decision else None, practice, level)


def cb_case(name, specs, presses, interval=3000, onsets=None, decisions=None, practices=None):
    """specs=[지시 명세], onsets 기본 = 0, interval, 2*interval ..."""
    onsets = onsets or [i * interval for i in range(len(specs))]
    decisions = decisions or [None] * len(specs)
    practices = practices or [False] * len(specs)
    items, stream = [], []
    for spec, on, dec, pr in zip(specs, onsets, decisions, practices):
        item, p = presented(spec, float(on), dec, pr)
        items.append(item)
        stream.append(p)
    out = cbs.score_stream(stream, presses, interval)
    return {
        "name": name, "interval_ms": interval,
        "stream": [{"item": it.to_dict(), "onset_ms": p.onset_ms, "decision_ms": p.decision_ms, "decision_source": p.decision_source, "practice": p.practice, "level": p.level}
                   for it, p in zip(items, stream)],
        "presses": [[a, t] for a, t in presses],
        "expected": jround(out), "expected_summary": jround(cbs.summarize(out["trials"], len(out["stream_extra"]))),
    }


cb_cases = []
bu, wd, neg_bu = [("bu", False)], [("wd", False)], [("bu", True)]
cmp_spec = [("bu", False), ("wd", False)]
neg_spec = [("bu", True), ("wd", False)]
pure = [("wd", True)]
# --- 파이썬 tests/test_cheongbaek_flags.py 의 입력
cb_cases += [
    cb_case("correct_rt_from_decision", [bu], [("bu", 1400)], decisions=[[600]]),
    cb_case("early_correct", [bu], [("bu", 400)], decisions=[[600]]),
    cb_case("omission_no_press", [cmp_spec], []),
    cb_case("omission_partial", [cmp_spec], [("bu", 500)]),
    cb_case("order_swap", [cmp_spec], [("wd", 500), ("bu", 900)]),
    cb_case("flag_error", [bu], [("wu", 500)]),
    cb_case("direction_error", [bu], [("bd", 500)]),
    cb_case("flag_and_direction_error", [bu], [("wd", 500)]),
    cb_case("negation_action_correct", [neg_spec], [("wd", 900)]),
    cb_case("negation_hasty", [neg_spec], [("bu", 100)], decisions=[[300, 1500]]),
    cb_case("negation_comprehension", [neg_spec], [("bu", 900)], decisions=[[300, 1500]]),
    cb_case("pure_neg_correct", [pure], []),
    cb_case("pure_neg_violation", [pure], [("wd", 1200)], decisions=[[400]]),
    cb_case("pure_neg_other_key_is_ext", [pure], [("bu", 1200)]),
    cb_case("extra_input_after_correct", [bu], [("bu", 500), ("wu", 900)]),
    cb_case("late_previous_key", [bu, wd], [("bu", 3200), ("wd", 4000)], onsets=[0, 3000]),
    cb_case("same_key_next_is_current_correct", [bu, bu], [("bu", 3200)], onsets=[0, 3000]),
    cb_case("extra_outside_windows_and_chatter", [bu], [("wu", 200), ("bu", 1500), ("bu", 1510), ("bu", 5000)], onsets=[1000]),
    cb_case("summary_excludes_practice", [bu, pure, bu, neg_spec], [("bu", 1000), ("wd", 3200), ("wu", 6300), ("bu", 9100)], onsets=[0, 3000, 6000, 9000],
            decisions=[[400], [400], [400], [400, 900]], practices=[False, False, True, False]),
    cb_case("empty_stream_summary", [], []),
    # --- 경계(시각이 정확히 같을 때): 결정점, 창 경계, 채터링 간격
    cb_case("boundary_negation_exactly_at_decision_point", [neg_spec], [("bu", 300)], decisions=[[300, 1500]]),
    cb_case("boundary_pure_neg_exactly_at_decision_point", [pure], [("wd", 400)], decisions=[[400]]),
    cb_case("boundary_correct_exactly_at_decision_point", [bu], [("bu", 600)], decisions=[[600]]),
    cb_case("boundary_press_exactly_at_next_onset", [bu, wd], [("wd", 3000)], onsets=[0, 3000]),
    cb_case("boundary_press_exactly_at_last_window_end", [bu], [("bu", 3000)]),
    cb_case("boundary_chatter_exactly_at_gap", [bu], [("bu", 1500), ("bu", 1530), ("bu", 1561)]),
]


def build_cb_fuzz(count):
    made, skipped = [], 0
    while len(made) < count:
        interval = rng.choice([2000, 2500, 3000, 4000])
        k = rng.randint(1, 6)
        specs_items = [rng.choice(ALL_ITEMS) for _ in range(k)]
        t, onsets = rng.choice([0, 0, 500, 1000]), []
        for _ in specs_items:
            onsets.append(t)
            t += interval + rng.choice([0, 0, 0, 150, -150])
        dec_mode = rng.choice(["full", "full", "none", "empty"])
        stream_items, decisions, practices = [], [], []
        for it in specs_items:
            if dec_mode == "full":
                dec = sorted(rng.randint(250, 1500) for _ in it.parts)
            elif dec_mode == "empty":
                dec = []
            else:
                dec = None
            decisions.append(dec)
            practices.append(rng.random() < 0.15)
        presses = []
        for it, on, dec in zip(specs_items, onsets, decisions):
            d0 = (dec[0] if dec else 600)
            behavior = rng.choices(["correct", "omit", "partial", "wrongkey", "swap", "viol", "extra", "late"], weights=[40, 10, 8, 10, 6, 10, 8, 8])[0]
            exp, forb = list(it.expected), list(it.forbidden)
            if behavior == "correct":
                presses += [(a, on + d0 + rng.randint(-300, 900) + 400 * j) for j, a in enumerate(exp)]
            elif behavior == "partial" and len(exp) >= 2:
                presses.append((exp[0], on + d0 + rng.randint(0, 600)))
            elif behavior == "wrongkey" and exp:
                others = [a for a in cbi.ACTIONS if a != exp[0]]
                presses.append((rng.choice(others), on + d0 + rng.randint(0, 800)))
                presses += [(a, on + d0 + 500 + rng.randint(0, 400) + 300 * j) for j, a in enumerate(exp[1:])]
            elif behavior == "swap" and len(exp) == 2:
                presses += [(exp[1], on + d0 + rng.randint(0, 300)), (exp[0], on + d0 + 400 + rng.randint(0, 300))]
            elif behavior == "viol":
                key = rng.choice(forb) if forb else rng.choice(cbi.ACTIONS)
                presses.append((key, on + rng.randint(0, 1800)))
            elif behavior == "extra":
                presses += [(a, on + d0 + rng.randint(0, 700) + 300 * j) for j, a in enumerate(exp)]
                presses += [(rng.choice(cbi.ACTIONS), on + rng.randint(100, interval - 100)) for _ in range(rng.randint(1, 2))]
            elif behavior == "late":
                presses += [(a, on + interval + rng.randint(10, 400) + 200 * j) for j, a in enumerate(exp)]
        if presses and rng.random() < 0.15:
            a, tt = rng.choice(presses)
            presses.append((a, tt + rng.randint(1, 25)))  # 채터링
        if rng.random() < 0.2:
            presses.append((rng.choice(cbi.ACTIONS), onsets[0] - rng.randint(1, 500)))
        if rng.random() < 0.2:
            presses.append((rng.choice(cbi.ACTIONS), onsets[-1] + interval + rng.randint(1, 900)))
        rng.shuffle(presses)
        try:
            specs = [[(p.action, p.negated) for p in it.parts] for it in specs_items]
            made.append(cb_case(f"fuzz_{len(made)}", specs, presses, interval, onsets, decisions, practices))
        except Exception:  # 파이썬이 처리하지 못하는 입력은 비교 대상이 아니다(몇 개인지 기록한다)
            skipped += 1
    return made, skipped


cb_fuzz, cb_skipped = build_cb_fuzz(400)
baseline["cheongbaek_flags"] = {"curated": cb_cases, "fuzz": cb_fuzz, "fuzz_skipped_by_python": cb_skipped}

# ======================================================================== C. 모양 방향 바꾸기
def mk(rule="shape", cue_type="switch", position=0, shape="square", direction="up", index=1):
    return sdt.Trial(index, rule, rule if position == 0 else None, cue_type if position == 0 else None, position, shape, direction)


def trial_dict(tr):
    d = tr.to_dict()
    return d


sd_classify = []


def sd_c(name, trial, presses, onset=1000.0, words=None):
    out = sds.classify_trial(trial, presses, onset, None, words)
    sd_classify.append({"name": name, "trial": trial_dict(trial), "presses": [[k, t] for k, t in presses], "stim_onset_ms": onset, "words": words, "expected": jround(out)})


sw = mk("direction", "switch", 0, "square", "up")
for name, tr, pr in [
    ("cor", sw, [("wu", 1500)]), ("wrl", sw, [("wd", 1500)]), ("swf_other_correct", sw, [("s", 1500)]), ("swf_other_wrong", sw, [("t", 1500)]),
    ("rmf_continue", mk("direction", "switch", 2, "square", "up"), [("s", 1500)]), ("rmf_repeat_cue", mk("direction", "repeat", 0, "square", "up"), [("s", 1500)]),
    ("omi", sw, []), ("early_prep", sw, [("wu", 900)]), ("early_post_onset", sw, [("wu", 1100)]), ("late", sw, [("wu", 3500)]),
    ("boundary_150", sw, [("wu", 1150)]), ("boundary_2000", sw, [("wu", 3000)]), ("extra_inputs", sw, [("wu", 1500), ("wd", 1700)]),
    ("initial_cue_wrong_rule", mk("shape", "initial", 0, "square", "up", 0), [("wu", 1500)]),
]:
    sd_c(name, tr, pr)
words = {"shape_ms": 100.0, "direction_ms": 600.0, "source": "estimate"}
sd_c("words_shape_rule", mk("shape", "switch", 0, "triangle", "up"), [("t", 1900)], words=words)
sd_c("words_direction_rule", mk("direction", "switch", 0, "triangle", "up"), [("wu", 1900)], words=words)
sd_c("words_missing", mk("shape", "switch", 0, "triangle", "up"), [("t", 1900)])


def sd_session(name, trials, inputs, onsets, words_list=None):
    results = sds.score_session(trials, inputs, onsets, words_list)
    return {"name": name, "trials": [trial_dict(t) for t in trials], "inputs": [[[k, t] for k, t in i] for i in inputs], "stim_onsets_ms": onsets, "words": words_list,
            "expected": jround(results), "expected_summary": jround(sds.summarize(results))}


sd_sessions = [sd_session("error_run_after_switch_failure",
                          [mk("shape", "initial", 0, index=0), mk("direction", "switch", 0, "square", "up", 1), mk("direction", "switch", 1, "square", "up", 2),
                           mk("direction", "switch", 2, "square", "down", 3), mk("direction", "switch", 3, "square", "down", 4)],
                          [[("s", 1500)], [("s", 4500)], [("s", 7500)], [("wd", 10500)], [("wu", 13500)]], [1000, 4000, 7000, 10000, 13000])]
for s in range(60):
    mode = rng.choice(["fixed4", "random2_5"])
    n = rng.randint(6, 44)
    trials = sdt.generate(n, mode, s)
    if rng.random() < 0.3:
        trials = sdt.practice_trials(s) + trials
    onsets, inputs, words_list = [], [], []
    for i, tr in enumerate(trials):
        on = 1000 + 3000 * i
        onsets.append(on)
        r = rng.random()
        presses = []
        if r < 0.50:
            presses = [(tr.correct, on + rng.randint(150, 1900))]
        elif r < 0.58:
            presses = []
        elif r < 0.70:
            presses = [(rng.choice(["t", "s", "wu", "wd"]), on + rng.randint(150, 1900))]
        elif r < 0.77:
            presses = [(rng.choice(["t", "s", "wu", "wd"]), on + rng.randint(-800, 149))]
        elif r < 0.83:
            presses = [(tr.correct, on + rng.randint(2001, 2900))]
        elif r < 0.90:
            presses = [(tr.correct, on + rng.choice([150, 2000, 149.5, 2000.5]))]
        else:
            presses = [(rng.choice(["t", "s", "wu", "wd"]), on + rng.randint(150, 1000)), (rng.choice(["t", "s", "wu", "wd"]), on + rng.randint(1000, 2500))]
        if presses and rng.random() < 0.15:
            presses.append((rng.choice(["t", "s", "wu", "wd"]), presses[-1][1] + rng.randint(50, 600)))
        inputs.append(presses)
        words_list.append({"shape_ms": float(rng.randint(0, 400)), "direction_ms": float(rng.randint(300, 900)), "source": "estimate"} if rng.random() < 0.5 else None)
    sd_sessions.append(sd_session(f"fuzz_{s}", trials, inputs, onsets, words_list if rng.random() < 0.7 else None))


def synth(rows):
    return [{"index": i, "rule": r, "cue_type": c, "position": p, "result": res, "rt_ms": rt, "practice": False, "extra_inputs": 0, "post_switch_error_run": False}
            for i, (r, c, p, res, rt) in enumerate(rows)]


sd_summaries = []
for name, rows, extra in [
    ("switch_cost_exclusions", synth([("shape", "initial", 0, "COR", 500), ("shape", "switch", 0, "COR", 900), ("shape", None, 1, "COR", 600), ("shape", "repeat", 0, "COR", 600),
                                      ("shape", None, 1, "WRL", 600), ("shape", "switch", 0, "COR", 1500), ("shape", None, 1, "COR", 600), ("shape", "repeat", 0, "COR", 700),
                                      ("shape", "switch", 0, "EARLY", 100)]), None),
    ("rates_and_practice_exclusion", None, True),
    ("empty", [], None),
]:
    if rows is None:
        rows = synth([("shape", "initial", 0, "COR", 500), ("shape", "switch", 0, "SWF", 700), ("direction", None, 1, "RMF", 600), ("direction", None, 2, "OMI", None)])
        rows.append({**rows[0], "practice": True, "result": "WRL"})
    sd_summaries.append({"name": name, "rows": rows, "expected": jround(sds.summarize(rows))})
baseline["shape_direction_switch"] = {"classify": sd_classify, "sessions": sd_sessions, "summaries": sd_summaries}

# ======================================================================== D. 기억하고 답변하기 / 소음 속 듣기
bank = qb.load_question_bank()
lin_stories, lin_questions = lin.load_samples()
stories_by_id = {s.story_id: s for s in bank.stories}
lin_story_by_id = {s.story_id: s for s in lin_stories}


def battery(q, s):
    out = []

    def add(x):
        if x not in out:
            out.append(x)

    for u in q.units:
        add(u.canonical)
        for a in u.accepted[:3]:
            add(a)
        for a in u.pending_accepted[:2]:
            add(a)
        add(u.canonical + "요")
        add("그건 " + u.canonical + " 입니다")
        if len(u.canonical) > 1:
            add(u.canonical[:-1])
            add(u.canonical[:-1] + "가")
        add("  " + u.canonical.upper() + " !! ")
    if len(q.units) > 1:
        canon = [u.canonical for u in q.units]
        add(",".join(canon))
        add(",".join(reversed(canon)))
        add(canon[0] + ",모름")
        add(",".join(canon) + ",여분")
        add(canon[0] + "," + canon[0])
    for a in q.difficulty_metadata.get("pre_change_accepted", [])[:2]:
        add(a)
    for c in q.confusables[:2]:
        add(c)
    for c in q.input_error_candidates[:2]:
        add(c)
    for f in [f for iu in s.info_units for f in iu.forms][:4]:
        add(f)
    for x in ["모름", "모르겠어요", "기억 안 나요", "", "   ", "엉뚱한답", "7시", "3 다시 2", "3의 2", "7-4", "칠 다시 사", "1,2", ".", "!!"]:
        add(x)
    return out


def result_dict(res):
    return jround(dataclasses.asdict(res))


recall_cases, lin_cases = [], []
used_q, used_s = {}, {}
step = max(1, len(bank.questions) // 70)
for q in bank.questions[::step]:
    s = stories_by_id[q.story_id]
    used_q[("recall", q.question_id)], used_s[("recall", s.story_id)] = q.to_dict(), s.to_dict()
    for text in battery(q, s):
        for auto in ([False, True] if not text.strip() else [False]):
            recall_cases.append({"qid": q.question_id, "response": text, "auto": auto, "expected": result_dict(ras.score_response(q, s, text, auto_submitted=auto))})
for q in lin_questions:
    s = lin_story_by_id[q.story_id]
    used_q[("lin", q.question_id)], used_s[("lin", s.story_id)] = q.to_dict(), s.to_dict()
    for text in battery(q, s):
        for auto in ([False, True] if not text.strip() else [False]):
            lin_cases.append({"qid": q.question_id, "response": text, "auto": auto, "expected": jround(lin.score_answer(q, s, text, auto_submitted=auto))})

NORM_TEXTS = ["  사과 ", "사 과", "APPLE.", "사과!!", "사과~", "3 다시 2", "3다시2", "3의 2", "3의2", "3-2", "칠 다시 사", "2호선", "", "   ", "A b, c!", "ＡＢＣ", "가나다 라마바", " 공백 ", "é", "한\n글"]
LEV_PAIRS = [["사과", "사자"], ["", "abc"], ["abc", ""], ["같다", "같다"], ["가나다", "가다"], ["kitten", "sitting"], ["아이가", "아이"], ["칠", "7"]]
baseline["recall_answer"] = {
    "questions": {k[1]: v for k, v in used_q.items() if k[0] == "recall"}, "stories": {k[1]: v for k, v in used_s.items() if k[0] == "recall"},
    "cases": recall_cases,
    "normalize_answer": [{"text": t, "expected": ran.normalize_answer(t)} for t in NORM_TEXTS],
    "response_units": [{"text": t, "n": n, "expected": ran.normalize_response_units(t, n)} for t in ["사과,배", "사과, 배 ,감", "사과", ""] for n in (1, 2, 3)],
    "levenshtein": [{"a": a, "b": b, "expected": spelling_distance(a, b)} for a, b in LEV_PAIRS],
}
baseline["listening_in_noise"] = {
    "questions": {k[1]: v for k, v in used_q.items() if k[0] == "lin"}, "stories": {k[1]: v for k, v in used_s.items() if k[0] == "lin"},
    "cases": lin_cases,
    "normalize_number_answer": [{"text": t, "expected": lin.normalize_number_answer(t)} for t in NORM_TEXTS + ["3 - 2", "3- 2", "10의 20", "2호선 3다시4"]],
}

# ======================================================================== E. 파이썬 반올림 (JS pyRound 검증용)
round_cases = []
for nd in (0, 1, 3):
    for k in range(0, 160):
        x = k / 16
        round_cases.append({"x": x, "nd": nd, "expected": round(x, nd)})  # 정확히 절반인 값이 섞여 있다
        round_cases.append({"x": -x, "nd": nd, "expected": round(-x, nd)})
    for _ in range(150):
        x = rng.uniform(-300, 3000) if rng.random() < 0.5 else rng.random()
        round_cases.append({"x": x, "nd": nd, "expected": round(x, nd)})
baseline["python_round"] = round_cases

dest = ROOT / "tests" / "fixtures" / "python_scoring_baseline.json"
dest.write_text(json.dumps(baseline, ensure_ascii=False, indent=None, allow_nan=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"저장: {dest.relative_to(ROOT)} ({dest.stat().st_size / 1e6:.2f} MB)")
print(f"분류기 {len(classifiers)} | 청기백기 {len(cb_cases)}+{len(cb_fuzz)} (파이썬이 처리 못 해 뺀 것 {cb_skipped}) | 모양방향 분류 {len(sd_classify)}, 세션 {len(sd_sessions)}, 요약 {len(sd_summaries)}")
print(f"기억하고 답변하기 {len(recall_cases)} (문제 {len(baseline['recall_answer']['questions'])}) | 소음 속 듣기 {len(lin_cases)} (문제 {len(baseline['listening_in_noise']['questions'])}) | 반올림 {len(round_cases)}")
