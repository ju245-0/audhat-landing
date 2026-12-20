import pytest
import json

from PyQt5.QtWidgets import QApplication

from activities.recall_answer.input_capture import CapturedResponse
from activities.recall_answer.question_bank import load_question_bank
from activities.recall_answer.repository import load_session_trials
from ui.recall_answer.recall_answer_window import RecallAnswerWindow

_APP = QApplication.instance() or QApplication([])




class UnusedTTS:
    def speak(self, _text):
        raise AssertionError("worker must not speak before the start button")


def _responses():
    responses = []
    for index in range(10):
        raw = f"original response {index}"
        responses.append(
            CapturedResponse(
                response_text_raw=raw,
                t0_ms=1000.0 + index * 10000,
                first_key_ms=1200.0 + index * 10000,
                submit_ms=1800.0 + index * 10000,
                first_key_latency_ms=200.0,
                submit_latency_ms=800.0,
                typing_duration_ms=600.0,
                auto_submitted=False,
            )
        )
    return responses


def _window(session_id, tmp_path=None, tts=None, blocks=5, **kwargs):
    return RecallAnswerWindow(
        user_id="user_01", session_id=session_id, dayindex=kwargs.pop("dayindex", 1), tts=tts or UnusedTTS(),
        sessions_dir=(tmp_path / "sessions") if tmp_path is not None else None or __import__("pathlib").Path("data/_unused_sessions"),
        question_bank=load_question_bank(), blocks=blocks, **kwargs)


def test_session_records_are_saved_per_trial_and_completion_is_reported_to_the_flow(tmp_path):
    session_dir = tmp_path / "sessions"
    window = _window("session_01", tmp_path, dayindex=3)
    items, done = [], []
    window.flow_item_recorded.connect(items.append)
    window.activity_completed.connect(done.append)
    try:
        assert isinstance(window.audio_sequence.tts, UnusedTTS)
        assert window.worker.isRunning() is False  # flow_begin() 전에는 시작하지 않는다

        for index, response in enumerate(_responses()):
            window._on_trial_recorded(index, response, ["재시작"] if index == 1 else [])
        assert len(load_session_trials("session_01", session_dir)) == 10  # 문항마다 바로 저장
        assert len(items) == 10 and items[1]["tags"] == ["재시작"] and "rt_ms" in items[0]
        window._on_session_completed([])

        assert len(window.records) == 10 and len(done) == 1
        assert window.records[0].response_text_raw == "original response 0"
        assert window.records[0].dayindex == 3
        assert window.records[1].tags == ["재시작"]
        assert window.stack.currentWidget() is window.activity_screen  # 자체 기분 체크·결과 화면은 없다
    finally:
        window.close()


def test_window_defaults_to_the_story_voice_of_the_common_tts_module_without_speaking(tmp_path):
    window = RecallAnswerWindow(
        user_id="user_01", session_id="session_default", dayindex=1, sessions_dir=tmp_path / "sessions",
        question_bank=load_question_bank(),
    )
    try:
        from speech.service import RoleTTS

        assert isinstance(window.audio_sequence.tts, RoleTTS)  # 공통 TTS 모듈 경유(pyttsx3 직접 호출 없음)
        assert window.worker.isRunning() is False
    finally:
        window.close()


def test_block_completion_screen_contains_no_progress_or_score_text():
    screen = _window("session_02")
    try:
        screen.activity_screen.show_block_complete()
        labels = screen.activity_screen.block_complete_page.findChildren(__import__("PyQt5.QtWidgets", fromlist=["QLabel"]).QLabel)
        assert labels == []  # 블록 완료는 음성으로만 전달한다
    finally:
        screen.close()


def test_invalid_trial_is_saved_and_new_fields_are_filled(tmp_path):
    session_dir = tmp_path / "sessions"
    window = _window("session_inv", tmp_path)
    try:
        window._on_trial_invalid(0, "story", "missing audio")
        window._on_trial_invalid(1, "story", "missing audio")
        window._on_trial_recorded(2, _responses()[0], [])
        window._on_session_completed([])

        invalid, valid = window.records[0], window.records[2]
        assert (invalid.invalid, invalid.status, invalid.score, invalid.story_audio_ok) == (True, "invalid", 0.0, False)
        assert invalid.invalid_reason == "story: missing audio"
        assert valid.invalid is False and valid.scoring_version and valid.config_snapshot_id and valid.wall_clock_iso
        assert len(load_session_trials("session_inv", session_dir)) == 3
        assert (session_dir / "session_inv.jsonl").read_text(encoding="utf-8").count(chr(10)) == 3
        assert (session_dir / "session_inv.csv").exists()
    finally:
        window.close()


def test_skipped_question_is_saved_with_skip_value_and_reported_as_skip(tmp_path):
    window = _window("session_skip", tmp_path)
    items = []
    window.flow_item_recorded.connect(items.append)
    try:
        window._on_trial_skipped(0)
        assert items == [{"block": 1, "stimulus": window._ordered_questions()[0].question_text, "value": "skip", "tags": []}]
        assert window.records[0].invalid and window.records[0].tags == ["skip"]
    finally:
        window.close()


def test_blocks_and_problems_per_block_are_configurable_and_capped_by_the_bank(tmp_path):
    bank = load_question_bank()
    window = RecallAnswerWindow("u", "S_CAP", 1, tts=UnusedTTS(), sessions_dir=tmp_path / "s", question_bank=bank,
                                blocks=4, stories_per_block=3)  # 지문 12개를 요청, 은행에는 5개
    try:
        assert window.planned_questions == len(bank.stories) * 2
        assert window.shortfall_warning and "12" in window.shortfall_warning  # 실행 전에 경고하고 가능한 만큼만 출제
        assert len(window.stories_used) == len(bank.stories)
        assert window.blocks == -(-len(bank.stories) // 3)
    finally:
        window.close()
