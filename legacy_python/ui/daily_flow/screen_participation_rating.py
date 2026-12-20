from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import (
    QCheckBox,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

from core.daily.daily_schema import ATTITUDE_TAGS
from ui.typography import css
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_TITLE_TEXT, pill_button_style

STAR_COUNT = 5


class _StarRating(QWidget):
    def __init__(self, on_change, parent=None):
        super().__init__(parent)
        self._on_change = on_change
        self.value = 0

        layout = QHBoxLayout(self)
        layout.setSpacing(4)
        self._star_labels: list[QLabel] = []

        for i in range(1, STAR_COUNT + 1):
            label = QLabel("☆")
            label.setStyleSheet(f"color: {COLOR_ACCENT_LISTEN}; {css('heading')} background: transparent;")
            label.setCursor(Qt.PointingHandCursor)
            label.mousePressEvent = self._make_click_handler(i)
            layout.addWidget(label)
            self._star_labels.append(label)

    def _make_click_handler(self, star_value: int):
        def handler(_event) -> None:
            self.set_value(star_value)
            self._on_change(star_value)

        return handler

    def set_value(self, value: int) -> None:
        self.value = value
        for i, label in enumerate(self._star_labels, start=1):
            label.setText("★" if i <= value else "☆")


class ParticipationRatingScreen(QWidget):
    """3-5. 참여 평가. 제출하기 클릭 전까지는 다음 화면으로 진행하지 않는다."""

    submitted = pyqtSignal(int, list, str)  # rating, attitude_tags, comment

    def __init__(self, parent=None):
        super().__init__(parent)
        self._rating = 0
        self._tag_checkboxes: list[QCheckBox] = []

        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(16)
        outer.setContentsMargins(40, 20, 40, 20)

        heading = QLabel("오늘의 총평")
        heading.setAlignment(Qt.AlignHCenter)
        heading.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent; {css('title', True)}")
        outer.addWidget(heading)

        prompt = QLabel("오늘 활동에 얼마나 집중해서 참여했나요?")
        prompt.setAlignment(Qt.AlignHCenter)
        prompt.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent; font-weight: bold;")
        outer.addWidget(prompt)

        self.star_rating = _StarRating(self._on_rating_changed)
        outer.addWidget(self.star_rating, alignment=Qt.AlignHCenter)

        tags_label = QLabel("오늘 나는...")
        tags_label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        outer.addWidget(tags_label)

        for tag in ATTITUDE_TAGS:
            checkbox = QCheckBox(tag)
            self._tag_checkboxes.append(checkbox)
            outer.addWidget(checkbox)

        self.comment_input = QTextEdit()
        self.comment_input.setPlaceholderText("오늘 활동에 대한 총평을 적어 주세요 (선택)")
        self.comment_input.setFixedHeight(80)
        outer.addWidget(self.comment_input)

        self.submit_button = QPushButton("제출하기")
        self.submit_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.submit_button.setCursor(Qt.PointingHandCursor)
        self.submit_button.setEnabled(False)
        self.submit_button.clicked.connect(self._on_submit_clicked)
        outer.addWidget(self.submit_button, alignment=Qt.AlignHCenter)

    def reset(self) -> None:
        self._rating = 0
        self.star_rating.set_value(0)
        for checkbox in self._tag_checkboxes:
            checkbox.setChecked(False)
        self.comment_input.clear()
        self.submit_button.setEnabled(False)

    def _on_rating_changed(self, value: int) -> None:
        self._rating = value
        self.submit_button.setEnabled(True)

    def _on_submit_clicked(self) -> None:
        if self._rating <= 0:
            return
        selected_tags = [cb.text() for cb in self._tag_checkboxes if cb.isChecked()]
        comment = self.comment_input.toPlainText().strip()
        self.submitted.emit(self._rating, selected_tags, comment)
