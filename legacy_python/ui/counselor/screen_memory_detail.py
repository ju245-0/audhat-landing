from statistics import mean
from typing import Callable, Optional

from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtWidgets import (
    QHBoxLayout,
    QScrollArea,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from activities.dictation.repository import load_session_trials
from report.counselor_aggregates import block_stats, transposition_trials, word_position_error_rates
from report.interpretation_guard import word_accuracy_vs_meaning_score_note
from ui.counselor_design_tokens import configure_matplotlib_for_korean
from ui.counselor.widgets_common import CaptionLabel, MetricCard, SectionTitle

_POSITION_LABELS = {"early": "앞", "middle": "중간", "late": "뒤"}


class MemoryDetailScreen(QWidget):
    """3-7. 청각 기억 세부."""

    def __init__(self, session_id: str, on_transposition_row_selected: Optional[Callable[[int], None]] = None, parent=None):
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.session_id = session_id
        self.on_transposition_row_selected = on_transposition_row_selected

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)

        container = QWidget()
        self.layout = QVBoxLayout(container)
        scroll.setWidget(container)

        self.layout.addWidget(SectionTitle("문장 내 오류 위치 분포"))
        self.position_canvas = FigureCanvasQTAgg(Figure(figsize=(5, 2.5)))
        self.layout.addWidget(self.position_canvas)

        self.layout.addWidget(SectionTitle("어순 도치 발생 문항"))
        self.transposition_table = QTableWidget()
        self.transposition_table.setColumnCount(3)
        self.transposition_table.setHorizontalHeaderLabels(["문항", "유형", "순서 정확도"])
        self.transposition_table.setEditTriggers(QTableWidget.NoEditTriggers)
        self.transposition_table.setSelectionBehavior(QTableWidget.SelectRows)
        self.transposition_table.cellClicked.connect(self._on_transposition_clicked)
        self.layout.addWidget(self.transposition_table)

        self.layout.addWidget(SectionTitle("단어 정확도 vs 의미 보존율"))
        self.comparison_row = QHBoxLayout()
        self.layout.addLayout(self.comparison_row)
        self.layout.addWidget(CaptionLabel(word_accuracy_vs_meaning_score_note() or ""))

        self.layout.addWidget(SectionTitle("블록별 의미 보존율"))
        self.block_table = QTableWidget()
        self.block_table.setColumnCount(2)
        self.block_table.setHorizontalHeaderLabels(["블록", "의미 보존율"])
        self.block_table.setEditTriggers(QTableWidget.NoEditTriggers)
        self.layout.addWidget(self.block_table)

        self.layout.addStretch(1)
        self.refresh()

    def refresh(self) -> None:
        trials = load_session_trials(self.session_id)

        self.position_canvas.figure.clear()
        ax = self.position_canvas.figure.add_subplot(111)
        rates = word_position_error_rates(trials)
        ordered = ["early", "middle", "late"]
        ax.bar([_POSITION_LABELS[k] for k in ordered], [rates[k] * 100 for k in ordered], color="#8A6FB0")
        ax.set_ylabel("전체 오류 중 비율(%)")
        self.position_canvas.figure.tight_layout()
        self.position_canvas.draw()

        self._transpositions = transposition_trials(trials)
        self.transposition_table.setRowCount(len(self._transpositions))
        for row, info in enumerate(self._transpositions):
            self.transposition_table.setItem(row, 0, QTableWidgetItem(str(info.trial_index)))
            self.transposition_table.setItem(row, 1, QTableWidgetItem(", ".join(info.transposition_types)))
            self.transposition_table.setItem(row, 2, QTableWidgetItem(f"{info.order_accuracy_score * 100:.0f}%"))
        self.transposition_table.resizeColumnsToContents()

        while self.comparison_row.count():
            item = self.comparison_row.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        if trials:
            total_words = sum(t.sentence_word_count for t in trials)
            consumed = sum(
                1 for t in trials for e in t.word_level_errors if e.error_type in ("omission", "substitution", "transposition")
            )
            word_accuracy = (total_words - consumed) / total_words if total_words else 0.0
            meaning_score_avg = mean(t.sentence_meaning_score for t in trials)
            self.comparison_row.addWidget(MetricCard(f"{word_accuracy * 100:.0f}%", "단어 정확도(완전 일치 기준)"))
            self.comparison_row.addWidget(MetricCard(f"{meaning_score_avg * 100:.0f}%", "문장 의미 보존율 평균"))

        blocks = block_stats(trials)
        self.block_table.setRowCount(len(blocks))
        for row, block in enumerate(blocks):
            self.block_table.setItem(row, 0, QTableWidgetItem(str(block.block_index)))
            self.block_table.setItem(row, 1, QTableWidgetItem(f"{block.accuracy_mean * 100:.0f}%"))
        self.block_table.resizeColumnsToContents()

    def _on_transposition_clicked(self, row: int, _col: int) -> None:
        if self.on_transposition_row_selected and 0 <= row < len(self._transpositions):
            self.on_transposition_row_selected(self._transpositions[row].trial_index)
