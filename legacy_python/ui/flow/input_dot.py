"""입력 표시(2-4): 키·버튼 입력이 들어갈 때마다 작은 회색 동그라미를 잠깐 보여 준다.

"입력이 들어갔다"는 것만 알리는 용도라 정답·오답과 무관하게 항상 같은 회색 원이다(색·모양으로 정오를 드러내지 않는다).
"""
from __future__ import annotations

from PyQt5.QtCore import QRectF, Qt, QTimer
from PyQt5.QtGui import QColor, QPainter
from PyQt5.QtWidgets import QWidget

from core.integration import config as integration_config

DOT_COLOR = "#B8B8B8"
DOT_DIAMETER = 28


class InputDot(QWidget):
    def __init__(self, parent=None, duration_ms: int | None = None):
        super().__init__(parent)
        self.duration_ms = integration_config.INPUT_DOT_MS if duration_ms is None else duration_ms
        self.setAttribute(Qt.WA_TransparentForMouseEvents, True)
        self.setAttribute(Qt.WA_TranslucentBackground, True)
        self.setFocusPolicy(Qt.NoFocus)
        self.resize(DOT_DIAMETER, DOT_DIAMETER)
        self._timer = QTimer(self)
        self._timer.setSingleShot(True)
        self._timer.timeout.connect(self.hide)
        self.shown_count = 0
        self.hide()

    def flash(self) -> None:
        """입력이 들어갈 때마다 부른다. 이미 보이면 시간을 처음부터 다시 잰다."""
        self.shown_count += 1
        parent = self.parentWidget()
        if parent is not None:
            self.move((parent.width() - self.width()) // 2, max(0, parent.height() - self.height() - 36))
        self.show()
        self.raise_()
        self._timer.start(self.duration_ms)

    def paintEvent(self, _event) -> None:  # noqa: N802
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)
        painter.setPen(Qt.NoPen)
        painter.setBrush(QColor(DOT_COLOR))
        painter.drawEllipse(QRectF(1, 1, self.width() - 2, self.height() - 2))
