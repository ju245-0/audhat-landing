from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtWidgets import QGridLayout, QHBoxLayout, QScrollArea, QVBoxLayout, QWidget

from activities.dictation.repository import load_session_trials
from report.counselor_aggregates import accuracy_by_difficulty, accuracy_by_length_bucket
from report.dictation_report import build_session_summary
from ui.counselor_design_tokens import ERROR_TYPE_COLORS, ERROR_TYPE_LABELS_KO, configure_matplotlib_for_korean
from ui.counselor.widgets_common import CaptionLabel, SectionTitle

_LENGTH_BUCKET_LABELS = {"short": "짧음(3~4단어)", "medium": "중간(5~7단어)", "long": "김(8단어+)"}
_ERROR_KEYS = [
    "omission",
    "insertion",
    "substitution_phonetic",
    "substitution_semantic",
    "substitution_unrelated",
    "transposition_adjacent",
    "transposition_non_adjacent",
]


class ErrorDifficultyScreen(QWidget):
    """3-6. 오류 · 난이도 분석."""

    def __init__(self, session_id: str, parent=None):
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.session_id = session_id

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)

        container = QWidget()
        self.layout = QVBoxLayout(container)
        scroll.setWidget(container)

        self.layout.addWidget(SectionTitle("오류 유형 분포"))
        self.error_type_canvas = FigureCanvasQTAgg(Figure(figsize=(6, 3)))
        self.layout.addWidget(self.error_type_canvas)

        self.layout.addWidget(SectionTitle("블록별 무관 변형 비율 변화"))
        self.block_trend_canvas = FigureCanvasQTAgg(Figure(figsize=(6, 2.2)))
        self.layout.addWidget(self.block_trend_canvas)

        charts_row = QHBoxLayout()
        self.difficulty_canvas = FigureCanvasQTAgg(Figure(figsize=(4, 3)))
        self.length_canvas = FigureCanvasQTAgg(Figure(figsize=(4, 3)))
        charts_row.addWidget(self.difficulty_canvas)
        charts_row.addWidget(self.length_canvas)
        self.layout.addLayout(charts_row)
        self.layout.addWidget(
            CaptionLabel("난이도 효과와 함께 해석 필요 — 문장 길이와 난이도는 상관될 수 있어 혼입 변수로 작용할 수 있음")
        )

        self.layout.addStretch(1)
        self.refresh()

    def refresh(self) -> None:
        trials = load_session_trials(self.session_id)
        summary = build_session_summary(self.session_id, trials[0].user_id if trials else "", trials)

        self.error_type_canvas.figure.clear()
        ax1 = self.error_type_canvas.figure.add_subplot(111)
        labels = [ERROR_TYPE_LABELS_KO[k] for k in _ERROR_KEYS]
        values = [summary.error_type_profile.get(k, 0.0) * 100 for k in _ERROR_KEYS]
        colors = [ERROR_TYPE_COLORS[k]["bg"] for k in _ERROR_KEYS]
        ax1.barh(labels, values, color=colors)
        ax1.set_xlabel("전체 단어 대비 비율(%)")
        ax1.invert_yaxis()
        self.error_type_canvas.figure.tight_layout()
        self.error_type_canvas.draw()

        self.block_trend_canvas.figure.clear()
        ax2 = self.block_trend_canvas.figure.add_subplot(111)
        block_unrelated_rates = self._unrelated_rate_by_block(trials)
        if block_unrelated_rates:
            xs, ys = zip(*sorted(block_unrelated_rates.items()))
            ax2.plot(xs, [y * 100 for y in ys], marker="o", color=ERROR_TYPE_COLORS["substitution_unrelated"]["bg"])
        ax2.set_xlabel("블록")
        ax2.set_ylabel("무관 변형 비율(%)")
        self.block_trend_canvas.figure.tight_layout()
        self.block_trend_canvas.draw()

        self.difficulty_canvas.figure.clear()
        ax3 = self.difficulty_canvas.figure.add_subplot(111)
        by_difficulty = accuracy_by_difficulty(trials)
        if by_difficulty:
            ax3.bar([str(k) for k in by_difficulty], [v * 100 for v in by_difficulty.values()], color="#3D8B85")
        ax3.set_title("난이도별 평균 정확도")
        ax3.set_xlabel("난이도(1~5)")
        ax3.set_ylabel("정확도(%)")
        ax3.set_ylim(0, 105)
        self.difficulty_canvas.figure.tight_layout()
        self.difficulty_canvas.draw()

        self.length_canvas.figure.clear()
        ax4 = self.length_canvas.figure.add_subplot(111)
        by_length = accuracy_by_length_bucket(trials)
        ordered_keys = [k for k in ("short", "medium", "long") if k in by_length]
        if ordered_keys:
            ax4.bar(
                [_LENGTH_BUCKET_LABELS[k] for k in ordered_keys],
                [by_length[k] * 100 for k in ordered_keys],
                color="#6E8CAE",
            )
        ax4.set_title("문장 길이별 평균 정확도")
        ax4.set_ylabel("정확도(%)")
        ax4.set_ylim(0, 105)
        self.length_canvas.figure.tight_layout()
        self.length_canvas.draw()

    def _unrelated_rate_by_block(self, trials) -> dict[int, float]:
        by_block: dict[int, list] = {}
        for trial in trials:
            by_block.setdefault(trial.block_index, []).append(trial)

        rates = {}
        for block_index, block_trials in by_block.items():
            total_words = sum(t.sentence_word_count for t in block_trials) or 1
            unrelated_count = sum(
                1
                for t in block_trials
                for e in t.word_level_errors
                if e.error_type == "substitution"
                and e.sub_type not in ("phonetic_similar", "pronunciation_based_correct")
                and e.is_semantic_similar in (None, 0)
            )
            rates[block_index] = unrelated_count / total_words
        return rates
