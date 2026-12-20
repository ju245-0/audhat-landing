"""노래 속 단어 찾기: 정답(목표 단어) 5개 시나리오를 엔진 입력 -> 자동 분류(hit/late/miss + 추가 입력) -> 점수까지 확인하고,
파이썬과 JS 엔진 결과가 같은지 본다. 비목표 기회와 "정상 거부"는 없다."""
import copy
from types import SimpleNamespace

import pytest

from activities.song_word.report import INVALID, NO_RESPONSE, VALID, parse_report
from core.scoring.engine import load_config, song_word_params
from core.scoring.js_engine import compare_classifier, js_engine
from core.scoring.raw import song_raw
from core.scoring.session import build_record, evaluate

import pytest as _pytest_v1w  # noqa: E402

pytestmark = _pytest_v1w.mark.usefixtures("v1_like_weights")  # v2: 실제 가중치는 전부 0이라, 요소 계산을 검증하는 이 파일은 테스트 전용 0이 아닌 fixture를 쓴다

CFG = load_config()
PARAMS = song_word_params(CFG)
TARGETS = [2000, 6000, 10000, 14000, 18000]
PACK = SimpleNamespace(duration_ms=22000, target_onsets_ms=TARGETS, actual_count=5, target_word="놀이",
                       errors=[], identity=lambda: {"id": "t", "version": "1", "verified": True, "placeholder": False}, placeholder=False)
ON_TIME = [t + 400 for t in TARGETS]  # hit 범위(800ms) 안


def _raw(presses, report="skip", pack=PACK, params=PARAMS, other=()):
    """presses: Space 입력 시각(ms) 목록. report: None/"skip"=건너뜀, 숫자 문자열 등."""
    parsed = parse_report(None if report in ("skip", None) else report, skipped=report == "skip")
    entries = [{"t_ms": t, "key": "SPACE"} for t in presses] + [{"t_ms": t, "key": k} for t, k in other]
    return song_raw(pack, params, entries, parsed.to_dict())


def _eval(raw, cfg=None, corrections=None):
    cfg = cfg or CFG  # CFG는 v1_like_weights fixture가 테스트마다 바꾼다(기본 인자로 묶어 두면 import 때 값이 굳는다)
    record = build_record("song_word", raw, session_id="S", user_id="u", day_session_id="D", cfg=cfg)
    return evaluate(cfg, record, corrections)


def _counts(ev):
    return {k: ev["counts"][k] for k in ("HIT", "LAT", "OMI", "COM", "CNT", "UNA", "INP")}


def _classify(targets, presses, window=800, tol=400):
    from core.scoring import classifiers as cl

    return cl.song_word(CFG, {"windowMs": window, "lateTolMs": tol, "targets": targets, "presses": presses, "durationMs": 30000,
                              "reported": None, "actualCount": len(targets)})


def test_config_values_are_read_from_config_and_marked_temporary():
    assert PARAMS == {"windowMs": 800, "lateTolMs": 700, "marginMs": 200, "graceMs": 1500, "response_window_temporary": True, "late_tolerance_temporary": True}
    assert CFG["activities"]["song_word"]["late_hit"]["weight"] == 0.5  # late를 정답으로 인정하는 비율(config에서 바꾼다)


def test_all_targets_on_time_gives_five_hits_and_no_non_target_rows():
    ev = _eval(_raw(ON_TIME, "5"))
    assert _counts(ev) == {"HIT": 5, "LAT": 0, "OMI": 0, "COM": 0, "CNT": 0, "UNA": 0, "INP": 0}
    assert [r["auto"] for r in ev["rows"]] == ["HIT"] * 5  # 비목표 기회·정상 거부 행이 없다
    assert ev["score"]["S"] == pytest.approx(100.0)  # 반응이 느려도 정답률에는 영향이 없다
    assert ev["rt"]["median"] == 400 and ev["song"]["temporary"] is True
    assert ev["song_metrics"]["rt_hit_median"] == 400 and ev["song_metrics"]["rt_late_median"] is None


