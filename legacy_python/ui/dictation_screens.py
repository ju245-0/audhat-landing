from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from ui.design_tokens import (
    COLOR_ACCENT_LISTEN,
    COLOR_ACCENT_SPEAK,
    COLOR_BODY_TEXT,
    COLOR_CAPTION_TEXT,
    COLOR_CARD_BACKGROUND,
    COLOR_ICON_BG_TEAL,
    COLOR_TITLE_TEXT,
    pill_button_style,
)
from ui.icon_badge import IconBadge
from ui.typography import font_for, set_font
from ui.typography import font_for, set_font
from ui.typography import font_for, set_font


from ui.wrap_label import WrapLabel  # noqa: E402


class _CenteredScreen(QWidget):
    """모든 화면이 공유하는 중앙 정렬 세로 레이아웃. 워드마크는 여기 포함하지 않는다
    (메인 윈도우 쪽에 고정 배치 - 화면이 바뀌어도 위치가 절대 움직이지 않게 하기 위함)."""

    def __init__(self, parent=None):
        super().__init__(parent)
        outer = QVBoxLayout(self)
        outer.addStretch(1)
        self.content_layout = QVBoxLayout()
        self.content_layout.setAlignment(Qt.AlignHCenter)
        self.content_layout.setSpacing(20)
        outer.addLayout(self.content_layout)
        outer.addStretch(1)

    def _label(self, text: str, color: str, role: str, bold: bool = False) -> QLabel:
        """role: 글씨 크기 역할 이름(ui/typography.py, 값은 config.UI_FONT)"""
        label = WrapLabel(text)
        label.setAlignment(Qt.AlignHCenter)
        set_font(label, role, bold)
        label.setStyleSheet(f"color: {color}; background: transparent;")
        return label

    def _pill_button(self, text: str, bg_color: str) -> QPushButton:
        button = QPushButton(text)
        button.setStyleSheet(pill_button_style(bg_color))
        button.setCursor(Qt.PointingHandCursor)
        return button


class StartScreen(_CenteredScreen):
    """3-1. 시작 대기 화면."""

    start_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)

        self.content_layout.addWidget(IconBadge("headphone", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)
        self.content_layout.addWidget(self._label("받아 말하기", COLOR_TITLE_TEXT, "activity_name", bold=True))

        from ui.dictation_session_worker import INTRO_ANNOUNCEMENT_TEXT
        from ui.instruction_text import instruction_label

        self.instruction_label = instruction_label(INTRO_ANNOUNCEMENT_TEXT)  # 시작 직후 음성으로 나오는 안내를 글자로도 보여 준다
        self.content_layout.addWidget(self.instruction_label, alignment=Qt.AlignHCenter)
        self.start_button = self._pill_button("시작하기", COLOR_ACCENT_LISTEN)
        self.start_button.clicked.connect(self.start_clicked.emit)
        self.content_layout.addWidget(self.start_button, alignment=Qt.AlignHCenter)

        self.caption_label = self._label("", COLOR_CAPTION_TEXT, "caption")
        self.content_layout.addWidget(self.caption_label)

    def set_session_info(self, total_sentences: int, estimated_minutes: int) -> None:
        self.caption_label.setText(f"오늘은 문장 {total_sentences}개 · 예상 시간 약 {estimated_minutes}분")


class ListeningScreen(_CenteredScreen):
    """3-2. 문장 듣기 중. 텍스트/카운터 없음(0번 원칙)."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.content_layout.addWidget(IconBadge("speaker", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)


class SpeakingScreen(_CenteredScreen):
    """3-3. 사용자 발화 중. 원 전체가 강조색으로 꽉 찬 배경 + 흰 마이크 아이콘."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.content_layout.addWidget(IconBadge("microphone", COLOR_ACCENT_SPEAK, "#FFFFFF"), alignment=Qt.AlignHCenter)


class BlockCheckpointScreen(_CenteredScreen):
    """3-4. 블록 완료 시점."""

    continue_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)

        self.content_layout.addWidget(IconBadge("check", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)
        # 블록 이후의 보상은 음성으로만 전달한다: 화면에는 글자를 두지 않는다(아이콘과 계속하기 버튼만).
        self.count_label = self._label("", COLOR_TITLE_TEXT, "big_number", bold=True)
        self.count_label.hide()

        self.continue_button = self._pill_button("계속하기", COLOR_ACCENT_LISTEN)
        self.continue_button.clicked.connect(self.continue_clicked.emit)
        self.content_layout.addWidget(self.continue_button, alignment=Qt.AlignHCenter)

    def set_progress(self, completed_blocks: int, total_blocks: int) -> None:
        self.progress = (completed_blocks, total_blocks)  # 값은 보관만 하고 화면에는 표시하지 않는다


class _SummaryCard(QWidget):
    def __init__(self, value_text: str, caption_text: str, parent=None):
        super().__init__(parent)
        self.setStyleSheet(f"background-color: {COLOR_CARD_BACKGROUND}; border-radius: 16px;")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)

        value_label = QLabel(value_text)
        value_label.setAlignment(Qt.AlignHCenter)
        font = value_label.font()
        value_label.setFont(font_for("heading", True, font))
        value_label.setMinimumHeight(value_label.fontMetrics().height() + 4)  # 화면 배율이 커도 숫자가 잘리지 않게
        value_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")

        caption_label = QLabel(caption_text)
        caption_label.setAlignment(Qt.AlignHCenter)
        caption_label.setMinimumHeight(caption_label.fontMetrics().height() + 4)
        caption_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent;")

        layout.addWidget(value_label)
        layout.addWidget(caption_label)


class CompleteScreen(_CenteredScreen):
    """3-5. 전체 세션 종료 요약. 여기서는 0번 원칙(시각 최소화)이 해제된다."""

    finish_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)

        self.content_layout.addWidget(IconBadge("check", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)
        self.content_layout.addWidget(self._label("오늘의 받아 말하기를 마쳤어요", COLOR_TITLE_TEXT, "title", bold=True))
        self.content_layout.addWidget(self._label("수고 많았어요", COLOR_BODY_TEXT, "body"))

        cards_row = QHBoxLayout()
        cards_row.setSpacing(16)
        self.completed_card = _SummaryCard("0/0", "완료한 문장")
        self.accuracy_card = _SummaryCard("0%", "정확도")
        cards_row.addWidget(self.completed_card)
        cards_row.addWidget(self.accuracy_card)
        self.content_layout.addLayout(cards_row)

        self.finish_button = self._pill_button("마치기", COLOR_ACCENT_LISTEN)
        self.finish_button.clicked.connect(self.finish_clicked.emit)
        self.content_layout.addWidget(self.finish_button, alignment=Qt.AlignHCenter)

    def set_summary(self, completed_trials: int, total_trials: int, accuracy_percent: float) -> None:
        self._replace_card(self.completed_card, f"{completed_trials}/{total_trials}", "완료한 문장")
        self._replace_card(self.accuracy_card, f"{accuracy_percent:.0f}%", "정확도")

    def _replace_card(self, card: _SummaryCard, value_text: str, caption_text: str) -> None:
        value_label, caption_label = card.findChildren(QLabel)
        value_label.setText(value_text)
        caption_label.setText(caption_text)
