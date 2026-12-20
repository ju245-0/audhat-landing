from typing import Callable, Optional

from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QButtonGroup, QHBoxLayout, QLabel, QListWidget, QListWidgetItem, QPushButton, QVBoxLayout, QWidget

from core.daily.daily_aggregates import accuracy_trend, participation_days_in_period
from ui.counselor_design_tokens import configure_matplotlib_for_korean
from ui.daily_flow.bottom_nav import BottomNav
from ui.typography import css, set_font
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT

_PERIOD_LABELS = [("week", "이번 주"), ("month", "이번 달")]


class MyRecordsScreen(QWidget):
    """3-8. 내 기록. 정확도 추이는 여기서만 보여준다."""

    def __init__(self, parent=None):
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.user_id: str | None = None
        self.hidden_date: Optional[Callable[[], Optional[str]]] = None  # 참여 평가 대기 중인 세션의 날짜. 과거 날짜는 항상 보여 준다
        self._period = "week"

        outer = QVBoxLayout(self)
        outer.setContentsMargins(24, 24, 24, 12)
        outer.setSpacing(12)

        title = QLabel("내 기록")
        set_font(title, "title", True)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)

        toggle_row = QHBoxLayout()
        self._period_group = QButtonGroup(self)
        for period_id, label in _PERIOD_LABELS:
            button = QPushButton(label)
            button.setCheckable(True)
            button.setChecked(period_id == "week")
            button.clicked.connect(self._make_period_handler(period_id))
            toggle_row.addWidget(button)
            self._period_group.addButton(button)
        outer.addLayout(toggle_row)

        self.canvas = FigureCanvasQTAgg(Figure(figsize=(5, 2.5)))
        outer.addWidget(self.canvas)

        participation_label = QLabel("참여 기록")
        participation_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('caption')}")
        outer.addWidget(participation_label)

        self.participation_list = QListWidget()
        outer.addWidget(self.participation_list, stretch=1)

        self.bottom_nav = BottomNav()
        self.bottom_nav.set_active("records")
        outer.addWidget(self.bottom_nav)

    def _make_period_handler(self, period_id: str):
        def handler() -> None:
            self._period = period_id
            self.refresh()

        return handler

    def set_user(self, user_id: str) -> None:
        self.user_id = user_id
        self.refresh()

    def refresh(self) -> None:
        if not self.user_id:
            return

        hidden = self.hidden_date() if self.hidden_date else None
        points = accuracy_trend(self.user_id, self._period)
        if hidden is not None:  # 평가 대기 중인 날짜의 점수만 가린다(그 전 날짜는 그대로)
            points = [p for p in points if p.session_date.isoformat() != hidden]
        self.canvas.figure.clear()
        ax = self.canvas.figure.add_subplot(111)
        if points:
            xs = [p.session_date.strftime("%m/%d") for p in points]
            ys = [p.accuracy * 100 for p in points]
            ax.plot(xs, ys, marker="o", color=COLOR_ACCENT_LISTEN)
        ax.set_ylabel("정확도(%)")
        ax.set_ylim(0, 105)
        self.canvas.figure.tight_layout()
        self.canvas.draw()

        self.participation_list.clear()
        for day, participated in reversed(participation_days_in_period(self.user_id, self._period)):
            status = "참여" if participated else "쉼"
            item = QListWidgetItem(f"{day.strftime('%Y-%m-%d (%a)')} · {status}")
            self.participation_list.addItem(item)
