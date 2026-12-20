from types import SimpleNamespace

import pytest

from activities.cheonggi_baekgi.items import parse_dsl
from activities.cheonggi_baekgi.scoring import ScoringConfig, aggregate_session, score_trial, trial_end

SP = "␣"


def _events(resp, start=2000, step=100):
    mapping = {"F": "F", "J": "J", SP: "SPACE"}
    return [(mapping[ch], start + step * i, "press") for i, ch in enumerate(resp)]


# (id, dsl, resp, trial, keys_only, aligned, instr, neg, seq, delim, responded, labels)
D1 = [
    (1, "F1,J2", "F␣JJ", True, True, True, [True, True], [], 1.0, True, True, []),
    (2, "F1,J2", "FJJ", False, True, False, None, None, 1.0, False, True, ["T:Delimiter error"]),
    (3, "F1,J2", "F␣J", False, False, True, [True, False], [], 0.667, True, True, ["2:Omission"]),
    (4, "F1,J2", "F␣FF", False, False, True, [True, False], [], 0.333, True, True, ["2:Wrong key"]),
    (5, "F1,J2", "F␣JJJ", False, False, True, [True, False], [], 0.75, True, True, ["2:Insertion"]),
    (6, "F1,J2", "␣JJ", False, False, True, [False, True], [], 0.667, False, True, ["1:Omission", "T:Delimiter error"]),
    (7, "F1,J2", "JJ␣F", False, False, True, [False, False], [], 0.333, False, True,
     ["1:Wrong key", "1:Insertion", "2:Wrong key", "2:Omission", "T:Order error", "T:Delimiter error"]),
    (8, "~F1,J2", "␣JJ", True, True, True, [True, True], [True], 1.0, True, True, []),
    (9, "~F1,J2", "JJ", False, True, False, None, None, 1.0, False, True, ["T:Delimiter error"]),
    (10, "~F1,J2", "F␣JJ", False, False, True, [False, True], [False], 0.667, False, True,
     ["1:Negation violation", "T:Delimiter error"]),
    (11, "~F1,J2", "J␣JJ", False, False, True, [False, True], [True], 0.667, False, True,
     ["1:Insertion", "T:Delimiter error"]),
    (12, "~F1,J2", "", False, False, False, None, None, 0.0, False, False, ["T:No response"]),
    (13, "~F1,J2", SP, False, False, True, [True, False], [True], 0.0, True, False, ["2:Omission"]),
    (14, "J2,~F1", "JJ␣", True, True, True, [True, True], [True], 1.0, True, True, []),
    (15, "J2,~F1", "JJ", False, True, False, None, None, 1.0, False, True, ["T:Delimiter error"]),
    (16, "J2,~F1", "JJ␣F", False, False, True, [True, False], [False], 0.667, True, True, ["2:Negation violation"]),
    (17, "~F1,~J2,F2", "␣␣FF", True, True, True, [True, True, True], [True, True], 1.0, True, True, []),
    (18, "~F1,~J2,F2", "␣J␣FF", False, False, True, [True, False, True], [True, False], 0.667, False, True,
     ["2:Negation violation", "T:Delimiter error"]),
    (19, "~F1,~J2,F2", "F␣␣FF", False, False, True, [False, True, True], [False, True], 0.667, False, True,
     ["1:Negation violation", "T:Delimiter error"]),
    (20, "F2,J1,F2", "FF␣J␣FF", True, True, True, [True, True, True], [], 1.0, True, True, []),
    (21, "F2,J1,F2", "FF␣J␣F", False, False, True, [True, True, False], [], 0.8, True, True, ["3:Omission"]),
    (22, "F2,J1,F2", "FFJ␣FF", False, True, False, None, None, 1.0, False, True, ["T:Delimiter error"]),
    (23, "F1,~J1,F1", "F␣␣F", True, True, True, [True, True, True], [True], 1.0, True, True, []),
    (24, "F1,~J1,F1", "F␣J␣F", False, False, True, [True, False, True], [False], 0.667, False, True,
     ["2:Negation violation", "T:Delimiter error"]),
    (25, "~F1,~J2,F2", "F␣␣F", False, True, True, [False, True, False], [False, True], 1.0, False, True,
     ["1:Negation violation", "3:Omission", "T:Delimiter error"]),
    (26, "F1,F2", "FF␣F", False, True, True, [False, False], [], 1.0, False, True,
     ["1:Insertion", "2:Omission", "T:Delimiter error"]),
    (27, "~F1,J2", "FJJ", False, False, False, None, None, 0.667, False, True, ["T:Delimiter error"]),
]


