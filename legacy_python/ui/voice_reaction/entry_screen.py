from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QLabel, QPushButton, QVBoxLayout, QWidget

from ui.design_tokens import COLOR_TITLE_TEXT
from ui.typography import size_px


class EntryScreen(QWidget):
    start_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QVBoxLayout(self)
        layout.setAlignment(Qt.AlignCenter)

        title = QLabel("목소리 반응하기")
        title.setAlignment(Qt.AlignHCenter)
        font = title.font()
        font.setPixelSize(size_px("activity_name"))
        font.setBold(True)
        title.setFont(font)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        layout.addWidget(title)

        from activities.voice_reaction.config import GUIDE_TEXT
        from ui.instruction_text import instruction_label

        self.instruction_label = instruction_label(GUIDE_TEXT)  # 시작 직후 음성으로 나오는 안내를 글자로도 보여 준다
        layout.addWidget(self.instruction_label, alignment=Qt.AlignHCenter)
        self.start_button = QPushButton("오늘 활동 시작")
        self.start_button.clicked.connect(self.start_clicked)
        layout.addWidget(self.start_button, alignment=Qt.AlignHCenter)
