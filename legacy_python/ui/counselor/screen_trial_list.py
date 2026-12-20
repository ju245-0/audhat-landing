from typing import Callable, Optional

from PyQt5.QtGui import QColor
from PyQt5.QtWidgets import QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from core.integration.report import ReportContext
from ui.counselor.widgets_common import SectionTitle
from ui.counselor_design_tokens import accuracy_color

_LOW_CONFIDENCE_ROW_BG = "#FBEDE8"


class TrialListScreen(QWidget):
    """3-3. 문항 목록. 열은 활동이 선언한다. 행 클릭 시 문항 상세로 이동한다."""

    def __init__(self, ctx: ReportContext, on_row_selected: Optional[Callable[[int], None]] = None, parent=None):
        super().__init__(parent)
        self.ctx = ctx
        self.on_row_selected = on_row_selected
        layout = QVBoxLayout(self)
        layout.addWidget(SectionTitle("문항 목록"))
        self.table = QTableWidget()
        self.table.horizontalHeader().setStretchLastSection(True)
        self.table.setEditTriggers(QTableWidget.NoEditTriggers)
        self.table.setSelectionBehavior(QTableWidget.SelectRows)
        self.table.cellClicked.connect(self._on_cell_clicked)
        layout.addWidget(self.table)
        self.refresh()

    def refresh(self) -> None:
        headers, rows, styles = self.ctx.adapter.trial_table(self.ctx)
        self._indexes = self.ctx.adapter.trial_indexes(self.ctx)
        self.table.setColumnCount(len(headers))
        self.table.setHorizontalHeaderLabels(headers)
        self.table.setRowCount(len(rows))
        for r, (values, style) in enumerate(zip(rows, styles)):
            for c, value in enumerate(values):
                item = QTableWidgetItem(value)
                if style.get("score_col") == c:
                    item.setForeground(QColor(accuracy_color(style["score"])))
                self.table.setItem(r, c, item)
            if style.get("low_confidence"):
                for c in range(len(headers)):
                    self.table.item(r, c).setBackground(QColor(_LOW_CONFIDENCE_ROW_BG))
        self.table.resizeColumnsToContents()

    def _on_cell_clicked(self, row: int, _col: int) -> None:
        if self.on_row_selected and 0 <= row < len(self._indexes):
            self.on_row_selected(self._indexes[row])