@pytest.mark.parametrize("case", D1, ids=[f"D1-{c[0]}" for c in D1])
def test_d1_scoring(case):
    _id, dsl, resp, trial, keys_only, aligned, instr, neg, seq, delim, responded, labels = case
    result = score_trial(parse_dsl(dsl), _events(resp), 1000, 5000, ScoringConfig.from_config())

    assert result.trial_accuracy is trial
    assert result.trial_accuracy_keys is keys_only
    assert result.aligned is aligned
    assert result.alignment_failed is (not aligned)
    assert result.instruction_correct == instr
    assert result.negation_correct == neg
    assert result.sequence_accuracy == pytest.approx(seq, abs=0.001)
    assert result.delimiter_accuracy is delim
    assert result.trial_responded is responded
    assert sorted(result.labels) == sorted(labels)
    assert result.response_events == resp
    assert result.response_keys == resp.replace(SP, "")
    if not aligned:
        assert result.rt_clause_onset_ms is None and result.rt_clause_offset_ms is None
        assert result.key_phase is None and result.space_latency_ms is None and result.violation_timing is None


def test_release_events_are_ignored_for_responses():
    events = [("F", 2000, "press"), ("F", 2050, "release"), (SP, 2100, "press"), ("J", 2200, "press"),
              ("J", 2250, "release"), ("J", 2300, "press")]
    result = score_trial(parse_dsl("F1,J2"), events, 1000, 5000, ScoringConfig.from_config())

    assert result.response_events == "F␣JJ" and result.trial_accuracy


CLAUSES = ({"onset_ms": 0, "offset_ms": 1500, "predicate_onset_ms": 900},
           {"onset_ms": 1700, "offset_ms": 3800, "predicate_onset_ms": 2900})


def _timed(dsl, events):
    item = parse_dsl(dsl)
    clauses = [dict(c, key=ins.key, count=ins.count, neg=ins.neg) for c, ins in zip(CLAUSES, item.instructions)]
    mapping = {"F": "F", "J": "J", SP: "SPACE"}
    return score_trial(item.with_clauses(clauses), [(mapping[k], t, "press") for k, t in events], 1000, 5000,
                       ScoringConfig.from_config())


def test_d2_a1():
    r = _timed("F1,J2", [("F", 1800), (SP, 2500), ("J", 3000), ("J", 3300)])

    assert (r.first_rt_onset_ms, r.first_rt_offset_ms, r.completion_time_ms) == (800, -3200, 2300)
    assert r.iki == [{"dt_ms": 1200, "same_segment": False}, {"dt_ms": 300, "same_segment": True}]
    assert r.rt_clause_onset_ms == [800, 300] and r.rt_clause_offset_ms == [-700, -1800]
    assert r.space_latency_ms == [0] and r.early_response is True
    assert r.key_phase == [{"k": 1, "key": "F", "phase": "during_clause"},
                           {"k": 2, "key": "J", "phase": "during_clause"},
                           {"k": 2, "key": "J", "phase": "during_clause"}]
    assert r.violation_timing == []


def test_d2_a2():
    r = _timed("F1,J2", [("F", 2600), (SP, 2650), ("J", 2800), ("J", 3000)])

    assert (r.first_rt_onset_ms, r.first_rt_offset_ms, r.completion_time_ms) == (1600, -2400, 2000)
    assert r.iki == [{"dt_ms": 200, "same_segment": False}, {"dt_ms": 200, "same_segment": True}]
    assert r.rt_clause_onset_ms == [1600, 100] and r.rt_clause_offset_ms == [100, -2000]
    assert r.space_latency_ms == [150] and r.early_response is True
    assert [p["phase"] for p in r.key_phase] == ["after_clause", "during_clause", "during_clause"]


