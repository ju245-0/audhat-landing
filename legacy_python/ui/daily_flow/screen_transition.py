from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QLabel, QPushButton, QVBoxLayout, QWidget

from ui.typography import size_px
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_ICON_BG_TEAL, COLOR_TITLE_TEXT, pill_button_style
from ui.icon_badge import IconBadge


class TransitionScreen(QWidget):
    """3-4. 전환 안내. 결과 정보는 절대 포함하지 않는다."""

    next_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(20)

        outer.addWidget(IconBadge("check", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)

        title = QLabel("오늘 활동을 모두 마쳤어요!")
        title.setAlignment(Qt.AlignHCenter)
        font = title.font()
        font.setPixelSize(size_px("heading"))
        font.setBold(True)
        title.setFont(font)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)

        subtitle = QLabel("이제 오늘 하루를 돌아볼까요?")
        subtitle.setAlignment(Qt.AlignHCenter)
        subtitle.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        outer.addWidget(subtitle)

        next_button = QPushButton("다음")
        next_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        next_button.setCursor(Qt.PointingHandCursor)
        next_button.clicked.connect(self.next_clicked.emit)
        outer.addWidget(next_button, alignment=Qt.AlignHCenter)
