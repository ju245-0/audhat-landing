"""청기백기(새 활동): 지시 문장, 결정점, 판정, 지표, 생성 균형, 지시키 누르기와 식별자 분리."""
import json
from collections import Counter
from pathlib import Path

import pytest

from activities.cheongbaek_flags import config, decision_points as dp, items as it, scoring as sc

ROOT = Path(__file__).resolve().parents[1]


def item(spec):
    return it.build_item(spec)


def present(spec, onset=0.0, decision=None):
    i = item(spec)
    return sc.Presented(i, onset, decision, "test" if decision else None)


def test_instruction_texts_cover_the_four_types():
    assert item([("bu", False)]).text == "청기 올려"
    assert item([("bu", False), ("wd", False)]).text == "청기 올리고 백기 내려"
    assert item([("bu", True), ("wd", False)]).text == "청기 올리지 말고 백기 내려"
    assert item([("wd", True)]).text == "백기 내리지 마"
    assert [item([("bu", True), ("wd", False)]).kind, item([("wd", True)]).kind] == ["neg_action", "pure_neg"]
    assert item([("bu", True), ("wd", False)]).expected == ["wd"]
    assert item([("wd", True)]).expected == [] and item([("wd", True)]).forbidden == ["wd"]
    assert not any(ch.isdigit() for it_ in it.all_items() for ch in it_.text)  # "2번" 같은 횟수 없음


def test_decision_point_is_where_go_and_nogo_forms_diverge():
    single = item([("bu", False)])  # 청기 올려 vs 청기 올리지 마 → '려'/'리'에서 갈림(여섯 번째 글자 중 4번째 문자)
    assert single.text[single.parts[0].decision_char] == "려" and single.parts[0].decision_syllable == 3
    nonfinal = item([("bu", False), ("wd", False)])  # 올리고 vs 올리지 말고 → '고'/'지'에서 갈림
    assert nonfinal.text[nonfinal.parts[0].decision_char] == "고"
    assert nonfinal.parts[1].decision_syllable == nonfinal.n_syllables - 1
    assert item([("wd", True)]).text[item([("wd", True)]).parts[0].decision_char] == "리"


def test_decision_points_file_syllable_onsets_and_estimate():
    i = item([("bu", False)])
    got = dp.build_from_syllable_onsets(i, [0, 200, 400, 600], 1000)
    assert got["decision_ms"] == [600.0] and got["source"] == "aligned"
    with pytest.raises(ValueError):
        dp.build_from_syllable_onsets(i, [0, 1], 500)
    est = dp.estimate(i, 1000)
    assert est["source"] == "estimate" and est["decision_ms"] == [pytest.approx(750.0)]
    assert dp.decision_for(i, {}, None) is None


def run(spec, presses, decision=None, interval=3000):
    stream = [present(spec, 0.0, decision)]
    return sc.score_stream(stream, presses, interval)["trials"][0]


def test_correct_early_and_rt_from_decision_point():
    spec = [("bu", False)]
    ok = run(spec, [("bu", 1400)], [600])
    assert ok["result"] == "COR" and ok["early"] is False and ok["rt_ms"] == 800
    early = run(spec, [("bu", 400)], [600])
    assert early["result"] == "COR" and early["early"] is True and early["rt_ms"] == -200


def test_error_types():
    cmp_spec = [("bu", False), ("wd", False)]
    assert run(cmp_spec, [])["result"] == "OMI"
    assert run(cmp_spec, [("bu", 500)])["result"] == "OMI" and run(cmp_spec, [("bu", 500)])["partial"]
    assert run(cmp_spec, [("wd", 500), ("bu", 900)])["result"] == "ORD"
    assert run([("bu", False)], [("wu", 500)])["result"] == "FLG"  # 깃발만 바뀜
    assert run([("bu", False)], [("bd", 500)])["result"] == "DIR"  # 방향만 바뀜
    assert run([("bu", False)], [("wd", 500)])["result"] == "FLD"
    neg = [("bu", True), ("wd", False)]
    assert run(neg, [("wd", 900)])["result"] == "COR"
    hasty = run(neg, [("bu", 100)], [300, 1500])
    late = run(neg, [("bu", 900)], [300, 1500])
    assert hasty["result"] == late["result"] == "NEGV" and hasty["sub"] == "hasty" and late["sub"] == "comprehension"
    pure = [("wd", True)]
    assert run(pure, [])["result"] == "COR" and run(pure, [("wd", 1200)], [400])["result"] == "NEGV"
    assert run(pure, [("bu", 1200)])["result"] == "EXT"
    assert run([("bu", False)], [("bu", 500), ("wu", 900)])["extra_inputs"] == 1  # 정답 뒤 추가 입력은 따로 센다