@pytest.mark.parametrize(
    "f_time, space_time, rel, phase",
    [(1500, 2000, -400, "before_predicate"), (1900, 2000, 0, "marker_window"), (2300, 2400, 400, "after_marker")],
    ids=["B1", "B2", "B3"],
)
def test_d2_negation_violation_timing(f_time, space_time, rel, phase):
    r = _timed("~F1,J2", [("F", f_time), (SP, space_time), ("J", 3000), ("J", 3300)])

    assert r.violation_timing == [{"k": 1, "rel_ms": rel, "phase": phase}]


def test_d2_b1_space_latency_and_null_rt_for_negated_clause():
    r = _timed("~F1,J2", [("F", 1500), (SP, 2000), ("J", 3000), ("J", 3300)])

    assert r.space_latency_ms == [-500] and r.rt_clause_onset_ms == [None, 300]


def test_d2_u1_misaligned_keeps_only_global_timing():
    r = _timed("~F1,J2", [("F", 1500), ("J", 3000), ("J", 3300)])

    assert r.violation_timing is None and r.space_latency_ms is None
    assert r.rt_clause_onset_ms is None and r.key_phase is None
    assert r.first_rt_onset_ms == 500
    assert r.iki == [{"dt_ms": 1500, "same_segment": True}, {"dt_ms": 300, "same_segment": True}]


def test_no_fj_presses_gives_null_timing():
    r = _timed("F1,J2", [(SP, 2000)])

    assert r.first_rt_onset_ms is None and r.completion_time_ms is None and r.early_response is False


D3_TRIALS = [
    ("F1,J2", "F␣JJ", [800, 300]),
    ("F1,J2", "FJJ", None),
    ("F1,J2", "F␣J", [900, 400]),
    ("~F1,J2", "␣JJ", [None, 500]),
    ("~F1,J2", "F␣JJ", [None, 600]),
    ("~F1,J2", "", None),
    ("~F1,J2", SP, [None, None]),
    ("F2,J1,F2", "FF␣J␣F", [700, 500, 800]),
]


def _scored(cfg_kwargs=None):
    cfg = ScoringConfig.from_config(**(cfg_kwargs or {}))
    scored = []
    for dsl, resp, rt in D3_TRIALS:
        item = parse_dsl(dsl)
        result = score_trial(item, _events(resp), 1000, 5000, cfg)
        fields = dict(vars(result))
        fields["rt_clause_onset_ms"] = rt
        scored.append(SimpleNamespace(is_practice=False, invalid=False, num_actions=item.num_actions, **fields))
    return scored, cfg


def test_d3_aggregate():
    scored, cfg = _scored()
    a = aggregate_session(scored, cfg)

    assert a["n_trials"] == 8
    assert a["trial_accuracy"] == pytest.approx(0.25)
    assert a["trial_responded_rate"] == pytest.approx(0.75)
    assert a["n_alignable"] == 6 and a["alignment_failure_rate"] == pytest.approx(0.25)
    assert a["instruction_accuracy"] == pytest.approx(0.6923, abs=1e-3)
    assert a["negation_accuracy"] == pytest.approx(0.6667, abs=1e-3)
    assert a["negation_accuracy_responded"] == pytest.approx(0.5)
    assert a["rt_n"] == 7 and a["rt_mean"] == pytest.approx(614.2857, abs=0.01) and a["rt_median"] == 600
    assert a["rt_sd"] is None and a["rt_cv"] is None
    expected = {"1/2": (0.8, 5, 850), "1/3": (1.0, 1, 700), "2/2": (0.6, 5, 466.667), "2/3": (1.0, 1, 500), "3/3": (0.0, 1, None)}
    assert set(a["by_position"]) == set(expected)
    for key, (acc, n, rt_mean) in expected.items():
        entry = a["by_position"][key]
        assert entry["acc"] == pytest.approx(acc) and entry["n"] == n
        assert entry["rt_mean"] == (pytest.approx(rt_mean, abs=0.01) if rt_mean is not None else None)
    assert a["label_counts"] == {"Delimiter error": 2, "Negation violation": 1, "No response": 1, "Omission": 3}


