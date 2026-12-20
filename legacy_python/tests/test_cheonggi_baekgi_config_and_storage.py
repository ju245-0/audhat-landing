import csv
import dataclasses
import json
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.repository import (
    append_trial,
    finalize_session,
    load_session,
    load_trials,
    session_paths,
)
from activities.cheonggi_baekgi.schema import SessionRecord, TrialRecord, environment_versions, trial_field_names

REPO_ROOT = Path(__file__).resolve().parents[1]

# SPEC S7의 trial 필드 목록(순서 포함). S6 산출값 전부 + 입력/오디오/검증 필드.
SPEC_TRIAL_FIELDS = """
userid sessionid dayindex activityid blockindex trialindex is_practice item_id dsl condition
num_actions num_negations num_positive_actions num_keypresses sequence_length num_unique_keys
target_events target_keys clauses
audio_onset_ms audio_offset_ms audio_finished_signal_ms key_events autorepeat_ignored other_key_presses
pre_onset_key_presses response_events response_keys trial_end_ms end_reason
aligned alignment_failed trial_accuracy trial_accuracy_keys trial_responded sequence_accuracy space_count_ok
delimiter_accuracy instruction_correct negation_correct labels first_rt_onset_ms first_rt_offset_ms
completion_time_ms iki early_response key_phase rt_clause_onset_ms rt_clause_offset_ms space_latency_ms
violation_timing chatter_ignored audio_ok input_ok invalid invalid_reason scoring_version config_snapshot_id tags
""".split()

SPEC_SESSION_FIELDS = """
userid sessionid dayindex activityid config_snapshot_id config_snapshot seed tts_settings manifest_hash
output_device keyboard_info os_version python_version pyqt_version mood_response end_reason
output_bluetooth_guess aggregate
""".split()


def _trial(trial_index=1, session_id="s_01", **overrides):
    values = dict(
        userid="u", sessionid=session_id, dayindex=1, activityid=config.ACTIVITY_ID, blockindex=1,
        trialindex=trial_index, is_practice=False, item_id="item1", dsl="F1,J2", condition="positive",
        num_actions=2, num_negations=0, num_positive_actions=2, num_keypresses=3, sequence_length=4,
        num_unique_keys=2, target_events="F␣JJ", target_keys="FJJ", clauses=[{"key": "F", "count": 1, "neg": False}],
    )
    values.update(overrides)
    return TrialRecord(**values)


def _session(session_id="s_01"):
    return SessionRecord(
        userid="u", sessionid=session_id, dayindex=1, activityid=config.ACTIVITY_ID,
        config_snapshot_id=config.config_snapshot_id(), config_snapshot=config.config_snapshot(), seed=7,
        tts_settings={"voice": config.TTS_VOICE, "rate": config.TTS_RATE, "pitch": config.TTS_PITCH},
        manifest_hash=None, output_device=None, keyboard_info={}, **environment_versions(),
    )


def test_default_config_is_valid_and_matches_spec_values():
    config.validate_config()
    assert (config.BLOCKS, config.TRIALS_PER_BLOCK, config.PRACTICE_TRIALS) == (2, 4, 2)  # 프로토타입 값(문항 4 x 블록 2, 연습 2)
    assert config.END_IDLE_MS == 500
    assert config.SCORING_VERSION == "cb-0.2"
    assert config.KEY_MAP["F"]["scan"] == 0x21 and config.KEY_MAP["J"]["scan"] == 0x24 and config.KEY_MAP["SPACE"]["scan"] == 0x39


@pytest.mark.parametrize(
    "overrides, message",
    [
        ({"BLOCKS": "3"}, "BLOCKS"),
        ({"BLOCKS": 0}, "BLOCKS"),
        ({"ITI_MS": -1}, "ITI_MS"),
        ({"PRACTICE_FEEDBACK": 1}, "PRACTICE_FEEDBACK"),
        ({"TTS_VOICE": ""}, "TTS_VOICE"),
        ({"KEY_MAP": {"F": {"scan": 1, "vk": 2}}}, "KEY_MAP"),
        ({"MIN_RESPONSE_S": 9}, "MIN_RESPONSE_S"),
        ({"PRACTICE_ITEMS": ("F1,J2",)}, "PRACTICE_ITEMS"),
    ],
)
def test_invalid_config_fails_with_the_offending_key(overrides, message):
    with pytest.raises(ValueError, match=message):
        config.validate_config(overrides)


