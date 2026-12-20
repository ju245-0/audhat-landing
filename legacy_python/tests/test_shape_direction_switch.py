"""모양 방향 바꾸기: 문항 생성 조건, 채점 코드, 전환 비용, 키 배치(청기백기와 공유 칸)."""
from collections import Counter

import pytest

from activities.cheongbaek_flags import config as cb
from activities.shape_direction_switch import config, scoring as sc, trials as tr


def mk(rule="shape", cue_type="switch", position=0, shape="square", direction="up", index=1):
    return tr.Trial(index, rule, rule if position == 0 else None, cue_type if position == 0 else None, position, shape, direction)


def test_keys_share_the_right_column_with_cheongbaek_and_do_not_overlap():
    k = config.SHAPE_DIRECTION_KEYS
    assert k == {"t": "5", "s": "2", "wu": "6", "wd": "3"}  # 세모=5, 네모=2, 위=6, 아래=3
    assert k["wu"] == cb.CHEONGBAEK_KEYS["wu"] and k["wd"] == cb.CHEONGBAEK_KEYS["wd"]  # 위/아래는 청기백기의 백기 올려/내려와 같은 칸
    assert len(set(k.values())) == 4 and set(k.values()).isdisjoint({cb.CHEONGBAEK_KEYS["bu"], cb.CHEONGBAEK_KEYS["bd"]})
    assert {config.RULE_OF_KEY[x] for x in ("t", "s")} == {"shape"} and {config.RULE_OF_KEY[x] for x in ("wu", "wd")} == {"direction"}


@pytest.mark.parametrize("mode", ["fixed4", "random2_5"])
def test_generation_constraints(mode):
    for seed in range(30):
        t = tr.generate(40, mode, seed)
        assert len(t) == 40
        cues = [x for x in t if x.cue_type]
        rules = [c.rule for c in cues]
        assert sum(1 for a, b in zip(rules, rules[1:]) if a != b) >= config.MIN_SWITCHES
        assert cues[0].cue_type == "initial" and {c.cue_type for c in cues[1:]} <= {"switch", "repeat"}
        gaps = [b.index - a.index for a, b in zip(cues, cues[1:])]
        assert set(gaps) == {4} if mode == "fixed4" else all(2 <= g <= 5 for g in gaps)
        assert all(x.rule == next(c.rule for c in reversed(cues) if c.index <= x.index) for x in t)  # 새 단서가 없으면 규칙이 이어진다
        counts = Counter(x.stimulus_word for x in t)
        assert len(counts) == 4 and max(counts.values()) - min(counts.values()) <= 6
    assert tr.generate(40, "random2_5", 5) == tr.generate(40, "random2_5", 5)


def test_repeat_cues_exist_and_cue_voice_rules():
    all_types = Counter(x.cue_type for s in range(20) for x in tr.generate(40, "fixed4", s) if x.cue_type)
    assert all_types["repeat"] > 0 and all_types["switch"] > 0
    assert config.NO_BEEP and config.CUE_VOICE_DIFFERS_FROM_STIMULUS_VOICE


def test_practice_phases_are_flagged_and_follow_the_order():
    p = tr.practice_trials(1)
    assert [x.phase for x in p] == ["shape_only"] * 4 + ["direction_only"] * 4 + ["mixed"] * 4 and all(x.practice for x in p)
    assert {x.rule for x in p[:4]} == {"shape"} and {x.rule for x in p[4:8]} == {"direction"} and {x.rule for x in p[8:]} == {"shape", "direction"}