def test_previous_instruction_key_after_next_started_is_late():
    stream = [present([("bu", False)], 0.0), present([("wd", False)], 3000.0)]
    out = sc.score_stream(stream, [("bu", 3200), ("wd", 4000)], 3000)
    assert [t["result"] for t in out["trials"]] == ["LAT", "COR"]
    same = [present([("bu", False)], 0.0), present([("bu", False)], 3000.0)]
    out2 = sc.score_stream(same, [("bu", 3200)], 3000)  # 다음 지시도 같은 키: 현재 지시의 정반응으로 본다
    assert [t["result"] for t in out2["trials"]] == ["OMI", "COR"]


def test_extra_input_outside_every_window_and_chatter():
    stream = [present([("bu", False)], 1000.0)]
    out = sc.score_stream(stream, [("wu", 200), ("bu", 1500), ("bu", 1510), ("bu", 5000)], 3000)
    assert [e["t_ms"] for e in out["stream_extra"]] == [200, 5000]  # 1510의 채터링은 판정 전에 빠졌다
    assert out["trials"][0]["result"] == "COR" and out["trials"][0]["extra_inputs"] == 0


def test_summary_excludes_practice_and_reports_rates():
    stream = [present([("bu", False)], 0.0, [400]), present([("wd", True)], 3000.0, [400]),
              present([("bu", False)], 6000.0, [400]), present([("bu", True), ("wd", False)], 9000.0, [400, 900])]
    stream[2].practice = True
    out = sc.score_stream(stream, [("bu", 1000), ("wd", 3200), ("wu", 6300), ("bu", 9100)], 3000)
    s = sc.summarize(out["trials"], len(out["stream_extra"]))
    assert s["n_trials"] == 3 and s["accuracy"] == pytest.approx(100 / 3)
    assert s["nogo_accuracy"] == 0.0 and s["negation_violation_rate"] == 100.0
    assert s["negation_violation_hasty"] + s["negation_violation_comprehension"] == 2
    assert s["rt_n"] == 1 and s["rt_median"] == 600
    assert sc.summarize([])["accuracy"] is None


def test_generation_is_balanced_with_the_requested_ratios():
    spec = it.generate(40, 0.25, 0.20, 3000, seed=1)
    kinds = Counter(i.kind for i in spec.items)
    assert kinds == {"single": 22, "compound": 8, "neg_action": 5, "pure_neg": 5}
    mentions = Counter(p.action for i in spec.items for p in i.parts)
    assert max(mentions.values()) - min(mentions.values()) <= 2  # 4개 키가 거의 같은 빈도
    assert all(a.text != b.text for a, b in zip(spec.items, spec.items[1:]))
    assert it.generate(40, 0.25, 0.20, 3000, seed=1).items == spec.items  # 씨앗이 같으면 같은 순서


def test_levels_follow_the_requested_table():
    from core import difficulty as d

    assert d.level_params("cheongbaek_flags", 1) == {"negation_ratio": 0.15, "compound_ratio": 0.0, "interval_s": 4.0}
    assert d.level_params("cheongbaek_flags", 2)["negation_ratio"] == 0.25
    assert d.level_params("cheongbaek_flags", 3)["compound_ratio"] == 0.20
    assert d.level_params("cheongbaek_flags", 4)["interval_s"] == 3.0 and d.level_params("cheongbaek_flags", 5)["interval_s"] == 2.5


def test_identifiers_do_not_overlap_with_the_flag_key_activity():
    assert config.ACTIVITY_ID == "cheongbaek_flags" and "cheonggi_baekgi" not in config.ACTIVITY_ID
    import activities.cheonggi_baekgi.config as old

    assert config.ACTIVITY_ID != old.ACTIVITY_ID and config.AUDIO_DIR_NAME != "cheonggi_baekgi" and config.RECORD_TYPE != "cheonggi_baekgi_trial"
    for path in (ROOT / "activities" / "cheongbaek_flags").glob("*.py"):
        assert "cheonggi_baekgi" not in path.read_text(encoding="utf-8"), path.name
    assert set(config.CHEONGBAEK_KEYS) == {"bu", "bd", "wu", "wd"}
    assert len(set(config.CHEONGBAEK_KEYS.values())) == 4
