"""v2 난이도: 레벨 1~5 표(config), 한 단계에 한 축만 변경, v1_default 기본값, 기록에 레벨 저장, 레벨 변경 함수는 만들되 호출하지 않는다."""
import re
from pathlib import Path

import pytest

from core import difficulty as d
from core.integration.plans import make_plan
from core.scoring.session import build_record

CFG = d.load()
ROOT = Path(__file__).resolve().parents[1]

EXPECTED = {
    "dictation": {1: {"words_per_sentence": 3}, 2: {"words_per_sentence": 4}, 3: {"words_per_sentence": 5}, 4: {"words_per_sentence": 6}, 5: {"words_per_sentence": 7}},
    "recall_answer": {
        1: {"info_items": 3, "mid_passage_changes": 0, "sentence_length": "short"}, 2: {"info_items": 4, "mid_passage_changes": 0, "sentence_length": "short"},
        3: {"info_items": 4, "mid_passage_changes": 1, "sentence_length": "short"}, 4: {"info_items": 4, "mid_passage_changes": 1, "sentence_length": "long"},
        5: {"info_items": 4, "mid_passage_changes": 2, "sentence_length": "long"}},
    "song_word": {
        1: {"target_words": 1, "similar_words": 1, "bpm": 90}, 2: {"target_words": 1, "similar_words": 2, "bpm": 90}, 3: {"target_words": 1, "similar_words": 2, "bpm": 100},
        4: {"target_words": 2, "similar_words": 2, "bpm": 100}, 5: {"target_words": 2, "similar_words": 2, "bpm": 110}},
    "voice_response": {
        1: {"same_speaker_continuation": "few", "conversation_sentences": 12}, 2: {"same_speaker_continuation": "many", "conversation_sentences": 12},
        3: {"same_speaker_continuation": "many", "conversation_sentences": 14}, 4: {"same_speaker_continuation": "many", "conversation_sentences": 16},
        5: {"same_speaker_continuation": "many", "conversation_sentences": 18}},
    "cheonggi_baekgi": {
        1: {"num_instructions": 2, "max_count": 2, "negation": False}, 2: {"num_instructions": 3, "max_count": 2, "negation": False},
        3: {"num_instructions": 3, "max_count": 3, "negation": False}, 4: {"num_instructions": 3, "max_count": 3, "negation": True},
        5: {"num_instructions": 4, "max_count": 3, "negation": True}},
}


def test_level_tables_match_the_requested_values_for_every_existing_activity():
    assert d.activity_ids()[: len(EXPECTED)] == list(EXPECTED)  # 기존 5개가 앞에 온다(새 활동은 test_new_activity_difficulty에서 확인)
    for aid, levels in EXPECTED.items():
        for level, params in levels.items():
            assert d.level_params(aid, level) == params, (aid, level)


def test_every_level_step_changes_exactly_one_axis_and_every_axis_is_tied_to_an_element():
    assert d.validate() == []
    for aid in d.activity_ids():
        assert [len(d.changed_axes(aid, level)) for level in (2, 3, 4, 5)] == [1, 1, 1, 1], aid


def test_every_activity_has_a_v1_default_preset_that_is_the_default():
    assert CFG["default_preset"] == "v1_default"
    for aid in EXPECTED:  # v1에 있던 기존 활동만 v1_default를 가진다
        preset = CFG["activities"][aid]["presets"]["v1_default"]
        assert preset["reproduces_v1"] is True and d.active_selection(aid) == {"preset": "v1_default"}
        assert d.snapshot(aid)["preset"] == "v1_default" and d.snapshot(aid)["level"] is None


def test_the_flag_key_activity_level_table_is_config_only_because_the_generator_has_no_level_parameters():
    act = CFG["activities"]["cheonggi_baekgi"]
    assert act["label"] == "지시키 누르기" and act["generator_accepts_level_params"] is False
    import activities.cheonggi_baekgi.config as v1_config

    assert v1_config.ACTION_COUNTS == (2, 3) and v1_config.REPEAT_COUNTS == (1, 2, 3)  # 활동 코드는 바꾸지 않았다


