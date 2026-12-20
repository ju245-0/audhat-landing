import math
import time
from dataclasses import dataclass
from typing import Callable

from PyQt5.QtCore import QEvent, QTimer, Qt, pyqtSignal
from PyQt5.QtGui import QGuiApplication
from PyQt5.QtWidgets import QLineEdit

from activities.recall_answer.clock import monotonic_seconds
from activities.recall_answer.config import ANSWER_WINDOW_S


@dataclass(frozen=True)
class CapturedResponse:
    response_text_raw: str
    t0_ms: float
    first_key_ms: float | None
    submit_ms: float
    first_key_latency_ms: float | None
    submit_latency_ms: float
    typing_duration_ms: float | None
    auto_submitted: bool


class AnswerInput(QLineEdit):
    """Question response field with a monotonic, fixed-duration submission window."""

    window_started = pyqtSignal(float, float)
    response_submitted = pyqtSignal(object)

    def __init__(
        self,
        parent=None,
        *,
        answer_window_s: float = ANSWER_WINDOW_S,
        clock: Callable[[], float] = monotonic_seconds,
    ):
        super().__init__(parent)
        if answer_window_s <= 0:
            raise ValueError("answer_window_s must be positive")
        self._clock = clock
        self._window_ms = answer_window_s * 1000
        self._t0_ms: float | None = None
        self._deadline_ms: float | None = None
        self._first_key_ms: float | None = None
        self._submitted = False
        self._timer = QTimer(self)
        self._timer.setSingleShot(True)
        self._timer.timeout.connect(self._submit_automatically)
        self.textEdited.connect(self._on_text_edited)
        self.setEnabled(False)

    @property
    def first_key_ms(self) -> float | None:
        return self._first_key_ms

    def activate_response_window(self, t0_ms: float) -> None:
        if self._t0_ms is not None and not self._submitted:
            raise RuntimeError("the active response window has not been submitted")
        self._t0_ms = t0_ms
        self._deadline_ms = t0_ms + self._window_ms
        self._first_key_ms = None
        self._submitted = False
        self.setText("")
        self.setEnabled(True)
        self.setFocus(Qt.OtherFocusReason)
        self.window_started.emit(t0_ms, self._deadline_ms)
        remaining_ms = max(0, math.ceil(self._deadline_ms - self._now_ms()))
        self._timer.start(remaining_ms)
        if remaining_ms == 0:
            QTimer.singleShot(0, self._submit_automatically)

    def cancel_window(self) -> None:
        """응답 없이 창을 닫는다(일시정지·Skip). 응답 신호는 내지 않는다."""
        self._timer.stop()
        self._submitted = True
        self._t0_ms = None
        self.setEnabled(False)

    def inputMethodEvent(self, event) -> None:
        if event.preeditString() or event.commitString():
            self._record_first_meaningful_input()
        super().inputMethodEvent(event)

    def keyPressEvent(self, event) -> None:
        if event.key() in (Qt.Key_Return, Qt.Key_Enter):
            input_method = QGuiApplication.inputMethod()
            if input_method is not None:
                input_method.commit()
            event.accept()
            QTimer.singleShot(0, self._submit_manually)
            return

        modifiers = event.modifiers()
        disallowed = Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier
        if event.text() and not (modifiers & disallowed) and any(char.isprintable() for char in event.text()):
            self._record_first_meaningful_input()
        super().keyPressEvent(event)

    def _on_text_edited(self, _text: str) -> None:
        self._record_first_meaningful_input()

    def _record_first_meaningful_input(self) -> None:
        if self._first_key_ms is None and self._t0_ms is not None and not self._submitted:
            self._first_key_ms = self._now_ms()

    def _submit_manually(self) -> None:
        now_ms = self._now_ms()
        automatically = self._deadline_ms is not None and now_ms >= self._deadline_ms
        self._submit(now_ms, automatically)

    def _submit_automatically(self) -> None:
        self._submit(self._now_ms(), True)

    def _submit(self, submit_ms: float, automatically: bool) -> None:
        if self._submitted or self._t0_ms is None:
            return
        self._submitted = True
        self._timer.stop()
        self.setEnabled(False)
        first_latency = None if self._first_key_ms is None else self._first_key_ms - self._t0_ms
        typing_duration = None if self._first_key_ms is None else submit_ms - self._first_key_ms
        captured = CapturedResponse(
            response_text_raw=self.text(),
            t0_ms=self._t0_ms,
            first_key_ms=self._first_key_ms,
            submit_ms=submit_ms,
            first_key_latency_ms=first_latency,
            submit_latency_ms=submit_ms - self._t0_ms,
            typing_duration_ms=typing_duration,
            auto_submitted=automatically,
        )
        self.response_submitted.emit(captured)

    def _now_ms(self) -> float:
        return self._clock() * 1000
