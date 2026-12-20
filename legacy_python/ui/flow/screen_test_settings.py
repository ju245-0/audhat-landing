"""테스트 모드 설정 화면: 수행할 활동 선택, 활동별 문제 양(블록 수 x 블록당 문제 수), 활동 순서(위/아래 이동).

입력칸 기본값은 core/integration/config.py의 ACTIVITY_VOLUME이고, 총 문제 수는 자동으로 계산해 보여 준다.
문제 1개의 단위: 기억하고 답변하기 = 지문 1개 + 질문 2개, 노래 속 단어 찾기 = 노래 1곡 듣고 반응하기 + 사후 보고.
설정한 문제 수가 문제은행보다 많으면 시작하기 전에 경고하고(확인하면) 가능한 만큼만 출제한다.
"""
from __future__ import annotations

from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QCheckBox, QHBoxLayout, QLabel, QMessageBox, QPushButton, QSpinBox, QVBoxLayout, QWidget

from core.integration import config as integration_config
from core.integration.capacity import shortfall_message
from ui.typography import css, set_font
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT, pill_button_style


class _Row(QWidget):
    def __init__(self, activity_id: str, name: str, blocks: int, per_block: int, capacity: int | None, parent=None):
        super().__init__(parent)
        self.activity_id, self.name, self.capacity = activity_id, name, capacity
        layout = QHBoxLayout(self)
        layout.setContentsMargins(4, 2, 4, 2)
        self.check = QCheckBox(name)
        self.check.setChecked(True)
        self.check.setMinimumWidth(150)
        self.blocks = QSpinBox()
        self.blocks.setRange(1, 20)
        self.blocks.setValue(blocks)
        self.blocks.setPrefix("블록 ")
        self.blocks.setSuffix("개")
        self.per_block = QSpinBox()
        self.per_block.setRange(1, integration_config.TEST_MODE_MAX_ITEMS_PER_BLOCK)
        self.per_block.setValue(per_block)
        self.per_block.setPrefix("블록당 ")
        self.per_block.setSuffix("문제")
        self.total_label = QLabel("")
        self.total_label.setMinimumWidth(110)
        self.up = QPushButton("▲")
        self.down = QPushButton("▼")
        for button in (self.up, self.down):
            button.setFixedWidth(34)
        for widget in (self.check, self.blocks, self.per_block, self.total_label, self.up, self.down):
            layout.addWidget(widget)
        self.blocks.valueChanged.connect(self._update_total)
        self.per_block.valueChanged.connect(self._update_total)
        self._update_total()

    @property
    def total(self) -> int:
        return self.blocks.value() * self.per_block.value()

    def warning(self) -> str | None:
        return shortfall_message(self.name, self.total, self.capacity)

    def _update_total(self) -> None:
        text = f"총 {self.total}문제"
        if self.warning():
            text += f" (가능 {self.capacity}개)"
        self.total_label.setText(text)


def default_confirm(parent, messages: list[str]) -> bool:
    box = QMessageBox(parent)
    box.setIcon(QMessageBox.Warning)
    box.setWindowTitle("AUDHAT 테스트 모드")
    box.setText("문제은행보다 많은 문제 수가 있어요. 가능한 만큼만 출제하고 시작할까요?\n\n" + "\n".join(messages))
    ok = box.addButton("시작", QMessageBox.AcceptRole)
    box.addButton("취소", QMessageBox.RejectRole)
    box.exec_()
    return box.clickedButton() is ok


