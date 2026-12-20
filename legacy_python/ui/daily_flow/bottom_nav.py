from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QPushButton, QWidget

from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_CAPTION_TEXT
from ui.typography import css

TABS = [("home", "홈"), ("today", "오늘의 활동"), ("records", "내 기록")]


class BottomNav(QWidget):
    """홈/오늘의활동/내기록 3탭 고정 내비게이션."""

    tab_selected = pyqtSignal(str)  # tab id

    def __init__(self, parent=None):
        super().__init__(parent)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(0, 8, 0, 0)

        self._buttons: dict[str, QPushButton] = {}
        for tab_id, label in TABS:
            button = QPushButton(label)
            button.setCheckable(True)
            button.setCursor(Qt.PointingHandCursor)
            button.setFlat(True)
            button.clicked.connect(self._make_click_handler(tab_id))
            layout.addWidget(button)
            self._buttons[tab_id] = button

        self.set_active("home")

    def _make_click_handler(self, tab_id: str):
        def handler() -> None:
            self.set_active(tab_id)
            self.tab_selected.emit(tab_id)

        return handler

    def set_active(self, tab_id: str) -> None:
        for tid, button in self._buttons.items():
            is_active = tid == tab_id
            button.setChecked(is_active)
            color = COLOR_ACCENT_LISTEN if is_active else COLOR_CAPTION_TEXT
            weight = "bold" if is_active else "normal"
            button.setStyleSheet(f"QPushButton {{ background: transparent; border: none; color: {color}; font-weight: {weight}; {css('button')} }}")