def test_classification_codes():
    c = lambda trial, presses: sc.classify_trial(trial, presses, 1000.0)  # noqa: E731
    sw = mk("direction", "switch", 0, "square", "up")  # 방향 규칙, 정답 up
    assert c(sw, [("wu", 1500)])["result"] == "COR" and c(sw, [("wu", 1500)])["rt_ms"] == 500
    assert c(sw, [("wd", 1500)])["result"] == "WRL"  # 같은 규칙의 반대 키
    swf = c(sw, [("s", 1500)])  # 이전 규칙(모양)의 키
    assert swf["result"] == "SWF" and swf["other_rule_key_correct"] is True
    assert c(sw, [("t", 1500)])["result"] == "SWF" and c(sw, [("t", 1500)])["other_rule_key_correct"] is False
    cont = mk("direction", "switch", 2, "square", "up")  # 새 단서 없음
    assert c(cont, [("s", 1500)])["result"] == "RMF"
    rep = mk("direction", "repeat", 0, "square", "up")
    assert c(rep, [("s", 1500)])["result"] == "RMF"  # 같은 규칙 단서 뒤에는 바뀐 단서가 아니므로 규칙 유지 실패
    assert c(sw, [])["result"] == "OMI"
    assert c(sw, [("wu", 900)])["result"] == "EARLY" and c(sw, [("wu", 900)])["early_kind"] == "prep"
    assert c(sw, [("wu", 1100)])["early_kind"] == "post_onset"  # 자극 후 150 ms 미만
    assert c(sw, [("wu", 3500)])["result"] == "LATE"
    assert c(sw, [("wu", 1150)])["result"] == "COR" and c(sw, [("wu", 3000)])["result"] == "COR"  # 경계 150, 2000은 반응 창 안
    assert c(sw, [("wu", 1500), ("wd", 1700)])["extra_inputs"] == 1 and c(sw, [("wu", 1500), ("wd", 1700)])["result"] == "COR"


def test_error_run_flag_after_switch_failure():
    trials = [mk("shape", "initial", 0, index=0), mk("direction", "switch", 0, "square", "up", 1), mk("direction", "switch", 1, "square", "up", 2), mk("direction", "switch", 2, "square", "down", 3), mk("direction", "switch", 3, "square", "down", 4)]
    inputs = [[("s", 1500)], [("s", 4500)], [("s", 7500)], [("wd", 10500)], [("wu", 13500)]]
    onsets = [1000, 4000, 7000, 10000, 13000]
    out = sc.score_session(trials, inputs, onsets)
    assert [r["result"] for r in out] == ["COR", "SWF", "RMF", "COR", "WRL"]
    assert [r["post_switch_error_run"] for r in out] == [False, False, True, False, False]


def synth(results):
    """results = [(rule, cue_type, position, result, rt_ms)] 로 summarize 입력을 직접 만든다."""
    out = []
    for i, (rule, cue, pos, res, rt) in enumerate(results):
        out.append({"index": i, "rule": rule, "cue_type": cue, "position": pos, "result": res, "rt_ms": rt, "practice": False, "extra_inputs": 0, "post_switch_error_run": False})
    return out


def test_switch_cost_excludes_first_trial_trials_after_errors_and_early_responses():
    rows = [
        ("shape", "initial", 0, "COR", 500),   # 세션 첫 시행: 제외
        ("shape", "switch", 0, "COR", 900),    # 전환 단서 첫 시행 → 포함 (직전 정반응)
        ("shape", None, 1, "COR", 600),
        ("shape", "repeat", 0, "COR", 600),    # 반복 단서 첫 시행 → 포함
        ("shape", None, 1, "WRL", 600),
        ("shape", "switch", 0, "COR", 1500),   # 직전이 오류: 제외
        ("shape", None, 1, "COR", 600),
        ("shape", "repeat", 0, "COR", 700),    # 포함
        ("shape", "switch", 0, "EARLY", 100),  # 이른 반응: 제외
    ]
    s = sc.summarize(synth(rows))
    assert s["switch_cost_n"] == {"switch": 1, "repeat": 2}
    assert s["switch_cost_rt_ms"] == 900 - 650  # 전환 중앙값 900, 반복 중앙값 (600, 700) → 650
    assert s["switch_cost_accuracy"] == 0.0


