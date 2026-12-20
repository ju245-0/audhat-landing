"""지시키 누르기 새 채점: 정답 판정, 오류 분류, 채터링 제외, 정렬 규칙(config), 문항 정답률."""
import pytest

from core.scoring.flag_alignment import classify, filter_chatter, target_string


def pos(key, count):
    return {"type": "pos", "key": key, "count": count}


def neg(key):
    return {"type": "neg", "key": key, "count": 1}


JJF = [pos("J", 2), pos("F", 1)]  # 정답 키 순서: J J Space F
MIX = [pos("F", 2), neg("J"), pos("J", 1)]  # F F Space (비움) Space J


def codes(result):
    return sorted(c for c, _ in result["reasons"])


def test_target_string_joins_instructions_with_space_and_leaves_negation_empty():
    assert target_string(JJF) == "JJ/F" and target_string(MIX) == "FF//J"


def test_only_the_exact_sequence_is_correct():
    assert classify(JJF, "JJ/F")["correct"] is True
    assert classify(JJF, "JJ/F")["reasons"] == []


def test_wrong_key_at_the_front_then_the_right_sequence_is_wrong_extra_input_and_self_corrected():
    r = classify(JJF, "FJJ/F")
    assert r["correct"] is False and codes(r) == ["EXT"] and r["self_corrected"] is True and r["first_ok"] is False


def test_each_error_type_is_classified():
    assert codes(classify(MIX, "F///J")) != []
    assert codes(classify(MIX, "F//J")) == ["SHT"]
    assert codes(classify(MIX, "FFF//J")) == ["INS"]
    assert codes(classify(MIX, "FF/J/J")) == ["NEG"]
    assert codes(classify(MIX, "FJ//J")) == ["WRG"]
    assert classify(MIX, "") ["reasons"] == [("NRS", None)]


def test_several_reasons_are_all_recorded():
    r = classify(MIX, "FFF//F")
    assert codes(r) == ["INS", "WRG"]


def test_missing_space_is_recorded_as_a_delimiter_error_and_still_wrong():
    r = classify(JJF, "JJF")
    assert r["correct"] is False and "TDL" in codes(r)


def test_chatter_is_removed_before_judging_and_a_real_double_press_is_kept():
    presses = [("J", 0.0), ("J", 20.0), ("J", 400.0), ("F", 450.0)]
    kept, dropped = filter_chatter(presses, 30)
    assert dropped == 1 and [k for k, _ in kept] == ["J", "J", "F"]
    assert filter_chatter(presses, 0)[1] == 0


def test_extra_input_policy_is_changeable_by_config():
    instr = [pos("F", 1), pos("F", 1)]  # F Space F
    leading = classify(instr, "FF/F", "leading")
    trailing = classify(instr, "FF/F", "trailing")
    assert leading["correct"] is trailing["correct"] is False
    from core.scoring.engine import load_config
    assert load_config()["activities"]["flag_game"]["extra_input_policy"] == "leading"


def test_first_response_is_correct_ratio_input():
    assert classify(JJF, "J/F")["first_ok"] is True and classify(JJF, "F")["first_ok"] is False
