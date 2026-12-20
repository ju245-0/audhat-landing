from PyQt5.QtWidgets import QGridLayout, QScrollArea, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from core.integration.report import ReportContext
from report.interpretation_guard import render_observation
from ui.counselor.screen_session_overview import WarningCard, card_widget
from ui.counselor.widgets_common import SectionTitle, VoiceDataPolicyBanner

_ISSUE_TABLE_COLUMNS = ["문항", "이슈", "상세", "해석 권장사항"]


class DataQualityScreen(QWidget):
    """3-8. 데이터 품질. 카드와 주의 문항은 활동이 선언한다."""

    def __init__(self, ctx: ReportContext, parent=None):
        super().__init__(parent)
        self.ctx = ctx
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)
        container = QWidget()
        self.layout = QVBoxLayout(container)
        scroll.setWidget(container)

        self.layout.addWidget(SectionTitle("데이터 품질 요약"))
        self.warnings_layout = QVBoxLayout()
        self.layout.addLayout(self.warnings_layout)
        self.cards_grid = QGridLayout()
        self.layout.addLayout(self.cards_grid)
        self.layout.addWidget(SectionTitle("주의가 필요한 문항"))
        self.issue_table = QTableWidget()
        self.issue_table.setColumnCount(len(_ISSUE_TABLE_COLUMNS))
        self.issue_table.setHorizontalHeaderLabels(_ISSUE_TABLE_COLUMNS)
        self.issue_table.horizontalHeader().setStretchLastSection(True)
        self.issue_table.setEditTriggers(QTableWidget.NoEditTriggers)
        self.layout.addWidget(self.issue_table)
        if ctx.adapter.show_voice_policy:
            self.layout.addWidget(VoiceDataPolicyBanner())
        self.layout.addStretch(1)
        self.refresh()

    def refresh(self) -> None:
        ctx, adapter = self.ctx, self.ctx.adapter
        for layout in (self.cards_grid, self.warnings_layout):
            while layout.count():
                item = layout.takeAt(0)
                if item.widget():
                    item.widget().deleteLater()

        warnings = list(ctx.result.quality.warnings) if ctx.result else []
        warnings += [w for w in adapter.overview_warnings(ctx) if w not in warnings]
        for text in warnings:
            rendered = render_observation(text)
            if rendered:
                self.warnings_layout.addWidget(WarningCard(rendered))
        for i, card in enumerate(adapter.quality_cards(ctx)):
            self.cards_grid.addWidget(card_widget(card), i // 3, i % 3)

        rows = adapter.quality_issues(ctx)
        self.issue_table.setRowCount(len(rows))
        for r, values in enumerate(rows):
            for c, value in enumerate(values):
                self.issue_table.setItem(r, c, QTableWidgetItem(str(value if value is not None else "")))
        self.issue_table.resizeColumnsToContents()