def test_d3_variant_sd_and_cv_with_lower_min_n():
    scored, cfg = _scored({"rtv_min_n": 5})
    a = aggregate_session(scored, cfg)

    assert a["rt_sd"] == pytest.approx(203.54, abs=0.01) and a["rt_cv"] == pytest.approx(0.3313, abs=1e-3)


def test_d3_variant_all_rts_when_not_correct_only():
    scored, cfg = _scored({"rt_correct_only": False})
    a = aggregate_session(scored, cfg)

    assert a["rt_n"] == 9 and a["rt_mean"] == pytest.approx(611.1111, abs=0.01)
    assert a["by_position"]["2/2"]["rt_mean"] == pytest.approx(450) and a["by_position"]["3/3"]["rt_mean"] == pytest.approx(800)
    assert a["by_position"]["1/2"]["rt_mean"] == pytest.approx(850)


def test_aggregate_excludes_practice_and_invalid_trials():
    scored, cfg = _scored()
    scored[0].is_practice = True
    scored[1].invalid = True

    assert aggregate_session(scored, cfg)["n_trials"] == 6


@pytest.mark.parametrize(
    "last_press, t_end, reason",
    [(None, 10000, "idle"), (3000, 10000, "idle"), (5600, 10000, "idle"), (8500, 10500, "idle"), (12000, 13000, "max")],
)
def test_d4_trial_end_rules(last_press, t_end, reason):
    assert trial_end(5000, last_press, ScoringConfig.from_config(end_idle_ms=2000)) == (t_end, reason)  # SPEC D-4 기준값


def test_scoring_module_is_pure():
    import activities.cheonggi_baekgi.scoring as module

    source = open(module.__file__, encoding="utf-8").read()
    for forbidden in ("import time", "import socket", "import requests", "open(", "PyQt5"):
        assert forbidden not in source


# ------------------------------------------------------------------ 입력 규칙: 지시 사이는 Space, 부정 지시 자리는 아무 키도 누르지 않는 것이 정답
def _press_events(keys: str, start: float = 1000.0):
    names = {"F": "F", "J": "J", " ": "SPACE"}
    return [(names[ch], start + 100 * i, "press") for i, ch in enumerate(keys)]


def test_the_negation_slot_is_empty_and_instructions_are_separated_by_space():
    from activities.cheonggi_baekgi.items import parse_dsl
    from activities.cheonggi_baekgi.scoring import ScoringConfig, score_trial

    item = parse_dsl("F2,~J2,J3")  # F를 2번 누르고, J를 2번 누르지 말고, J를 3번 눌러.
    assert item.target_events.replace("\u2423", " ") == "FF  JJJ"  # F, F, Space, Space, J, J, J (Enter는 따로 다음 문제로 넘어가는 키)
    cfg = ScoringConfig.from_config()
    right = score_trial(item, _press_events("FF  JJJ"), 0.0, 500.0, cfg)
    assert right.trial_accuracy and right.instruction_correct == [True, True, True] and right.labels == []
    pressed = score_trial(item, _press_events("FF JJ JJJ"), 0.0, 500.0, cfg)  # 부정 지시 자리에서 J를 눌렀다
    assert not pressed.trial_accuracy and pressed.negation_correct == [False] and "2:Negation violation" in pressed.labels
    missing_space = score_trial(item, _press_events("FF JJJ"), 0.0, 500.0, cfg)  # Space가 모자라다
    assert not missing_space.trial_accuracy and "T:Delimiter error" in missing_space.labels
    silent = score_trial(item, [], 0.0, 500.0, cfg)
    assert "T:No response" in silent.labels  # 긍정 지시가 있는 문장에서 아무것도 안 누르면 무응답


def test_enter_is_not_counted_as_an_answer_key():
    from activities.cheonggi_baekgi.items import parse_dsl
    from activities.cheonggi_baekgi.scoring import ScoringConfig, score_trial

    item = parse_dsl("F2,~J2,J3")
    events = _press_events("FF  JJJ") + [("ENTER", 1800.0, "press")]
    result = score_trial(item, events, 0.0, 500.0, ScoringConfig.from_config())
    assert result.trial_accuracy and result.response_events == "FF\u2423\u2423JJJ"