class TestSettingsScreen(QWidget):
    start_requested = pyqtSignal(list)  # [(activity_id, 블록 수, 블록당 문제 수)] 실행 순서대로

    def __init__(self, parent=None):
        super().__init__(parent)
        self.rows: list[_Row] = []
        self.confirm_warnings = lambda messages: default_confirm(self, messages)
        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        title = QLabel("테스트 모드 설정")
        title.setAlignment(Qt.AlignHCenter)
        set_font(title, "title", True)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)
        hint = QLabel("할 활동을 고르고, 활동마다 블록 수와 블록당 문제 수, 순서를 정하세요.")
        hint.setAlignment(Qt.AlignHCenter)
        hint.setWordWrap(True)
        hint.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        outer.addWidget(hint)
        self.rows_layout = QVBoxLayout()
        outer.addLayout(self.rows_layout)
        self.warning_label = QLabel("")
        self.warning_label.setAlignment(Qt.AlignHCenter)
        self.warning_label.setWordWrap(True)
        self.warning_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('caption')}")
        outer.addWidget(self.warning_label)
        self.error_label = QLabel("")
        self.error_label.setAlignment(Qt.AlignHCenter)
        self.error_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('caption')}")
        outer.addWidget(self.error_label)
        self.preview_button = QPushButton("소음 미리듣기 (소음 속 듣기)")  # 소음 속 듣기가 목록에 있을 때만 보인다
        self.preview_button.setFlat(True)
        self.preview_button.clicked.connect(self.open_babble_preview)
        self.preview_button.hide()
        self.preview_factory = lambda parent: __import__("ui.flow.babble_preview", fromlist=["BabblePreviewDialog"]).BabblePreviewDialog(parent)
        outer.addWidget(self.preview_button, alignment=Qt.AlignHCenter)
        self.start_button = QPushButton("시작")
        self.start_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.start_button.setCursor(Qt.PointingHandCursor)
        self.start_button.clicked.connect(self._on_start)
        outer.addWidget(self.start_button, alignment=Qt.AlignHCenter)
        self.back_button = QPushButton("로그인 화면으로")
        self.back_button.setFlat(True)
        outer.addWidget(self.back_button, alignment=Qt.AlignHCenter)

    def set_activities(self, items: list[tuple]) -> None:
        """items: [(activity_id, 표시 이름, 기본 블록 수, 기본 블록당 문제 수, 문제은행 크기 또는 None)] 처음 순서."""
        for row in self.rows:
            self.rows_layout.removeWidget(row)
            row.deleteLater()
        self.rows = []
        for activity_id, name, blocks, per_block, capacity in items:
            row = _Row(activity_id, name, blocks, per_block, capacity)
            row.up.clicked.connect(lambda _c=False, r=row: self.move(r, -1))
            row.down.clicked.connect(lambda _c=False, r=row: self.move(r, 1))
            row.blocks.valueChanged.connect(self._refresh_warnings)
            row.per_block.valueChanged.connect(self._refresh_warnings)
            row.check.toggled.connect(self._refresh_warnings)
            self.rows.append(row)
            self.rows_layout.addWidget(row)
        self.preview_button.setVisible(any(r.activity_id == "listening_in_noise" for r in self.rows))
        self._refresh_warnings()

    def open_babble_preview(self) -> None:
        """소음 화자 수와 SNR을 바꿔 가며 샘플을 들어 보는 창(설정은 바꾸지 않는다)."""
        self._preview = self.preview_factory(self)
        self._preview.show()

    def move(self, row: _Row, delta: int) -> None:
        index = self.rows.index(row)
        target = index + delta
        if not 0 <= target < len(self.rows):
            return
        self.rows[index], self.rows[target] = self.rows[target], self.rows[index]
        for r in self.rows:
            self.rows_layout.removeWidget(r)
        for r in self.rows:
            self.rows_layout.addWidget(r)

    def order(self) -> list[str]:
        return [r.activity_id for r in self.rows]

    def selection(self) -> list[tuple[str, int, int]]:
        return [(r.activity_id, r.blocks.value(), r.per_block.value()) for r in self.rows if r.check.isChecked()]

    def warnings(self) -> list[str]:
        return [w for r in self.rows if r.check.isChecked() for w in [r.warning()] if w]

    def _refresh_warnings(self) -> None:
        self.warning_label.setText("\n".join(self.warnings()))

    def _on_start(self) -> None:
        selection = self.selection()
        if not selection:
            self.error_label.setText("활동을 하나 이상 고르세요.")
            return
        self.error_label.setText("")
        warnings = self.warnings()
        if warnings and not self.confirm_warnings(warnings):  # 시작하기 전에 경고: 취소하면 설정 화면에 머문다
            return
        self.start_requested.emit(selection)
