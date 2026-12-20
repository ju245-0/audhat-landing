"""하루 흐름의 공통 화면: 활동 시작, 안내문, 블록 종료, 참여도 평가, 오늘의 활동 평가, 결과 확인 대기.

스타일은 기존 디자인(베이지 배경, 청록색 둥근 버튼, 연한 원형 아이콘 배경)을 그대로 쓴다.
점수·정답 여부·결과는 이 화면들 어디에도 넣지 않는다(2-6).
"""
from __future__ import annotations

from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QPlainTextEdit, QPushButton, QVBoxLayout, QWidget

from ui.daily_flow.mood_icon import MoodIcon
from ui.design_tokens import (
    COLOR_ACCENT_LISTEN,
    COLOR_BODY_TEXT,
    COLOR_CAPTION_TEXT,
    COLOR_ICON_BG_TEAL,
    COLOR_TITLE_TEXT,
)
from ui.dictation_screens import _CenteredScreen
from ui.icon_badge import IconBadge
from ui.instruction_text import instruction_label
from ui.screen_scale import rescale_screen
from ui.typography import css
from ui.typography import css
from ui.typography import css

PARTICIPATION_COLOR = "#F5C84C"  # 선택한 얼굴만 노란색
PARTICIPATION_QUESTION = "이번 활동에 얼마나 적극적으로 참여했나요?"
PARTICIPATION_FACES = (  # (점수, 표정, 이름) 왼쪽 = 전혀 참여하지 않았어요 -> 오른쪽 = 매우 적극적으로 참여했어요
    (1, "very_tired", "전혀 참여하지 않았어요"),
    (2, "tired", "조금 참여했어요"),
    (3, "neutral", "보통이에요"),
    (4, "ok", "적극적으로 참여했어요"),
    (5, "good", "매우 적극적으로 참여했어요"),
)
ACTIVITY_ICONS = {  # 활동별 아이콘(기존 IconBadge 종류만 사용)
    "dictation": "headphone", "recall_answer": "speaker", "cheonggi_baekgi": "headphone",
    "voice_response": "speaker", "song_word": "speaker",
    "cheongbaek_flags": "headphone", "shape_direction_switch": "headphone", "listening_in_noise": "speaker",
}


