import json

import pytest

from activities.recall_answer.repository import load_session_trials, save_trial
from activities.recall_answer.schema import TrialRecord


def _trial(session_id="session_01", trial_index=1, raw="  원문 그대로!  "):
    return TrialRecord(
        userid="user_01",
        sessionid=session_id,
        dayindex=2,
        activityid="recall_answer",
        blockindex=1,
        trialindex=trial_index,
        order_in_block=trial_index,
        story_id="S01",
        question_id="S01Q1",
        question_type="basic",
        answer_category="object",
        response_text_raw=raw,
        response_units=["원문그대로"],
        matched_units=["u1"],
        wrong_unit_types=[],
        extra_units=[],
        status="correct",
        error_type=None,
        score=1.0,
        needs_review=False,
        t0_ms=1000.0,
        first_key_ms=1200.0,
        submit_ms=1800.0,
        first_key_latency_ms=200.0,
        submit_latency_ms=800.0,
        typing_duration_ms=600.0,
    )


def test_save_appends_and_loads_trials_preserving_raw_text_and_timing(tmp_path):
    first = _trial()
    second = _trial(trial_index=2, raw="  사과, 배  ")

    save_trial(first, tmp_path)
    save_trial(second, tmp_path)
    restored = load_session_trials("session_01", tmp_path)

    assert len(restored) == 2
    assert restored[0].response_text_raw == "  원문 그대로!  "
    assert restored[1].response_text_raw == "  사과, 배  "
    assert restored[0].first_key_ms == 1200.0
    assert restored[0].submit_latency_ms == 800.0
    assert restored[0].typing_duration_ms == 600.0


def test_missing_session_returns_empty_list(tmp_path):
    assert load_session_trials("not_created", tmp_path) == []


@pytest.mark.parametrize("session_id", ["../escape", "a/b", "a\\b", "", ".", ".."])
def test_session_id_cannot_escape_session_directory(tmp_path, session_id):
    with pytest.raises(ValueError, match="sessionid"):
        save_trial(_trial(session_id=session_id), tmp_path)


def test_load_rejects_non_list_session_file(tmp_path):
    (tmp_path / "session_01.json").write_text(json.dumps({"not": "a list"}), encoding="utf-8")

    with pytest.raises(ValueError, match="JSON list"):
        load_session_trials("session_01", tmp_path)
