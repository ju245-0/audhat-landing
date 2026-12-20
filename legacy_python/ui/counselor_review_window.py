import matplotlib
from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtWidgets import (
    QButtonGroup,
    QGridLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QRadioButton,
    QScrollArea,
    QVBoxLayout,
    QWidget,
)

from activities.dictation.repository import apply_counselor_semantic_review, load_session_trials
from activities.dictation.schema import TrialRecord, WordLevelError
from report.dictation_report import DictationSessionReport, summarize_session

matplotlib.rcParams["font.family"] = "Malgun Gothic"  # Windows 기본 한글 폰트 (그래프 라벨 깨짐 방지)
matplotlib.rcParams["axes.unicode_minus"] = False

_SEMANTIC_GRADE_LABELS = {None: "미정", 0: "0.무관", 1: "1.부분관련", 2: "2.대체가능", 3: "3.거의동일"}


class CounselorReviewWindow(QWidget):
    """상담가 모드: 세션 요약 + 변형/도치 오류 검토 UI (스펙 10)."""

    def __init__(self, session_id: str):
        super().__init__()
        self.session_id = session_id
        self.setWindowTitle(f"AUDHAT 상담가 모드 - 세션 {session_id}")
        self.resize(1100, 850)

        main_layout = QVBoxLayout(self)

        self.summary_box = QGroupBox("세션 요약")
        self.summary_layout = QVBoxLayout()
        self.summary_box.setLayout(self.summary_layout)
        main_layout.addWidget(self.summary_box)

        charts_layout = QHBoxLayout()
        self.error_trend_canvas = FigureCanvasQTAgg(Figure(figsize=(4, 3)))
        self.duration_canvas = FigureCanvasQTAgg(Figure(figsize=(4, 3)))
        self.variability_canvas = FigureCanvasQTAgg(Figure(figsize=(4, 3)))
        charts_layout.addWidget(self.error_trend_canvas)
        charts_layout.addWidget(self.duration_canvas)
        charts_layout.addWidget(self.variability_canvas)
        main_layout.addLayout(charts_layout)

        main_layout.addWidget(QLabel("문항별 변형/어순도치 오류 검토"))
        self.trials_scroll = QScrollArea()
        self.trials_scroll.setWidgetResizable(True)
        self.trials_container = QWidget()
        self.trials_layout = QVBoxLayout(self.trials_container)
        self.trials_scroll.setWidget(self.trials_container)
        main_layout.addWidget(self.trials_scroll)

        self._radio_groups: list[QButtonGroup] = []  # GC 방지용 참조 보관

        self.refresh()

    def refresh(self) -> None:
        summary = summarize_session(self.session_id)
        self._render_summary(summary)
        self._render_charts(summary)
        self._render_trials()

    def _clear_layout(self, layout) -> None:
        while layout.count():
            item = layout.takeAt(0)
            widget = item.widget()
            if widget is not None:
                widget.deleteLater()
            elif item.layout() is not None:
                self._clear_layout(item.layout())

    def _render_summary(self, summary: DictationSessionReport) -> None:
        self._clear_layout(self.summary_layout)

        def add_row(text: str) -> None:
            self.summary_layout.addWidget(QLabel(text))

        add_row(
            f"정확도: {summary.correct_rate:.1%}   |   누락률: {summary.omission_rate:.1%}   |   "
            f"추가율: {summary.insertion_rate:.1%}"
        )
        add_row(
            f"변형률: {summary.substitution_rate:.1%} "
            f"(발음유사 {summary.substitution_phonetic_rate:.0%} / "
            f"의미유사 {summary.substitution_semantic_rate:.0%} / "
            f"무관 {summary.substitution_unrelated_rate:.0%})"
        )
        add_row(
            f"어순 도치율: {summary.transposition_rate:.1%} "
            f"(인접 {summary.transposition_adjacent_rate:.0%} / 원거리 {summary.transposition_non_adjacent_rate:.0%})"
            f"   |   순서 정확도(order_accuracy): {summary.order_accuracy_avg:.1%}"
        )
        add_row(f"청각 기억 점수: {summary.memory_score:.1f}점   |   청각 지속적 주의력 점수: {summary.sustained_attention_score:.1f}점")
        add_row(f"청각 정보 처리(관찰형 메모, 점수 아님): {summary.info_processing_note}")
        add_row(
            f"수행 변동성 — 정확도 표준편차: {summary.accuracy_variability_sd:.3f}   |   "
            f"문항 소요시간 표준편차: {summary.trial_duration_variability_sd:.2f}초"
        )

        delay = summary.response_delay_stats
        add_row(
            f"[참고용 원자료, 점수 아님] 발화 시작 지연시간 — 평균 {delay.mean:.2f}초 / "
            f"중앙값 {delay.median:.2f}초 / 표준편차 {delay.sd:.2f}초"
        )

        if not summary.confidence_available:
            add_row("[안내] 이 세션에 쓰인 STT 엔진은 confidence score를 제공하지 않아 '인식 신뢰도 낮음' 배지를 표시할 수 없습니다.")
        elif summary.low_confidence_trial_count:
            add_row(f"[주의] {summary.low_confidence_trial_count}개 문항에 인식 신뢰도가 낮은 단어가 있어 해석에 주의가 필요합니다.")

    def _render_charts(self, summary: DictationSessionReport) -> None:
        self.error_trend_canvas.figure.clear()
        ax1 = self.error_trend_canvas.figure.add_subplot(111)
        if summary.session_elapsed_vs_error_rate:
            xs, ys = zip(*summary.session_elapsed_vs_error_rate)
            ax1.plot(xs, ys, marker="o")
        ax1.set_title("세션 경과 시간에 따른 오류율")
        ax1.set_xlabel("경과 시간(초)")
        ax1.set_ylabel("오류율")
        self.error_trend_canvas.draw()

        self.duration_canvas.figure.clear()
        ax2 = self.duration_canvas.figure.add_subplot(111)
        if summary.trial_duration_by_index:
            xs, ys = zip(*summary.trial_duration_by_index)
            ax2.bar(xs, ys)
        ax2.set_title("문항별 소요 시간")
        ax2.set_xlabel("문항 순번")
        ax2.set_ylabel("소요 시간(초)")
        self.duration_canvas.draw()

        self.variability_canvas.figure.clear()
        ax3 = self.variability_canvas.figure.add_subplot(111)
        if summary.accuracy_trend:
            xs = list(range(1, len(summary.accuracy_trend) + 1))
            ax3.plot(xs, summary.accuracy_trend, marker="o", color="tab:orange")
        ax3.set_title("문항별 정확도(수행 변동성)")
        ax3.set_xlabel("문항 순번")
        ax3.set_ylabel("문장 의미 보존율")
        self.variability_canvas.draw()

    def _render_trials(self) -> None:
        self._clear_layout(self.trials_layout)
        self._radio_groups.clear()

        for trial in load_session_trials(self.session_id):
            reviewable = [e for e in trial.word_level_errors if e.error_type in ("substitution", "transposition")]
            if not reviewable:
                continue

            group = QGroupBox(f"문항 {trial.trial_index}: {trial.original_text}")
            grid = QGridLayout()
            group.setLayout(grid)

            headers = ["유형", "내용", "신뢰도", "의미 유사도(변형만 해당)"]
            for col, header in enumerate(headers):
                grid.addWidget(QLabel(f"<b>{header}</b>"), 0, col)

            row = 1
            for error in reviewable:
                if error.error_type == "substitution":
                    self._render_substitution_row(grid, row, trial, error)
                else:
                    self._render_transposition_row(grid, row, trial, error)
                row += 1

            self.trials_layout.addWidget(group)

    def _render_transposition_row(self, grid: QGridLayout, row: int, trial: TrialRecord, error: WordLevelError) -> None:
        kind_label = "어순도치(인접)" if error.transposition_type == "adjacent" else "어순도치(원거리)"
        paired = self._find_word_surface(trial, error.paired_word_id)
        arrow_text = (
            f"'{error.surface_form}' {error.original_position}번째 -> {error.response_position}번째 자리로 이동"
            + (f" (그 자리엔 원래 '{paired}')" if paired else "")
        )
        grid.addWidget(QLabel(kind_label), row, 0)
        grid.addWidget(QLabel(arrow_text), row, 1)
        grid.addWidget(QLabel(self._confidence_badge(error)), row, 2)
        grid.addWidget(QLabel("-"), row, 3)

    def _render_substitution_row(self, grid: QGridLayout, row: int, trial: TrialRecord, error: WordLevelError) -> None:
        sub_type_label = {"phonetic_similar": "발음유사(자동)", "semantic_similar": "의미유사", "unrelated": "무관/판정대기"}.get(
            error.sub_type, "-"
        )
        grid.addWidget(QLabel(f"변형 [{sub_type_label}]"), row, 0)
        grid.addWidget(QLabel(f"'{error.surface_form}' -> '{error.response_form}'"), row, 1)
        grid.addWidget(QLabel(self._confidence_badge(error)), row, 2)

        radio_row = QWidget()
        radio_layout = QHBoxLayout(radio_row)
        radio_layout.setContentsMargins(0, 0, 0, 0)
        group_box = QButtonGroup(radio_row)
        self._radio_groups.append(group_box)

        for grade in (None, 0, 1, 2, 3):
            btn = QRadioButton(_SEMANTIC_GRADE_LABELS[grade])
            btn.setChecked(error.is_semantic_similar == grade)
            group_box.addButton(btn)
            radio_layout.addWidget(btn)
            btn.toggled.connect(self._make_review_handler(trial.trial_index, error.word_id, grade))

        grid.addWidget(radio_row, row, 3)

    def _confidence_badge(self, error: WordLevelError) -> str:
        if error.low_confidence:
            return "인식 신뢰도 낮음 - 해석 주의"
        if error.stt_confidence is not None:
            return f"{error.stt_confidence:.2f}"
        return "-"

    def _find_word_surface(self, trial: TrialRecord, word_id: str) -> str:
        if not word_id:
            return ""
        for error in trial.word_level_errors:
            if error.word_id == word_id and error.surface_form:
                return error.surface_form
        return ""

    def _make_review_handler(self, trial_index: int, word_id: str, grade):
        def handler(checked: bool) -> None:
            if not checked:
                return
            apply_counselor_semantic_review(self.session_id, trial_index, word_id, grade)
            self.refresh()

        return handler
