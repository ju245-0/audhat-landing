from PyQt5.QtCore import QTimer, Qt
from PyQt5.QtGui import QColor, QPainter
from PyQt5.QtWidgets import QWidget

from activities.voice_reaction.config import CONFIRM_FADE_MS, CONFIRM_HOLD_MS, CONFIRM_RAMP_UP_MS
from ui.design_tokens import COLOR_ACCENT_LISTEN

_TICK_MS = 16


class ConfirmDot(QWidget):
    """키 입력 확인용 중립 점 1개. 밝기 램프업->홀드->페이드만 하고, 키/정오 정보는 전혀 담지 않는다.
    e.repeat 입력에는 반응하지 않고, 재생 중에는 재시작하지 않는다."""

    def __init__(self, diameter: int = 14, parent=None):
        super().__init__(parent)
        self.setFixedSize(diameter, diameter)
        self._opacity = 0.0
        self._active = False
        self._timer = QTimer(self)
        self._timer.timeout.connect(self._tick)
        self._elapsed_ms = 0

    def pulse(self) -> None:
        if self._active:
            return
        self._active = True
        self._elapsed_ms = 0
        self._timer.start(_TICK_MS)

    def _tick(self) -> None:
        self._elapsed_ms += _TICK_MS
        t = self._elapsed_ms

        if t <= CONFIRM_RAMP_UP_MS:
            self._opacity = t / CONFIRM_RAMP_UP_MS
        elif t <= CONFIRM_RAMP_UP_MS + CONFIRM_HOLD_MS:
            self._opacity = 1.0
        elif t <= CONFIRM_RAMP_UP_MS + CONFIRM_HOLD_MS + CONFIRM_FADE_MS:
            fade_t = t - CONFIRM_RAMP_UP_MS - CONFIRM_HOLD_MS
            self._opacity = max(0.0, 1.0 - fade_t / CONFIRM_FADE_MS)
        else:
            self._opacity = 0.0
            self._active = False
            self._timer.stop()

        self.update()

    def paintEvent(self, _event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)
        painter.setPen(Qt.NoPen)
        color = QColor(COLOR_ACCENT_LISTEN)
        color.setAlphaF(self._opacity)
        painter.setBrush(color)
        painter.drawEllipse(self.rect())