def test_the_stated_example_three_hits_one_late_two_extra_inputs_is_fifty_percent():
    presses = [ON_TIME[0], ON_TIME[1], ON_TIME[2], TARGETS[3] + 1000, 3000, 21000]  # 5번째 정답은 miss, 3000은 이미 처리된 정답에 또 누름
    ev = _eval(_raw(presses, "5"))
    assert (ev["counts"]["HIT"], ev["counts"]["LAT"], ev["counts"]["OMI"], ev["counts"]["COM"]) == (3, 1, 1, 2)
    assert ev["score"]["S"] == pytest.approx((3 + 0.5 * 1) / (5 + 2) * 100)  # = 50
    metrics = ev["song_metrics"]
    assert (metrics["hit"], metrics["late"], metrics["miss"], metrics["extra"], metrics["accuracy"]) == (3, 1, 1, 2, pytest.approx(50.0))


def test_late_response_is_counted_with_the_late_weight_and_a_miss_is_a_miss():
    presses = list(ON_TIME)
    presses[2] = TARGETS[2] + 1000  # 800 < 1000 <= 800 + 400
    ev = _eval(_raw(presses, "5"))
    assert _counts(ev) == {"HIT": 4, "LAT": 1, "OMI": 0, "COM": 0, "CNT": 0, "UNA": 0, "INP": 0}
    assert ev["score"]["S"] == pytest.approx(90.0)  # (4 + 0.5) / 5
    assert ev["rt"]["n"] == 5 and ev["song_metrics"]["rt_late_median"] == 1000  # late의 반응시간도 따로 보인다
    miss = _eval(_raw([p for i, p in enumerate(ON_TIME) if i != 1], "5"))
    assert _counts(miss)["OMI"] == 1 and miss["score"]["S"] == pytest.approx(80.0)


def test_late_weight_comes_from_config():
    cfg = copy.deepcopy(CFG)
    cfg["activities"]["song_word"]["late_hit"]["weight"] = 0.8
    presses = list(ON_TIME)
    presses[0] = TARGETS[0] + 1000
    assert _eval(_raw(presses, "5"), cfg)["score"]["S"] == pytest.approx((4 + 0.8) / 5 * 100)


@pytest.mark.parametrize("presses,reason", [
    (ON_TIME + [21000], "범위"),                       # 어떤 정답의 범위에도 속하지 않는 입력
    ([ON_TIME[0], ON_TIME[0] + 300, *ON_TIME[1:]], "이미 처리"),  # 한 정답에 hit 범위에서 2번 -> hit 1 + 추가 입력 1
    ([1500, *ON_TIME], "범위"),                         # 정답 시각보다 일찍 누름
])
def test_extra_inputs_each_count_as_one_extra_and_lower_the_score(presses, reason):
    ev = _eval(_raw(presses, "5"))
    assert ev["counts"]["COM"] == 1 and ev["counts"]["HIT"] == 5 and reason in next(r["note"] for r in ev["rows"] if r["auto"] == "추가 입력")
    assert ev["score"]["S"] == pytest.approx(5 / 6 * 100, abs=0.06)


def test_one_hit_plus_two_late_presses_on_one_target_is_one_hit_and_two_extra():
    result = _classify([2000], [2300, 2900, 3100])  # hit 범위 1번, late 범위 2번
    assert result["counts"]["HIT"] == 1 and result["counts"]["COM"] == 2 and result["counts"]["LAT"] == 0
    twice = _classify([2000], [2300, 2500])  # hit 범위에서 2번
    assert twice["counts"]["HIT"] == 1 and twice["counts"]["COM"] == 1


def test_range_boundaries_are_inclusive_and_an_input_before_the_target_is_extra():
    for press, expected in ((2000, "HIT"), (2800, "HIT"), (2801, "LAT"), (3200, "LAT"), (3201, "추가 입력"), (1999, "추가 입력")):
        result = _classify([2000], [press])
        assert result["rows"][0 if expected != "추가 입력" else 1]["판정"] == expected or expected == "추가 입력" and result["counts"]["COM"] == 1, press
    assert _classify([2000], [1999])["counts"] == {"HIT": 0, "LAT": 0, "OMI": 1, "COM": 1, "INP": 0}