def test_missing_config_key_is_reported():
    with pytest.raises(ValueError, match="missing"):
        config.validate_config({"RTV_MIN_N": None})


def test_same_config_gives_same_snapshot_id_and_changes_with_config():
    first = config.config_snapshot_id()
    assert first == config.config_snapshot_id()
    assert config.config_snapshot_id({"ITI_MS": 1500}) != first
    assert config.config_snapshot_id({"ITI_MS": config.ITI_MS}) == first


def test_trial_fields_match_spec_one_to_one():
    assert trial_field_names() == SPEC_TRIAL_FIELDS
    assert [f.name for f in dataclasses.fields(SessionRecord)] == SPEC_SESSION_FIELDS


def test_trial_roundtrip_through_jsonl_preserves_values(tmp_path):
    trial = _trial(key_events=[{"key": "F", "event": "press", "t_ms": 1.5, "qt_event_ts": 10}], audio_finished_signal_ms=None)
    append_trial(trial, tmp_path)
    restored = load_trials("s_01", tmp_path)

    assert restored == [trial]
    assert restored[0].audio_finished_signal_ms is None


def test_session_end_creates_json_and_csv_with_columns_equal_to_trial_fields(tmp_path):
    append_trial(_trial(1), tmp_path)
    append_trial(_trial(2, labels=["T:No response"], target_events="F␣JJ"), tmp_path)
    finalize_session(_session(), tmp_path)
    json_path, jsonl_path, csv_path = session_paths("s_01", tmp_path)

    assert json_path.exists() and jsonl_path.exists() and csv_path.exists()
    assert load_session("s_01", tmp_path) == _session()
    with csv_path.open(encoding="utf-8-sig", newline="") as csv_file:
        rows = list(csv.DictReader(csv_file))
    assert list(rows[0].keys()) == SPEC_TRIAL_FIELDS
    assert [row["trialindex"] for row in rows] == ["1", "2"]
    assert rows[1]["target_events"] == "F␣JJ"
    assert json.loads(rows[1]["labels"]) == ["T:No response"]


def test_invalid_trial_is_saved(tmp_path):
    append_trial(_trial(1, invalid=True, invalid_reason="focus_lost", input_ok=False), tmp_path)

    stored = load_trials("s_01", tmp_path)
    assert stored[0].invalid and stored[0].invalid_reason == "focus_lost" and not stored[0].input_ok


def test_trials_survive_forced_process_termination(tmp_path):
    script = textwrap.dedent(
        f"""
        import os, sys
        sys.path.insert(0, {str(REPO_ROOT)!r})
        from pathlib import Path
        from activities.cheonggi_baekgi.repository import append_trial
        from activities.cheonggi_baekgi.schema import TrialRecord
        def trial(i):
            return TrialRecord(userid="u", sessionid="s_01", dayindex=1, activityid="cheonggi_baekgi", blockindex=1,
                trialindex=i, is_practice=False, item_id="i", dsl="F1,J2", condition="positive", num_actions=2,
                num_negations=0, num_positive_actions=2, num_keypresses=3, sequence_length=4, num_unique_keys=2,
                target_events="F JJ", target_keys="FJJ", clauses=[])
        base = Path({str(tmp_path)!r})
        append_trial(trial(1), base)
        append_trial(trial(2), base)
        os._exit(17)  # finalize 없이 강제 종료
        """
    )
    result = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True)
    assert result.returncode == 17, result.stderr

    assert [t.trialindex for t in load_trials("s_01", tmp_path)] == [1, 2]
    assert not session_paths("s_01", tmp_path)[0].exists()  # 세션 JSON은 아직 없음


def test_truncated_last_line_is_ignored_but_earlier_corruption_raises(tmp_path):
    append_trial(_trial(1), tmp_path)
    jsonl_path = session_paths("s_01", tmp_path)[1]
    with jsonl_path.open("a", encoding="utf-8") as f:
        f.write('{"userid": "u", "sess')
    assert [t.trialindex for t in load_trials("s_01", tmp_path)] == [1]

    jsonl_path.write_text('{"broken\n' + json.dumps(_trial(2).to_dict()) + "\n", encoding="utf-8")
    with pytest.raises(json.JSONDecodeError):
        load_trials("s_01", tmp_path)


@pytest.mark.parametrize("session_id", ["../escape", "a/b", "a\b", "", ".", ".."])
def test_session_id_cannot_escape_directory(tmp_path, session_id):
    with pytest.raises(ValueError, match="sessionid"):
        session_paths(session_id, tmp_path)
