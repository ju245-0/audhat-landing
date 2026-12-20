from statistics import mean

from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtWidgets import QHBoxLayout, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from core.integration.report import ReportContext
from ui.counselor.report_adapter import NO_RECORD_TEXT
from ui.counselor.screen_session_overview import card_widget
from ui.counselor.widgets_common import CaptionLabel, SectionTitle
from ui.counselor_design_tokens import accuracy_color, configure_matplotlib_for_korean


class BlockPerformanceScreen(QWidget):
    """3-5. 블록별 수행. 블록이 1개면 그래프 없이 표만 보여 준다."""

    def __init__(self, ctx: ReportContext, parent=None):
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.ctx = ctx
        layout = QVBoxLayout(self)
        layout.addWidget(SectionTitle("블록별 수행"))
        body = QHBoxLayout()
        layout.addLayout(body)

        left = QVBoxLayout()
        self.table = QTableWidget()
        self.table.setEditTriggers(QTableWidget.NoEditTriggers)
        left.addWidget(self.table)
        self.canvas = FigureCanvasQTAgg(Figure(figsize=(4, 3)))
        left.addWidget(self.canvas)
        self.single_block_note = CaptionLabel("블록이 1개라 블록별 추이 그래프는 표시하지 않음")
        left.addWidget(self.single_block_note)
        body.addLayout(left, stretch=2)
        self.cards_layout = QVBoxLayout()
        body.addLayout(self.cards_layout, stretch=1)
        self.refresh()

    def _blocks(self):
        by_block: dict[int, list] = {}
        for trial in self.ctx.valid_trials:
            by_block.setdefault(trial.block_index, []).append(trial)
        rows = []
        for block_index, trials in sorted(by_block.items()):
            scores = [t.score for t in trials if t.score is not None]
            indexes = [t.trial_index for t in trials]
            rows.append((block_index, (min(indexes), max(indexes)), mean(scores) if scores else None, len(trials)))
        return rows

    def refresh(self) -> None:
        adapter, ctx = self.ctx.adapter, self.ctx
        blocks = self._blocks()
        extra = adapter.block_table_extra(ctx)
        headers = ["블록", "문항 범위", adapter.score_label, "문항 수"] + ([adapter.block_extra_header] if extra is not None else [])
        self.table.setColumnCount(len(headers))
        self.table.setHorizontalHeaderLabels(headers)
        self.table.setRowCount(len(blocks))
        for row, (block_index, (lo, hi), score, count) in enumerate(blocks):
            values = [str(block_index), f"{lo}~{hi}", f"{score:.0f}%" if score is not None else NO_RECORD_TEXT, str(count)]
            if extra is not None:
                values.append(extra.get(block_index, NO_RECORD_TEXT))
            for col, value in enumerate(values):
                self.table.setItem(row, col, QTableWidgetItem(value))
        self.table.resizeColumnsToContents()

        self.canvas.figure.clear()
        show_chart = len(blocks) >= 2
        self.canvas.setVisible(show_chart)
        self.single_block_note.setVisible(len(blocks) == 1)
        if show_chart:
            ax = self.canvas.figure.add_subplot(111)
            xs = [b[0] for b in blocks]
            ys = [b[2] if b[2] is not None else 0.0 for b in blocks]
            colors = [accuracy_color(y / 100) for y in ys]
            ax.plot(xs, ys, color="#B0A798", linewidth=1, zorder=1)
            ax.scatter(xs, ys, c=colors, s=80, zorder=2)
            ax.set_title(f"블록별 {adapter.score_label}")
            ax.set_xlabel("블록")
            ax.set_ylabel(f"{adapter.score_label}(%)")
            ax.set_ylim(0, 105)
            self.canvas.draw()

        while self.cards_layout.count():
            item = self.cards_layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        for card in adapter.block_cards(ctx):
            self.cards_layout.addWidget(card_widget(card))
        self.cards_layout.addStretch(1)
