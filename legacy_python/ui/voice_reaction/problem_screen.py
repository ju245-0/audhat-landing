from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_ICON_BG_TEAL, COLOR_TITLE_TEXT, pill_button_style
from ui.icon_badge import IconBadge
from ui.typography import font_for, size_px

TARGET_VOICE_CAPTION = "목표 목소리"
OTHER_VOICE_CAPTION = "비목표 목소리"


class ProblemScreen(QWidget):
    """O/X 정적 키 카드 + 중립 확인점 + (재생 중에만) 음성재생 아이콘.
    cue 단계에서만 '한 번 더 듣기'/'바로 시작' 버튼이 보인다. 문항 텍스트/진행률/점수 없음."""

    listen_again_clicked = pyqtSignal()
    start_now_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(24)

        self.icon_slot = QVBoxLayout()
        self.icon_slot.setAlignment(Qt.AlignHCenter)
        self.voice_icon = IconBadge("speaker", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN, diameter=80)
        self.voice_icon.hide()
        self.icon_slot.addWidget(self.voice_icon)
        outer.addLayout(self.icon_slot)

        cards_row = QHBoxLayout()
        cards_row.setSpacing(40)
        self.f_card = self._key_card("O")  # [v2] 패드 5 = O(목표 목소리)
        self.j_card = self._key_card("X")  # 패드 2 = X(다른 목소리)
        self.f_caption = self._caption(TARGET_VOICE_CAPTION)  # F 카드 아래: 목표 목소리로 바뀔 때 누르는 키
        self.j_caption = self._caption(OTHER_VOICE_CAPTION)  # J 카드 아래: 다른(비목표) 목소리로 바뀔 때 누르는 키
        for card, caption in ((self.f_card, self.f_caption), (self.j_card, self.j_caption)):
            column = QVBoxLayout()
            column.setSpacing(8)
            column.addWidget(card, alignment=Qt.AlignHCenter)
            column.addWidget(caption, alignment=Qt.AlignHCenter)
            cards_row.addLayout(column)
        for widget in (self.f_card, self.j_card, self.f_caption, self.j_caption):  # 숨겨도 자리는 그대로 두어 화면이 흔들리지 않게 한다
            policy = widget.sizePolicy()
            policy.setRetainSizeWhenHidden(True)
            widget.setSizePolicy(policy)
            widget.hide()  # F/J 표시는 제시문(대화)이 나오는 동안만 보인다
        outer.addLayout(cards_row)

        # 키 입력 확인 점(동그라미)은 삭제했다: 키보드로 입력하는 활동에는 입력 피드백을 화면에 두지 않는다.

        self.cue_buttons_row = QHBoxLayout()
        self.listen_again_button = QPushButton("한 번 더 듣기")
        self.listen_again_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.listen_again_button.setCursor(Qt.PointingHandCursor)
        self.listen_again_button.clicked.connect(self.listen_again_clicked.emit)

        self.start_now_button = QPushButton("바로 시작")
        self.start_now_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.start_now_button.setCursor(Qt.PointingHandCursor)
        self.start_now_button.clicked.connect(self.start_now_clicked.emit)

        self.cue_buttons_row.addWidget(self.listen_again_button)
        self.cue_buttons_row.addWidget(self.start_now_button)
        outer.addLayout(self.cue_buttons_row)
        self.set_cue_buttons_visible(False)

    @staticmethod
    def _caption(text: str) -> QLabel:
        """키 카드 아래 설명 글씨. 크기는 역할 체계(UI_FONT "body")를 따르고, 글자 폭에 맞춰 늘어나 잘리지 않는다."""
        label = QLabel(text)
        label.setAlignment(Qt.AlignCenter)
        label.setFont(font_for("body", base=label.font()))
        label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        label.setMinimumWidth(label.fontMetrics().horizontalAdvance(text) + 24)
        return label

    def _key_card(self, label: str) -> QWidget:
        card = QLabel(label)
        card.setAlignment(Qt.AlignCenter)
        font = card.font()
        font.setPixelSize(size_px("key_card"))
        font.setBold(True)
        card.setFont(font)
        side = max(90, card.fontMetrics().height() + 24)  # 화면 배율이 커도 글자가 카드 밖으로 잘리지 않게
        card.setFixedSize(side, side)
        card.setStyleSheet(
            f"background-color: {COLOR_ICON_BG_TEAL}; color: {COLOR_TITLE_TEXT}; border-radius: 12px;"
        )
        return card

    def set_cue_buttons_visible(self, visible: bool) -> None:
        self.listen_again_button.setVisible(visible)
        self.start_now_button.setVisible(visible)

    def set_key_cards_visible(self, visible: bool) -> None:
        for widget in (self.f_card, self.j_card, self.f_caption, self.j_caption):
            widget.setVisible(visible)

    def set_voice_playing(self, playing: bool) -> None:
        self.voice_icon.setVisible(playing)
