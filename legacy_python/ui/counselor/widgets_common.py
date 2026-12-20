from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QVBoxLayout, QWidget

from report.interpretation_guard import FIXED_DISCLAIMER, VOICE_DATA_POLICY_NOTICE
from ui.typography import css, size_px
from ui.counselor_design_tokens import (
    COLOR_BODY_TEXT,
    COLOR_CAPTION_TEXT,
    COLOR_CARD_BACKGROUND,
    COLOR_REFERENCE_CARD_BACKGROUND,
    COLOR_TITLE_TEXT,
    ERROR_TYPE_COLORS,
    ERROR_TYPE_LABELS_KO,
)


class MetricCard(QWidget):
    """수치 카드. is_reference=True면 '점수 아님' 참고 지표용 옅은 배경을 쓴다."""

    def __init__(self, value_text: str, caption_text: str, is_reference: bool = False, parent=None):
        super().__init__(parent)
        bg = COLOR_REFERENCE_CARD_BACKGROUND if is_reference else COLOR_CARD_BACKGROUND
        self.setStyleSheet(f"background-color: {bg}; border-radius: 10px;")

        layout = QVBoxLayout(self)
        layout.setContentsMargins(16, 14, 16, 14)

        self.value_label = QLabel(value_text)
        font = self.value_label.font()
        font.setPixelSize(size_px("heading"))
        font.setBold(True)
        self.value_label.setFont(font)
        self.value_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")

        caption_text_full = f"○ {caption_text}" if is_reference else caption_text
        self.caption_label = QLabel(caption_text_full)
        self.caption_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('caption')}")
        self.caption_label.setWordWrap(True)

        layout.addWidget(self.value_label)
        layout.addWidget(self.caption_label)

    def set_value(self, value_text: str) -> None:
        self.value_label.setText(value_text)


class ErrorTypeLegend(QWidget):
    """오류 유형 색상 범례. 문항 상세/오류 분석 화면 하단에 고정 표시."""

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(0, 8, 0, 0)
        layout.setSpacing(12)

        for key, label in ERROR_TYPE_LABELS_KO.items():
            colors = ERROR_TYPE_COLORS[key]
            chip = QLabel(f" {label} ")
            chip.setStyleSheet(
                f"background-color: {colors['bg']}; color: {colors['text']}; "
                f"border-radius: 8px; padding: 2px 8px; {css('small')}"
            )
            layout.addWidget(chip)
        layout.addStretch(1)


class WordChip(QLabel):
    """원문/응답 단어 1개를 오류 유형 색으로 칠한 칩."""

    def __init__(self, text: str, error_type_key: str = "correct", parent=None):
        super().__init__(text, parent)
        colors = ERROR_TYPE_COLORS.get(error_type_key, ERROR_TYPE_COLORS["correct"])
        self.setStyleSheet(
            f"background-color: {colors['bg']}; color: {colors['text']}; "
            f"border-radius: 8px; padding: 4px 10px; {css('detail')}"
        )


class DisclaimerBanner(QLabel):
    """스펙 0번의 고정 면책 문구. 절대 수정하지 않는다."""

    def __init__(self, parent=None):
        super().__init__(FIXED_DISCLAIMER, parent)
        self.setWordWrap(True)
        self.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('small')} padding-top: 12px;")


class VoiceDataPolicyBanner(QLabel):
    def __init__(self, parent=None):
        super().__init__(VOICE_DATA_POLICY_NOTICE, parent)
        self.setWordWrap(True)
        self.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('small')} padding-top: 8px;")


class SectionTitle(QLabel):
    def __init__(self, text: str, parent=None):
        super().__init__(text, parent)
        font = self.font()
        font.setPixelSize(size_px("body"))
        font.setBold(True)
        self.setFont(font)
        self.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")


class CaptionLabel(QLabel):
    def __init__(self, text: str, parent=None):
        super().__init__(text, parent)
        self.setWordWrap(True)
        self.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent; {css('caption')}")