def test_summary_rates_and_practice_exclusion():
    rows = synth([("shape", "initial", 0, "COR", 500), ("shape", "switch", 0, "SWF", 700), ("direction", None, 1, "RMF", 600), ("direction", None, 2, "OMI", None)])
    rows.append({**rows[0], "practice": True, "result": "WRL"})
    s = sc.summarize(rows)
    assert s["n_trials"] == 4 and s["accuracy"] == 25.0 and s["switch_failure_rate"] == 100.0
    assert s["omission_rate"] == 25.0 and s["error_counts"]["RMF"] == 1
    assert s["rule_maintenance_failure_rate"] == pytest.approx(100 / 3)  # 분모: 새 전환 단서 직후가 아닌 시행 3개
    assert sc.summarize([])["accuracy"] is None


def test_levels_follow_the_requested_table():
    from core import difficulty as d

    assert d.level_params("shape_direction_switch", 1) == {"prep_s": 1.5, "cue_interval": "fixed4", "iti_s": 3.0}
    assert d.level_params("shape_direction_switch", 5)["iti_s"] == 2.5


def test_cue_voice_differs_from_stimulus_voice():
    assert config.CUE_VOICE != config.STIMULUS_VOICE


def test_default_session_length_is_about_five_minutes_with_l1_timing():
    from core import difficulty as d

    p = d.level_params("shape_direction_switch", 1)
    sec = tr.estimate_session_seconds(config.TRIALS_PER_SESSION, p["cue_interval"], p["prep_s"], p["iti_s"])
    assert 270 <= sec <= 330, sec  # 5분 ± 30초
    assert config.TRIALS_PER_SESSION % config.BETWEEN_CUES_FIXED == 0


@pytest.mark.parametrize("n", [1, 2, 3, 4, 5, 8, 9])
def test_small_trial_counts_from_test_mode_settings_still_generate(n):
    for mode in ("fixed4", "random2_5"):
        t = tr.generate(n, mode, seed=n)
        assert len(t) == n and t[0].cue_type == "initial"


def test_rt_is_measured_from_the_word_the_current_rule_needs_and_both_word_onsets_are_stored():
    words = {"shape_ms": 100.0, "direction_ms": 600.0, "source": "estimate"}
    shape_rule = mk("shape", "switch", 0, "triangle", "up")  # 세모 위, 모양 규칙 → t
    direction_rule = mk("direction", "switch", 0, "triangle", "up")  # 같은 자극, 방향 규칙 → wu
    a = sc.classify_trial(shape_rule, [("t", 1900)], 1000.0, None, words)
    b = sc.classify_trial(direction_rule, [("wu", 1900)], 1000.0, None, words)
    assert a["result"] == b["result"] == "COR"
    assert a["rt_ms"] == 900 - 100 and b["rt_ms"] == 900 - 600 and a["rt_stim_ms"] == b["rt_stim_ms"] == 900  # 낱말 시작 기준 / 자극 시작 기준
    assert a["shape_word_onset_ms"] == 1100 and a["direction_word_onset_ms"] == 1600 and a["word_onset_source"] == "estimate"
    assert sc.classify_trial(shape_rule, [("t", 1900)], 1000.0)["rt_ms"] == 900  # 낱말 시작을 모르면 자극 시작 기준


def test_word_onset_estimate_places_the_direction_word_after_the_shape_word():
    import numpy as np

    from activities.shape_direction_switch.session import word_onsets_estimate

    samples = np.concatenate([np.zeros(2400), 0.3 * np.ones(12000), np.zeros(2400)]).astype(np.float32)  # 0.1초 무음 + 0.5초 말 + 0.1초 무음
    o = word_onsets_estimate(samples, "triangle", "up")  # 세모(2음절) + 위(1음절)
    assert o["shape_ms"] == pytest.approx(100, abs=15) and o["direction_ms"] == pytest.approx(100 + 500 * 2 / 3, abs=25) and o["source"] == "estimate"