def estimate_minutes(seconds: float | None) -> int:
    """예상 시간(분): 올림, 최소 1분."""
    if not seconds:
        return 1
    return max(1, int(-(-seconds // 60)))


def overview_text(blocks: int, seconds: float | None) -> str:
    return f"오늘은 블록 {blocks}개 · 예상 시간 약 {estimate_minutes(seconds)}분"


class ActivityStartScreen(_CenteredScreen):
    """2-1. 활동 시작 화면. 음성은 재생하지 않는다."""

    start_clicked = pyqtSignal()
    counselor_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.icon = IconBadge("headphone", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN)
        self.content_layout.addWidget(self.icon, alignment=Qt.AlignHCenter)
        self.title_label = self._label("", COLOR_TITLE_TEXT, "activity_name", bold=True)
        self.content_layout.addWidget(self.title_label)
        self.start_button = self._pill_button("시작하기", COLOR_ACCENT_LISTEN)
        self.start_button.clicked.connect(self.start_clicked.emit)
        self.content_layout.addWidget(self.start_button, alignment=Qt.AlignHCenter)
        self.overview_label = self._label("", COLOR_CAPTION_TEXT, "caption")
        self.content_layout.addWidget(self.overview_label)
        self.device_label = self._label("", COLOR_CAPTION_TEXT, "caption")  # 입력 장치(패드 활동은 현재 활동의 기호로 키 안내)
        self.content_layout.addWidget(self.device_label)
        self.numlock_label = self._label("", COLOR_CAPTION_TEXT, "caption", bold=True)  # Num Lock이 꺼져 있을 때만 보인다
        self.numlock_label.setVisible(False)
        self.content_layout.addWidget(self.numlock_label)
        # 지난 세션 상담가 모드로 보기: 테스트 모드에서만 보인다
        self.counselor_link = QPushButton("지난 세션 상담가 모드로 보기")
        self.counselor_link.setFlat(True)
        self.counselor_link.setCursor(Qt.PointingHandCursor)
        self.counselor_link.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; border: none; "
                                          f"text-decoration: underline; {css('caption')}")
        self.counselor_link.clicked.connect(self.counselor_clicked.emit)
        self.counselor_link.setVisible(False)
        self.content_layout.addWidget(self.counselor_link, alignment=Qt.AlignHCenter)
        rescale_screen(self, "activity_start")  # config.SCREEN_SCALE["activity_start"]

    def configure(self, activity_id: str, display_name: str, blocks: int, seconds: float | None,
                  show_counselor_link: bool = False, device_text: str = "", numlock_warning: str = "") -> None:
        self.icon.set_icon_type(ACTIVITY_ICONS.get(activity_id, "headphone"))  # 스피커 모양이면 크기도 함께 바뀐다
        self.title_label.setText(display_name)
        self.overview_label.setText(overview_text(blocks, seconds))
        self.counselor_link.setVisible(show_counselor_link)
        self.device_label.setText(device_text)
        self.device_label.setVisible(bool(device_text))
        self.numlock_label.setText(numlock_warning)
        self.numlock_label.setVisible(bool(numlock_warning))
        self.start_button.setEnabled(True)


class InstructionScreen(_CenteredScreen):
    """2-2. 시작하기를 누른 뒤: 활동 안내문을 글자로 보여 주는 동안 같은 문장을 음성으로 읽는다."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.title_label = self._label("", COLOR_TITLE_TEXT, "title", bold=True)
        self.content_layout.addWidget(self.title_label)
        self.text_label = instruction_label("", color=COLOR_BODY_TEXT)
        self.content_layout.addWidget(self.text_label, alignment=Qt.AlignHCenter)

    def configure(self, display_name: str, text: str) -> None:
        self.title_label.setText(display_name)
        self.text_label.setText(text)


class BlockEndScreen(_CenteredScreen):
    """2-3. 블록 종료: 체크 아이콘, "M / N", "블록을 마쳤어요", 계속하기. 보상 메시지는 음성으로만 나가고 화면에는 없다."""

    continue_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.content_layout.addWidget(IconBadge("check", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)
        self.count_label = self._label("", COLOR_TITLE_TEXT, "big_number", bold=True)
        self.content_layout.addWidget(self.count_label)
        self.message_label = self._label("블록을 마쳤어요", COLOR_BODY_TEXT, "body")
        self.content_layout.addWidget(self.message_label)
        self.continue_button = self._pill_button("계속하기", COLOR_ACCENT_LISTEN)
        self.continue_button.clicked.connect(self.continue_clicked.emit)
        self.content_layout.addWidget(self.continue_button, alignment=Qt.AlignHCenter)
        rescale_screen(self, "block_end")  # config.SCREEN_SCALE["block_end"]

    def configure(self, completed: int, total: int) -> None:
        self.count_label.setText(f"{completed} / {total}")


class _Face(QWidget):
    def __init__(self, value: int, mood: str, name: str, on_click, parent=None):
        super().__init__(parent)
        self.value = value
        self.selected = False
        self._on_click = on_click
        self.setCursor(Qt.PointingHandCursor)
        box = QVBoxLayout(self)
        box.setContentsMargins(2, 2, 2, 2)
        self.icon = MoodIcon(mood, diameter=64)
        box.addWidget(self.icon, alignment=Qt.AlignHCenter)
        self.name_label = QLabel(name)
        self.name_label.setAlignment(Qt.AlignHCenter)
        self.name_label.setWordWrap(True)
        self.name_label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent; {css('small')}")
        box.addWidget(self.name_label)

    def set_selected(self, selected: bool) -> None:
        self.selected = selected
        self.icon.set_bg_color(PARTICIPATION_COLOR if selected else COLOR_ICON_BG_TEAL)

    def mousePressEvent(self, event) -> None:  # noqa: N802
        self._on_click(self.value)
        super().mousePressEvent(event)


class ParticipationScreen(_CenteredScreen):
    """2-5. 활동 참여도 평가(얼마나 적극적으로 참여했는가). 선택한 얼굴만 노란색, 선택 전에는 "다음"이 비활성이다.
    예전 "흥미도 평가"(얼마나 재미있었나)를 바꾼 화면이다. 얼굴 그림·선택 표시·다음 버튼 동작은 그대로다."""

    submitted = pyqtSignal(int)

    def __init__(self, parent=None):
        super().__init__(parent)
        self._selected: int | None = None
        self.title_label = self._label("", COLOR_TITLE_TEXT, "heading", bold=True)
        self.content_layout.addWidget(self.title_label)
        self.content_layout.addWidget(self._label(PARTICIPATION_QUESTION, COLOR_BODY_TEXT, "body"))
        row = QHBoxLayout()
        row.setSpacing(6)
        self.faces: dict[int, _Face] = {}
        for value, mood, name in PARTICIPATION_FACES:
            face = _Face(value, mood, name, self.select)
            face.set_selected(False)
            self.faces[value] = face
            row.addWidget(face)
        self.content_layout.addLayout(row)
        self.next_button = self._pill_button("다음", COLOR_ACCENT_LISTEN)
        self.next_button.setEnabled(False)
        self.next_button.clicked.connect(self._on_next)
        self.content_layout.addWidget(self.next_button, alignment=Qt.AlignHCenter)

    @property
    def selected(self) -> int | None:
        return self._selected

    def configure(self, display_name: str) -> None:
        self.title_label.setText(f"{display_name} 활동 참여도 평가")
        self._selected = None
        self.next_button.setEnabled(False)
        for face in self.faces.values():
            face.set_selected(False)

    def select(self, value: int) -> None:
        self._selected = value
        for v, face in self.faces.items():
            face.set_selected(v == value)
        self.next_button.setEnabled(True)

    def _on_next(self) -> None:
        if self._selected is not None:
            self.submitted.emit(self._selected)


class DailyEvaluationScreen(_CenteredScreen):
    """2-7. 오늘의 활동 평가하기: 오늘 자신의 활동을 자유롭게 적는다."""

    submitted = pyqtSignal(str)

    def __init__(self, parent=None):
        super().__init__(parent)
        self.content_layout.addWidget(self._label("오늘의 활동 평가하기", COLOR_TITLE_TEXT, "title", bold=True))
        self.content_layout.addWidget(self._label("오늘 한 활동을 자유롭게 적어 주세요.", COLOR_BODY_TEXT, "body"))
        self.text_edit = QPlainTextEdit()
        self.text_edit.setFixedSize(340, 180)
        self.text_edit.setPlaceholderText("여기에 적어 주세요")
        self.content_layout.addWidget(self.text_edit, alignment=Qt.AlignHCenter)
        self.submit_button = self._pill_button("제출", COLOR_ACCENT_LISTEN)
        self.submit_button.clicked.connect(lambda: self.submitted.emit(self.text_edit.toPlainText().strip()))
        self.content_layout.addWidget(self.submit_button, alignment=Qt.AlignHCenter)

    def reset(self) -> None:
        self.text_edit.clear()


class ResultsReadyScreen(_CenteredScreen):
    """모든 활동을 마친 뒤: 결과 확인하기 버튼 하나만 있다. 이 버튼을 눌러야 결과가 열린다."""

    confirmed = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.content_layout.addWidget(IconBadge("check", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)
        self.content_layout.addWidget(self._label("오늘의 활동을 모두 마쳤어요", COLOR_TITLE_TEXT, "title", bold=True))
        self.results_button = self._pill_button("결과 확인하기", COLOR_ACCENT_LISTEN)
        self.results_button.clicked.connect(self.confirmed.emit)
        self.content_layout.addWidget(self.results_button, alignment=Qt.AlignHCenter)
