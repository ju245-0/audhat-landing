from PyQt5.QtCore import QCoreApplication, Qt
from PyQt5.QtGui import QInputMethodEvent
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication

from activities.recall_answer.input_capture import AnswerInput, CapturedResponse

_APP = QApplication.instance() or QApplication([])


class FakeClock:
    def __init__(self, seconds=0.0):
        self.seconds = seconds

    def __call__(self):
        return self.seconds

    def advance_ms(self, milliseconds):
        self.seconds += milliseconds / 1000


def _app():
    return _APP


def test_input_is_disabled_until_question_audio_finish_timestamp():
    _app()
    clock = FakeClock(2.0)
    field = AnswerInput(answer_window_s=10, clock=clock)

    assert not field.isEnabled()
    field.show()
    field.activate_response_window(2000)
    QCoreApplication.processEvents()

    assert field.isEnabled()
    assert field.hasFocus()


def test_enter_submits_raw_text_and_monotonic_latency_values():
    _app()
    clock = FakeClock(2.0)
    field = AnswerInput(answer_window_s=10, clock=clock)
    captured = []
    field.response_submitted.connect(captured.append)
    field.activate_response_window(2000)
    field.show()
    field.setFocus()

    clock.advance_ms(250)
    QTest.keyClicks(field, "apple")
    clock.advance_ms(750)
    QTest.keyClick(field, Qt.Key_Return)
    QCoreApplication.processEvents()

    assert len(captured) == 1
    result = captured[0]
    assert isinstance(result, CapturedResponse)
    assert result.response_text_raw == "apple"
    assert result.t0_ms == 2000
    assert result.first_key_latency_ms == 250
    assert result.submit_latency_ms == 1000
    assert result.typing_duration_ms == 750
    assert result.auto_submitted is False
    assert not field.isEnabled()


def test_non_character_control_keys_do_not_set_first_key_time():
    _app()
    clock = FakeClock(1.0)
    field = AnswerInput(clock=clock)
    field.activate_response_window(1000)
    field.show()
    field.setFocus()

    QTest.keyClick(field, Qt.Key_Shift)
    QTest.keyClick(field, Qt.Key_Control)
    QTest.keyClick(field, Qt.Key_Alt)

    assert field.first_key_ms is None


def test_ime_composition_start_counts_as_first_meaningful_input_and_commit_is_submitted():
    _app()
    clock = FakeClock(3.0)
    field = AnswerInput(clock=clock)
    captured = []
    field.response_submitted.connect(captured.append)
    field.activate_response_window(3000)
    field.show()
    field.setFocus()

    clock.advance_ms(125)
    QCoreApplication.sendEvent(field, QInputMethodEvent("ㅎ", []))
    clock.advance_ms(375)
    commit_event = QInputMethodEvent()
    commit_event.setCommitString("한")
    QCoreApplication.sendEvent(field, commit_event)
    QTest.keyClick(field, Qt.Key_Return)
    QCoreApplication.processEvents()

    assert len(captured) == 1
    result = captured[0]
    assert result.response_text_raw == "한"
    assert result.first_key_latency_ms == 125
    assert result.submit_latency_ms == 500
    assert result.typing_duration_ms == 375


def test_timeout_auto_submits_and_does_not_wait_for_late_response():
    _app()
    clock = FakeClock(5.0)
    field = AnswerInput(answer_window_s=0.01, clock=clock)
    captured = []
    field.response_submitted.connect(captured.append)
    field.activate_response_window(5000)
    clock.advance_ms(20)
    QTest.qWait(200)

    assert len(captured) == 1
    assert captured[0].response_text_raw == ""
    assert captured[0].auto_submitted is True
    assert captured[0].first_key_ms is None
    assert captured[0].typing_duration_ms is None
    assert not field.isEnabled()

    QTest.keyClick(field, Qt.Key_A)
    assert len(captured) == 1