def test_level_selection_is_recorded_in_the_plan_snapshot_and_the_scoring_record():
    plan = make_plan("dictation", "DAY", "u", 1)
    assert plan.settings_snapshot["difficulty"]["preset"] == "v1_default"
    record = build_record("voice_response", {"problems": []}, session_id="S", user_id="u", day_session_id="D")
    assert record["difficulty"] == d.snapshot("voice_response")
    custom = {**CFG, "active": {**CFG["active"], "song_word": {"level": 3}}}
    assert d.snapshot("song_word", custom) == {"preset": None, "level": 3, "params": EXPECTED["song_word"][3]}  # 레벨을 고르면 레벨 번호와 매개변수를 적는다


def test_level_change_rule_up_down_keep_and_clamp():
    assert d.next_level(2, 0.8) == 3 and d.next_level(2, 0.95) == 3
    assert d.next_level(2, 0.5) == 1 and d.next_level(2, 0.2) == 1
    assert d.next_level(2, 0.65) == 2 and d.next_level(2, None) == 2
    assert d.next_level(5, 0.9) == 5 and d.next_level(1, 0.1) == 1


def test_nothing_calls_the_level_change_function_yet_personalization_is_on_hold():
    users = []
    for path in ROOT.rglob("*.py"):
        parts = set(path.relative_to(ROOT).parts)
        if parts & {".venv", ".venv-v2", ".git", "__pycache__", "tests"} or path.name == "difficulty.py":
            continue
        if re.search(r"\bnext_level\s*\(", path.read_text(encoding="utf-8", errors="ignore")):
            users.append(str(path.relative_to(ROOT)))
    assert users == []


def test_activity_lists_per_mode_are_configurable_and_daily_keeps_the_original_five():
    from core.integration import config as integration_config

    lists = integration_config.ACTIVITY_LISTS
    original = {"dictation", "voice_response", "recall_answer", "cheonggi_baekgi", "song_word"}
    assert set(lists) == {"daily", "test", "demo"} and set(lists["daily"]) == original  # 일반 모드는 v1 배분의 원래 5개 활동
    assert all(set(lists[mode]) >= original for mode in ("test", "demo"))  # 새 활동 3개는 Phase 2에서 test·demo 목록에만 더한다
    assert set(lists["daily"]) <= set(d.activity_ids())  # 모든 활동은 난이도 표를 가진다


def test_new_activity_difficulty_tables_follow_the_requested_levels():
    f = lambda aid, lv: d.level_params(aid, lv)  # noqa: E731
    assert [f("shape_direction_switch", n) for n in (1, 2, 3, 4, 5)] == [
        {"prep_s": 1.5, "cue_interval": "fixed4", "iti_s": 3.0}, {"prep_s": 1.0, "cue_interval": "fixed4", "iti_s": 3.0},
        {"prep_s": 1.0, "cue_interval": "random2_5", "iti_s": 3.0}, {"prep_s": 0.6, "cue_interval": "random2_5", "iti_s": 3.0},
        {"prep_s": 0.6, "cue_interval": "random2_5", "iti_s": 2.5}]
    assert [(f("listening_in_noise", n)["talkers"], f("listening_in_noise", n)["snr_db"]) for n in (1, 2, 3, 4, 5)] == [(2, 10), (4, 10), (4, 5), (4, 0), (6, 0)]
    assert [f("cheongbaek_flags", n) for n in (3, 5)] == [
        {"negation_ratio": 0.25, "compound_ratio": 0.2, "interval_s": 4.0}, {"negation_ratio": 0.25, "compound_ratio": 0.2, "interval_s": 2.5}]
    for aid in ("cheongbaek_flags", "shape_direction_switch", "listening_in_noise"):
        assert CFG["activities"][aid]["new_activity"] and d.snapshot(aid)["level"] == 1  # 새 활동은 v1이 없어 레벨 1이 기본
