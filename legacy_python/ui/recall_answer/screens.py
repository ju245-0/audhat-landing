import math
import time
from typing import Callable

from PyQt5.QtCore import Qt, QTimer, pyqtSignal
from PyQt5.QtGui import QFont
from PyQt5.QtWidgets import (
    QAbstractItemView,
    QHeaderView,
    QLabel,
    QProgressBar,
    QPushButton,
    QScrollArea,
    QStackedWidget,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from activities.recall_answer.clock import monotonic_seconds
from activities.recall_answer.config import ANSWER_WINDOW_S
from activities.recall_answer.input_capture import AnswerInput
from ui.design_tokens import (
    COLOR_ACCENT_LISTEN,
    COLOR_BODY_TEXT,
    COLOR_CAPTION_TEXT,
    COLOR_ICON_BG_TEAL,
    COLOR_TITLE_TEXT,
    pill_button_style,
)
from ui.icon_badge import IconBadge
from ui.typography import size_px


class RecallAnswerScreen(QWidget):
    response_submitted = pyqtSignal(object)

    def __init__(self, parent=None, *, clock: Callable[[], float] = monotonic_seconds):
        super().__init__(parent)
        self._clock = clock
        self._deadline_ms: float | None = None
        self._window_start_ms: float | None = None

        self.stack = QStackedWidget(self)
        layout = QVBoxLayout(self)
        layout.addWidget(self.stack)

        self.playback_page = QWidget()
        playback_layout = QVBoxLayout(self.playback_page)
        playback_layout.setAlignment(Qt.AlignCenter)
        self.audio_icon = IconBadge("speaker", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN)
        playback_layout.addWidget(self.audio_icon, alignment=Qt.AlignHCenter)
        self.stack.addWidget(self.playback_page)

        self.answer_page = QWidget()
        answer_layout = QVBoxLayout(self.answer_page)
        answer_layout.setAlignment(Qt.AlignCenter)
        answer_layout.setSpacing(20)
        self.answer_input = AnswerInput(answer_window_s=ANSWER_WINDOW_S, clock=clock)
        self.answer_input.setMinimumWidth(320)
        input_font = QFont(self.answer_input.font())
        input_font.setPixelSize(size_px("input"))
        self.answer_input.setFont(input_font)
        self.answer_input.setMinimumHeight(56)
        self.answer_input.setStyleSheet(
            f"QLineEdit {{ background: #FFFFFF; color: {COLOR_TITLE_TEXT}; border: 2px solid #CFC8BC;"
            " border-radius: 16px; padding: 8px 16px; }"
            f"QLineEdit:focus {{ border: 2px solid {COLOR_ACCENT_LISTEN}; }}"
            "QLineEdit:disabled { background: #F5F3EF; }"
        )
        self.playbar = QProgressBar()
        self.playbar.setRange(0, 1000)
        self.playbar.setValue(1000)
        self.playbar.setTextVisible(False)
        self.playbar.setFixedHeight(12)
        self.playbar.setStyleSheet(
            "QProgressBar { border: 0; background: #E9F1EF; border-radius: 3px; }"
            "QProgressBar::chunk { background: #3D8B85; border-radius: 3px; }"
        )
        answer_layout.addWidget(self.answer_input)
        answer_layout.addWidget(self.playbar)
        self.stack.addWidget(self.answer_page)

        self.block_complete_page = QWidget()
        block_layout = QVBoxLayout(self.block_complete_page)
        block_layout.setAlignment(Qt.AlignCenter)
        # 블록 완료는 음성(보상 문구 포함)으로만 전달한다. 화면에는 글자를 두지 않는다.
        block_layout.addWidget(
            IconBadge("check", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter
        )
        self.stack.addWidget(self.block_complete_page)

        self.error_page = QWidget()
        error_layout = QVBoxLayout(self.error_page)
        error_layout.setAlignment(Qt.AlignCenter)
        self.error_label = QLabel("활동을 시작할 수 없습니다.")
        self.error_label.setAlignment(Qt.AlignCenter)
        self.error_label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        error_layout.addWidget(self.error_label)
        self.stack.addWidget(self.error_page)

        self._playbar_timer = QTimer(self)
        self._playbar_timer.setInterval(50)
        self._playbar_timer.timeout.connect(self._update_playbar)
        self.answer_input.window_started.connect(self._on_answer_window_started)
        self.answer_input.response_submitted.connect(self._on_response_submitted)
        self.stack.setCurrentWidget(self.playback_page)

    def show_content_playback(self) -> None:
        self._playbar_timer.stop()
        self.stack.setCurrentWidget(self.playback_page)

    def begin_answer_window(self, t0_ms: float) -> None:
        self.stack.setCurrentWidget(self.answer_page)
        self.answer_input.activate_response_window(t0_ms)

    def cancel_answer_window(self) -> None:
        """일시정지·Skip: 답 입력 창을 응답 없이 닫는다."""
        self._playbar_timer.stop()
        self.answer_input.cancel_window()
        self.stack.setCurrentWidget(self.playback_page)

    def show_block_complete(self) -> None:
        self._playbar_timer.stop()
        self.stack.setCurrentWidget(self.block_complete_page)

    def show_error(self, _message: str = "") -> None:
        self._playbar_timer.stop()
        self.stack.setCurrentWidget(self.error_page)

    def _on_answer_window_started(self, t0_ms: float, deadline_ms: float) -> None:
        self._window_start_ms = t0_ms
        self._deadline_ms = deadline_ms
        self.playbar.setValue(1000)
        self._playbar_timer.start()
        self._update_playbar()

    def _on_response_submitted(self, response: object) -> None:
        self._playbar_timer.stop()
        self.response_submitted.emit(response)

    def _update_playbar(self) -> None:
        if self._window_start_ms is None or self._deadline_ms is None:
            return
        duration = self._deadline_ms - self._window_start_ms
        remaining = max(0.0, self._deadline_ms - self._clock() * 1000)
        self.playbar.setValue(max(0, min(1000, math.ceil(remaining / duration * 1000))))
        if remaining == 0:
            self._playbar_timer.stop()


class FinalResultScreen(QWidget):
    close_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QVBoxLayout(self)
        layout.setSpacing(16)
        self.title_label = QLabel("기억하고 답변하기 결과")
        self.title_label.setAlignment(Qt.AlignCenter)
        title_font = self.title_label.font()
        title_font.setPixelSize(size_px("title"))
        title_font.setBold(True)
        self.title_label.setFont(title_font)
        self.title_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        layout.addWidget(self.title_label)

        self.result_table = QTableWidget(0, 4)
        self.result_table.setHorizontalHeaderLabels(["질문", "입력", "정답", "점수"])
        self.result_table.setEditTriggers(QAbstractItemView.NoEditTriggers)
        self.result_table.setSelectionMode(QAbstractItemView.NoSelection)
        self.result_table.setWordWrap(True)
        table_font = self.result_table.font()
        table_font.setPixelSize(size_px("detail"))
        self.result_table.setFont(table_font)
        self.result_table.verticalHeader().hide()
        header = self.result_table.horizontalHeader()
        header.setSectionResizeMode(0, QHeaderView.Stretch)
        header.setSectionResizeMode(1, QHeaderView.Stretch)
        header.setSectionResizeMode(2, QHeaderView.Stretch)
        header.setSectionResizeMode(3, QHeaderView.ResizeToContents)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setWidget(self.result_table)
        layout.addWidget(scroll, 1)

        self.total_label = QLabel("")
        self.total_label.setAlignment(Qt.AlignRight | Qt.AlignVCenter)
        total_font = self.total_label.font()
        total_font.setPixelSize(size_px("body"))
        self.total_label.setFont(total_font)
        self.total_label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        layout.addWidget(self.total_label)

        close_button = QPushButton("마치기")
        close_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        close_button.setCursor(Qt.PointingHandCursor)
        close_button.clicked.connect(self.close_clicked.emit)
        layout.addWidget(close_button, alignment=Qt.AlignHCenter)

    def set_results(self, rows: list[tuple[str, str, str, float]]) -> None:
        self.result_table.setRowCount(len(rows))
        total_score = 0.0
        for row_index, (question, response, canonical_answer, score) in enumerate(rows):
            for column, value in enumerate((question, response, canonical_answer, f"{score:g}")):
                item = QTableWidgetItem(value)
                item.setFlags(item.flags() & ~Qt.ItemIsEditable)
                self.result_table.setItem(row_index, column, item)
            total_score += score
        self.total_label.setText(f"총점: {total_score:g} / {len(rows):g}")
        self.result_table.resizeRowsToContents()