def test_overlapping_ranges_assign_each_input_to_the_earliest_unjudged_target():
    near = [1000, 1500]  # 간격 500 < hit + late = 1200
    both = _classify(near, [1200, 1700])
    assert [r["판정"] for r in both["rows"][:2]] == ["HIT", "HIT"] and both["counts"]["COM"] == 0
    assert any("범위 중첩" in n for n in both["notes"])
    one = _classify(near, [1200])  # 하나만 누르면 가장 이른 정답이 받고 나머지는 miss
    assert [r["판정"] for r in one["rows"][:2]] == ["HIT", "OMI"]
    shared = _classify(near, [2000])  # 두 정답 모두의 범위 안(첫 정답은 late, 둘째는 hit): 가장 이른 정답에 배정
    assert [r["판정"] for r in shared["rows"][:2]] == ["LAT", "OMI"]


def test_other_keys_and_duplicates_are_quality_flags_only():
    ev = _eval(_raw(ON_TIME, "5", other=[(3000, "F"), (9000, "ENTER")]))
    assert ev["counts"]["UNA"] == 2 and ev["quality"]["flags"]["UNA"] == 2
    assert ev["score"]["S"] == _eval(_raw(ON_TIME, "5"))["score"]["S"]
    dup = _eval(_raw(ON_TIME + [ON_TIME[0] + 0.5], "5"))
    assert dup["counts"]["INP"] == 1 and dup["quality"]["flags"]["INP"] == 1 and dup["counts"]["HIT"] == 5 and dup["counts"]["COM"] == 0


def test_report_is_not_part_of_the_score_but_still_feeds_the_memory_element():
    exact = _eval(_raw(ON_TIME, "5"))
    assert exact["report_extra"]["size"] == 0 and exact["counts"]["CNT"] == 0
    three = _eval(_raw(ON_TIME, "3"))
    report = three["report_extra"]
    assert report["R"] == 3 and report["N"] == 5 and report["signed"] == -2 and report["size"] == pytest.approx(0.4)
    assert report["press_minus_report"] == 2 and report["abs_press_minus_report"] == 2  # B - R: 기록만
    cnt = [e for e in three["errors"] if e["code"] == "CNT"]
    assert len(cnt) == 1 and cnt[0]["c"] == pytest.approx(0.4) and report["status"] == "실제보다 적게 보고"
    assert three["score"]["S"] == exact["score"]["S"] == pytest.approx(100.0)  # 정답률에는 넣지 않는다
    assert three["song_metrics"]["report_accuracy"] == pytest.approx(0.6) and exact["song_metrics"]["report_accuracy"] == 1.0
    assert three["elements"]["L"]["working_memory"] > 0 and exact["elements"]["L"]["working_memory"] == 0  # MEM에는 계속 반영한다


def test_missing_or_invalid_report_has_no_report_accuracy_and_no_memory_burden():
    for report, status in (("skip", NO_RESPONSE), (None, NO_RESPONSE), ("다섯", INVALID), ("-1", INVALID), ("2.5", INVALID)):
        ev = _eval(_raw(ON_TIME, report))
        assert ev["report_extra"]["R"] is None and "보고 없음" in ev["report_extra"]["status"], report
        assert ev["counts"]["CNT"] == 0 and ev["score"]["S"] == pytest.approx(100.0) and ev["song_metrics"]["report_accuracy"] is None
        assert parse_report(None if report == "skip" else report, skipped=report == "skip").status == status
    assert any("숫자로 해석할 수 없어" in n for n in _eval(_raw(ON_TIME, "다섯"))["quality"]["notes"])


def test_report_parsing():
    assert parse_report("5").status == VALID and parse_report(" 12 ").value == 12 and parse_report("0").value == 0
    assert parse_report("").status == NO_RESPONSE and parse_report(None).status == NO_RESPONSE and parse_report("3", skipped=True).status == NO_RESPONSE
    assert parse_report("3", skipped=True).engine_value is None and parse_report("7").engine_value == 7
    assert parse_report("x").status == INVALID and parse_report("１２").status == INVALID


def test_extra_inputs_also_raise_the_elements_maximum_burden():
    base = _eval(_raw(ON_TIME, "5"))["elements"]["X"]
    more = _eval(_raw(ON_TIME + [21000, 21500], "5"))["elements"]["X"]
    assert all(more[k] > base[k] for k in ("selective", "sustained", "processing_speed"))  # 분모(정답 + 추가 입력)가 늘면 X도 늘어난다


