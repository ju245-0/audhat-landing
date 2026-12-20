"""활동 지시문(처음에 음성으로 들려주는 안내)을 화면에도 글자로 표시하기 위한 공용 라벨."""
from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QLabel

from ui.typography import css
from ui.typography import css
from ui.typography import css
from ui.wrap_label import WrapLabel

def instruction_label(text: str, color: str = "#6B6459") -> QLabel:
    """음성으로 들려주는 활동 지시문을 화면에도 글자로 보여 주는 라벨."""
    label = WrapLabel(text)
    label.setAlignment(Qt.AlignHCenter)
    label.setWordWrap(True)
    label.setStyleSheet(f"color: {color}; background: transparent; {css('instruction')}")
    label.setMaximumWidth(420)
    return label
