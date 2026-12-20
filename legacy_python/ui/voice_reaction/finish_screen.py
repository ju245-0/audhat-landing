from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from ui.typography import size_px
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_TITLE_TEXT, pill_button_style


class FinishScreen(QWidget):
    """단독 실행 종료 화면. 개발자용 결과 뷰어를 여는 버튼은 여기서만 제공한다."""

    open_viewer_clicked = pyqtSignal()
    close_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(20)

        title = QLabel("활동을 마쳤어요")
        title.setAlignment(Qt.AlignHCenter)
        font = title.font()
        font.setPixelSize(size_px("title"))
        font.setBold(True)
        title.setFont(font)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)

        subtitle = QLabel("수고 많았어요")
        subtitle.setAlignment(Qt.AlignHCenter)
        subtitle.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        outer.addWidget(subtitle)

        row = QHBoxLayout()
        viewer_button = QPushButton("결과 뷰어 열기")
        viewer_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        viewer_button.clicked.connect(self.open_viewer_clicked.emit)
        close_button = QPushButton("닫기")
        close_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        close_button.clicked.connect(self.close_clicked.emit)
        row.addWidget(viewer_button)
        row.addWidget(close_button)
        outer.addLayout(row)