def test_null_range_means_no_score_insufficient_data():
    for key in ("window", "tolerance"):
        cfg = copy.deepcopy(CFG)
        if key == "window":
            cfg["activities"]["song_word"]["response_window_ms"] = None
        else:
            cfg["activities"]["song_word"]["late_hit"]["tolerance_ms"] = None
        ev = _eval(_raw(ON_TIME, "5"), cfg)
        assert ev["score"] is None and ev["insufficient"].startswith("자료 부족")
        assert song_word_params(cfg)["graceMs"] is None
        assert ev["counts"]["HIT"] == 5  # 원자료 건수는 그대로 보인다


def test_invalid_pack_is_not_scored_and_shows_the_reason():
    bad = SimpleNamespace(**{**PACK.__dict__, "errors": ["target_onsets_ms는 오름차순(중복 없음)으로 정렬돼 있어야 함"]})
    ev = _eval(_raw(ON_TIME, "5", pack=bad))
    assert ev["score"] is None and "음원 팩 검증 실패" in ev["insufficient"] and "오름차순" in ev["insufficient"]


def test_counselor_correction_replaces_one_item_keeps_the_original_and_extra_inputs_can_be_excluded():
    raw = _raw([p for i, p in enumerate(ON_TIME) if i != 1], "5")
    corrected = _eval(raw, corrections=[{"kind": "set_outcome", "item": "T6000", "codes": []}])
    assert corrected["counts"]["OMI"] == 0 and corrected["auto_counts"]["OMI"] == 1 and corrected["score"]["S"] == pytest.approx(100.0)
    late = _eval(raw, corrections=[{"kind": "set_outcome", "item": "T6000", "codes": ["LAT"]}])
    assert late["score"]["S"] == pytest.approx(90.0)  # late는 late 가중치만큼만 인정
    with_extra = _raw(ON_TIME + [21000], "5")
    assert _eval(with_extra)["score"]["S"] == pytest.approx(5 / 6 * 100, abs=0.06)
    excluded = _eval(with_extra, corrections=[{"kind": "set_outcome", "item": "E21000", "codes": []}])
    assert excluded["counts"]["COM"] == 0 and excluded["score"]["S"] == pytest.approx(100.0)


OVERLAP_PACK = SimpleNamespace(**{**PACK.__dict__, "target_onsets_ms": [2000, 2500, 9000, 14000, 18000]})
SCENARIOS = {
    "all_hit": (ON_TIME, "5", PACK), "late": ([*ON_TIME[:2], TARGETS[2] + 1000, *ON_TIME[3:]], "5", PACK), "omission": (ON_TIME[:1] + ON_TIME[2:], "5", PACK),
    "outside": (ON_TIME + [21000], "5", PACK), "double": ([ON_TIME[0], ON_TIME[0] + 300, *ON_TIME[1:]], "5", PACK), "early": ([1500, *ON_TIME], "5", PACK),
    "report3": (ON_TIME, "3", PACK), "no_report": (ON_TIME, "skip", PACK),
    "mixed": ([ON_TIME[0], TARGETS[1] + 1100, 4100, 15000, 19500, 21500], "7", PACK),
    "overlap": ([2200, 2900, 9100, 14400], "4", OVERLAP_PACK),
}


@pytest.mark.parametrize("name", list(SCENARIOS))
def test_python_classifier_and_score_match_the_js_engine(name):
    presses, report, pack = SCENARIOS[name]
    raw = _raw(presses, report, pack=pack)
    assert compare_classifier(CFG, "song_word", raw) == []
    ev = _eval(raw)
    js = js_engine().with_cfg("scoreActivity", "song_word", ev["d"])
    assert ev["score"]["S"] == pytest.approx(js["S"], abs=0.051) and ev["score"]["B"] == pytest.approx(js["B"], abs=0.0006)
    for key in ("selective", "sustained", "processing_speed", "working_memory"):
        assert ev["elements"]["L"][key] == pytest.approx(js["L"][key], abs=1e-6) and ev["elements"]["X"][key] == pytest.approx(js["X"][key], abs=1e-6)
