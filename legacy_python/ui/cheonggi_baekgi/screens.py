"""지시키 누르기 화면: 시작/안내, 연습 확인, trial(마이크 아이콘만), 대기, 결과.

디자인 토큰·아이콘·블록 종료 화면·기분 묻기는 기존 모듈을 import해서 쓴다(수정 없음).
"""
from __future__ import annotations

from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import (
    QAbstractItemView,
    QGridLayout,
    QHeaderView,
    QLabel,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from ui.cheonggi_baekgi.input_capture import KeyCaptureWidget
from ui.typography import size_px
from ui.design_tokens import (
    COLOR_ACCENT_LISTEN,
    COLOR_ACCENT_SPEAK,
    COLOR_BODY_TEXT,
    COLOR_ICON_BG_TEAL,
    COLOR_TITLE_TEXT,
    pill_button_style,
)
from ui.icon_badge import IconBadge

from ui.wrap_label import WrapLabel  # noqa: E402


def _centered(parent: QWidget) -> QVBoxLayout:
    layout = QVBoxLayout(parent)
    layout.setAlignment(Qt.AlignCenter)
    layout.setSpacing(20)
    return layout


def _label(text: str, color: str, role: str, bold: bool = False) -> QLabel:
    label = WrapLabel(text)
    label.setAlignment(Qt.AlignHCenter)
    font = label.font()
    font.setPixelSize(size_px(role))
    font.setBold(bold)
    label.setFont(font)
    label.setStyleSheet(f"color: {color}; background: transparent;")
    return label


class StartScreen(QWidget):
    """시작 화면(받아 말하기와 같은 방식: 아이콘 + 제목 + 알약형 시작하기 버튼)."""

    start_clicked = pyqtSignal()

    def __init__(self, title: str, button_text: str, parent=None):
        super().__init__(parent)
        layout = _centered(self)
        layout.addWidget(IconBadge("headphone", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)
        layout.addWidget(_label(title, COLOR_TITLE_TEXT, "activity_name", bold=True))
        self.start_button = QPushButton(button_text)
        self.start_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.start_button.setCursor(Qt.PointingHandCursor)
        self.start_button.clicked.connect(self.start_clicked.emit)
        layout.addWidget(self.start_button, alignment=Qt.AlignHCenter)


class GuideScreen(QWidget):
    """안내 화면: 음성으로 들려주는 지시문을 글자로도 보여 준다(아이콘 + 안내 문장)."""

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = _centered(self)
        layout.addWidget(IconBadge("headphone", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)
        self.text_label = _label("", COLOR_BODY_TEXT, "instruction")
        layout.addWidget(self.text_label)

    def set_text(self, text: str) -> None:
        self.text_label.setText(text)


class TrialScreen(KeyCaptureWidget):
    """trial 화면: 정적 마이크 아이콘만(ITI에는 아이콘도 숨김). 키 입력을 직접 받는다."""

    def __init__(self, parent=None, **kwargs):
        super().__init__(parent, **kwargs)
        layout = _centered(self)
        self.icon = IconBadge("microphone", COLOR_ACCENT_SPEAK, "#FFFFFF")
        layout.addWidget(self.icon, alignment=Qt.AlignHCenter)
        self.icon.hide()

    def set_icon_visible(self, visible: bool) -> None:
        self.icon.setVisible(visible)


class PracticeFeedbackScreen(QWidget):
    """연습 직후 확인 화면(유일한 예외): 입력과 정답을 보여 준다."""

    def __init__(self, input_label: str, target_label: str, parent=None):
        super().__init__(parent)
        self._input_label, self._target_label = input_label, target_label
        layout = _centered(self)
        self.input_row = _label("", COLOR_TITLE_TEXT, "heading", bold=True)
        self.target_row = _label("", COLOR_BODY_TEXT, "heading", bold=True)
        layout.addWidget(self.input_row)
        layout.addWidget(self.target_row)

    def set_values(self, response_events: str, target_events: str) -> None:
        self.input_row.setText(f"{self._input_label}: {response_events or '-'}")
        self.target_row.setText(f"{self._target_label}: {target_events}")


_KEY_LABELS = {"F": "△ 세모", "J": "□ 네모", "SPACE": "Space", "ENTER": "Enter"}  # [v2] F → 세모(패드 5), J → 네모(패드 2)
_KEY_BOX_STYLE = "background: #FFFFFF; color: #2B2B2B; border: 2px solid #3D8B85; border-radius: 8px;"
_BLANK_BOX_STYLE = "background: transparent; color: #9C9184; border: 2px dashed #9C9184; border-radius: 8px;"
KEYS_PER_ROW = 7


def example_tokens(events: str, *, with_blanks: bool, ended_with_enter: bool) -> list[str]:
    """입력 문자열(F/J와 Space 표시 문자 "␣")을 키 모양 토큰 목록으로 바꾼다. with_blanks이면 비어 있는 지시 칸(누르지 않는 자리)을
    "BLANK" 토큰으로 넣는다(정답 줄). 끝에는 Enter를 붙인다(응답을 마치는 키)."""
    from activities.cheonggi_baekgi.items import SPACE

    tokens: list[str] = []
    for index, segment in enumerate(events.split(SPACE)):
        if index > 0:
            tokens.append("SPACE")
        if segment == "":
            if with_blanks:
                tokens.append("BLANK")
        else:
            tokens.extend(segment)
    if ended_with_enter:
        tokens.append("ENTER")
    return tokens


class KeyRow(QWidget):
    """키 모양(F, J, Space, Enter) 상자를 한 줄로 늘어놓는다. BLANK는 점선 상자(누르지 않는 자리). 길면 줄바꿈한다."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self._grid = QGridLayout(self)
        self._grid.setContentsMargins(0, 0, 0, 0)
        self._grid.setSpacing(6)
        self.boxes: list[QLabel] = []
        self.tokens: list[str] = []

    def set_tokens(self, tokens: list[str]) -> None:
        for box in self.boxes:
            self._grid.removeWidget(box)
            box.deleteLater()
        self.boxes, self.tokens = [], list(tokens)
        for number, token in enumerate(tokens):
            box = QLabel("" if token == "BLANK" else _KEY_LABELS.get(token, token))
            box.setAlignment(Qt.AlignCenter)
            font = box.font()
            font.setPixelSize(size_px("detail"))
            font.setBold(True)
            box.setFont(font)
            box.setStyleSheet(_BLANK_BOX_STYLE if token == "BLANK" else _KEY_BOX_STYLE)
            width = box.fontMetrics().horizontalAdvance("Enter") + 20 if token in ("SPACE", "ENTER") else max(44, box.fontMetrics().horizontalAdvance("W") + 24)
            box.setFixedSize(width if token != "BLANK" else 44, box.fontMetrics().height() + 14)
            self._grid.addWidget(box, number // KEYS_PER_ROW, number % KEYS_PER_ROW, alignment=Qt.AlignLeft)
            self.boxes.append(box)


class ExampleAnswerScreen(QWidget):
    """예제를 마친 뒤의 정답 화면(결과 비공개 규칙의 예외: 점수가 아니라 규칙을 익히는 단계). 정답 입력 순서와 내가 누른 순서를
    키 모양으로 나란히 보여 주고, 점선 상자는 "누르지 않는 자리"다. "계속하기"를 누르면 본 문제를 시작한다."""

    continue_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = _centered(self)
        layout.addWidget(_label("정답 확인", COLOR_TITLE_TEXT, "heading", bold=True))
        layout.addWidget(_label("정답 입력", COLOR_BODY_TEXT, "body"))
        self.target_row = KeyRow()
        layout.addWidget(self.target_row, alignment=Qt.AlignHCenter)
        layout.addWidget(_label("내가 누른 입력", COLOR_BODY_TEXT, "body"))
        self.response_row = KeyRow()
        layout.addWidget(self.response_row, alignment=Qt.AlignHCenter)
        self.empty_label = _label("누른 키가 없어요", COLOR_BODY_TEXT, "caption")
        self.empty_label.hide()
        layout.addWidget(self.empty_label)
        layout.addWidget(_label("점선 상자는 키를 누르지 않는 자리예요.", COLOR_BODY_TEXT, "caption"))
        self.continue_button = QPushButton("계속하기")
        self.continue_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.continue_button.setCursor(Qt.PointingHandCursor)
        self.continue_button.clicked.connect(self.continue_clicked.emit)
        layout.addWidget(self.continue_button, alignment=Qt.AlignHCenter)

    def set_values(self, response_events: str, target_events: str, ended_with_enter: bool) -> None:
        self.target_row.set_tokens(example_tokens(target_events, with_blanks=True, ended_with_enter=True))
        response = example_tokens(response_events, with_blanks=True, ended_with_enter=ended_with_enter)
        self.response_row.set_tokens(response)
        self.empty_label.setVisible(not response)


class WaitingScreen(QWidget):
    def __init__(self, text: str, parent=None):
        super().__init__(parent)
        _centered(self).addWidget(_label(text, COLOR_BODY_TEXT, "body"))


class ResultScreen(QWidget):
    """S9: 번호 / 입력 / 정답 / 정오(○×) 표와 정답 trial 수만. 연습·invalid trial 제외."""

    close_clicked = pyqtSignal()
    HEADERS = ["번호", "입력", "정답", "정오"]

    def __init__(self, title: str, parent=None):
        super().__init__(parent)
        layout = QVBoxLayout(self)
        layout.setSpacing(16)
        layout.addWidget(_label(title, COLOR_TITLE_TEXT, "title", bold=True))
        self.table = QTableWidget(0, len(self.HEADERS))
        self.table.setHorizontalHeaderLabels(self.HEADERS)
        self.table.setEditTriggers(QAbstractItemView.NoEditTriggers)
        self.table.setSelectionMode(QAbstractItemView.NoSelection)
        self.table.verticalHeader().hide()
        font = self.table.font()
        font.setPixelSize(size_px("detail"))
        self.table.setFont(font)
        header = self.table.horizontalHeader()
        header.setSectionResizeMode(QHeaderView.Stretch)
        layout.addWidget(self.table, 1)
        self.count_label = _label("", COLOR_BODY_TEXT, "body")
        self.count_label.setAlignment(Qt.AlignRight | Qt.AlignVCenter)
        layout.addWidget(self.count_label)
        close_button = QPushButton("마치기")
        close_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        close_button.setCursor(Qt.PointingHandCursor)
        close_button.clicked.connect(self.close_clicked.emit)
        layout.addWidget(close_button, alignment=Qt.AlignHCenter)

    def set_records(self, records) -> None:
        rows = [r for r in records if not r.is_practice and not r.invalid]
        self.table.setRowCount(len(rows))
        for index, record in enumerate(rows, start=1):
            values = (str(index), record.response_events, record.target_events, "○" if record.trial_accuracy else "×")
            for column, value in enumerate(values):
                item = QTableWidgetItem(value)
                item.setTextAlignment(Qt.AlignCenter)
                item.setFlags(item.flags() & ~Qt.ItemIsEditable)
                self.table.setItem(index - 1, column, item)
        correct = sum(1 for r in rows if r.trial_accuracy)
        self.count_label.setText(f"정답 {correct} / {len(rows)}")
        self.table.resizeRowsToContents()
