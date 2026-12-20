from types import SimpleNamespace

from PyQt5.QtWidgets import QApplication

from activities.recall_answer.config import (
    CONTENT_START_SIGNAL_DURATION_MS,
    QUESTION_START_SIGNAL_HZ,
    STORY_START_SIGNAL_HZ,
)
from activities.recall_answer.tts_audio_sequence import RecallTTSAudioSequence
from ui.recall_answer.screens import RecallAnswerScreen

_APP = QApplication.instance() or QApplication([])


class FakeClock:
    def __init__(self, value):
        self.value = value
        self.events = []

    def __call__(self):
        self.events.append(("clock", self.value))
        return self.value


class FakeTTS:
    def __init__(self, events=None, on_speak=None):
        self.events = events if events is not None else []
        self.on_speak = on_speak
        self.is_speaking = False

    def speak(self, text):
        self.events.append(("tts_start", text))
        self.is_speaking = True
        try:
            if self.on_speak:
                self.on_speak(text)
        finally:
            self.is_speaking = False
        self.events.append(("tts_return", text))


def _signal_recorder(events):
    def record_signal(frequency, duration):
        events.append(("signal", frequency, duration))

    return record_signal


def test_story_start_signal_precedes_direct_story_text_tts():
    events = []
    tts = FakeTTS(events)
    sequence = RecallTTSAudioSequence(
        tts,
        signal_player=_signal_recorder(events),
        wait=lambda _seconds: None,
    )
    story = SimpleNamespace(text="스토리 원문")

    sequence.play_story(story)

    assert events == [
        ("signal", STORY_START_SIGNAL_HZ, CONTENT_START_SIGNAL_DURATION_MS),
        ("tts_start", "스토리 원문"),
        ("tts_return", "스토리 원문"),
    ]


def test_question_signal_precedes_direct_question_tts_and_no_trailing_signals():
    events = []
    tts = FakeTTS(events)
    clock = FakeClock(42.75)
    sequence = RecallTTSAudioSequence(
        tts,
        clock=clock,
        signal_player=_signal_recorder(events),
        wait=lambda _seconds: None,
    )
    question = SimpleNamespace(question_text="질문 원문")

    finished_s = sequence.play_question(question)

    assert events == [
        ("signal", QUESTION_START_SIGNAL_HZ, CONTENT_START_SIGNAL_DURATION_MS),
        ("tts_start", "질문 원문"),
        ("tts_return", "질문 원문"),
    ]
    assert clock.events == [("clock", 42.75)]
    assert finished_s == 42.75
    assert [event[1] for event in events if event[0] == "signal"] == [QUESTION_START_SIGNAL_HZ]


def test_input_stays_disabled_during_question_speak_then_playbar_starts_at_return_time():
    screen = RecallAnswerScreen(clock=lambda: 42.75)
    screen.show()
    assert not screen.answer_input.isEnabled()

    events = []
    tts = FakeTTS(events, on_speak=lambda _text: _assert_input_disabled(screen))
    sequence = RecallTTSAudioSequence(
        tts,
        clock=lambda: 42.75,
        signal_player=_signal_recorder(events),
    )
    finished_s = sequence.play_question(SimpleNamespace(question_text="응답 전 질문"))

    assert not screen.answer_input.isEnabled()
    assert events[-1] == ("tts_return", "응답 전 질문")
    screen.begin_answer_window(finished_s * 1000)

    assert screen.answer_input.isEnabled()
    assert screen._window_start_ms == 42_750
    assert screen._deadline_ms == 52_750
    assert screen.playbar.value() == 1000
    assert screen._playbar_timer.isActive()
    screen.close()


def test_gap_and_next_question_emit_no_content_signals_and_instructions_are_not_spoken_here():
    events = []
    sequence = RecallTTSAudioSequence(
        FakeTTS(events),
        signal_player=_signal_recorder(events),
        wait=lambda _seconds: None,
    )

    sequence.wait_story_question_gap()
    sequence.play_next_question()

    assert not [event for event in events if event[0] == "signal"]
    assert [event[1] for event in events if event[0] == "tts_start"] == ["다음 질문입니다."]
    # 활동 안내문과 블록 보상은 하루 흐름(FlowHost)이 시스템 음성으로 재생한다
    assert not any(hasattr(sequence, name) for name in ("play_intro", "play_block_reward"))


def _assert_input_disabled(screen):
    assert not screen.answer_input.isEnabled()
