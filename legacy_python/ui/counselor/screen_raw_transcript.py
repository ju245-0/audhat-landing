from PyQt5.QtWidgets import QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from core.integration.report import ReportContext
from ui.counselor.labels import NAV_ITEMS, IDX_RAW
from ui.counselor.widgets_common import SectionTitle


class RawDataScreen(QWidget):
    """3-2. 원자료 보기(구 "원문 보기"). 분석 정보(오류유형, 배지)는 절대 표시하지 않는다."""

    def __init__(self, ctx: ReportContext, parent=None):
        super().__init__(parent)
        self.ctx = ctx
        layout = QVBoxLayout(self)
        layout.addWidget(SectionTitle(NAV_ITEMS[IDX_RAW]))
        self.table = QTableWidget()
        self.table.horizontalHeader().setStretchLastSection(True)
        self.table.setEditTriggers(QTableWidget.NoEditTriggers)
        layout.addWidget(self.table)
        self.refresh()

    def refresh(self) -> None:
        headers, rows = self.ctx.adapter.raw_table(self.ctx)
        self.table.setColumnCount(len(headers))
        self.table.setHorizontalHeaderLabels(headers)
        self.table.setRowCount(len(rows))
        for r, values in enumerate(rows):
            for c, value in enumerate(values):
                self.table.setItem(r, c, QTableWidgetItem(value))
        self.table.resizeColumnsToContents()
