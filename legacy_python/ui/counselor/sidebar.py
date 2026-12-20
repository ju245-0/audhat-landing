from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QLabel, QListWidget, QListWidgetItem, QVBoxLayout, QWidget

from ui.typography import css
from ui.counselor_design_tokens import COLOR_ACCENT, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT

from ui.counselor.labels import DISABLED_ITEM_LABEL, NAV_ITEMS  # noqa: E402  (이름은 labels.py 한 곳에서 관리)


class CounselorSidebar(QWidget):
    """좌측 고정 사이드바. 콘텐츠 영역만 전환되고 사이드바 자체는 항상 고정."""

    navigate = pyqtSignal(int)  # NAV_ITEMS 인덱스

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setFixedWidth(230)
        self.setStyleSheet("background-color: #FFFFFF;")

        layout = QVBoxLayout(self)
        layout.setContentsMargins(20, 20, 12, 20)

        wordmark = QLabel("AUDHAT")
        wordmark.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; {css('instruction', True)} background: transparent;")
        mode_label = QLabel("상담가 모드")
        mode_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; {css('caption')} background: transparent;")
        layout.addWidget(wordmark)
        layout.addWidget(mode_label)
        layout.addSpacing(16)

        self.list_widget = QListWidget()
        self.list_widget.setStyleSheet(
            f"""
            QListWidget {{ border: none; background: transparent; {css('detail')} }}
            QListWidget::item {{ padding: 10px 8px; border-radius: 6px; color: {COLOR_TITLE_TEXT}; }}
            QListWidget::item:selected {{ background-color: {COLOR_ACCENT}; color: white; }}
            """
        )
        for label in NAV_ITEMS:
            self.list_widget.addItem(QListWidgetItem(label))

        disabled_item = QListWidgetItem(DISABLED_ITEM_LABEL)
        disabled_item.setFlags(Qt.NoItemFlags)
        disabled_item.setForeground(Qt.gray)
        self.list_widget.addItem(disabled_item)

        self.list_widget.setCurrentRow(0)
        self.list_widget.currentRowChanged.connect(self._on_row_changed)
        layout.addWidget(self.list_widget, stretch=1)

    def _on_row_changed(self, row: int) -> None:
        if 0 <= row < len(NAV_ITEMS):
            self.navigate.emit(row)

    def select(self, index: int) -> None:
        self.list_widget.setCurrentRow(index)
