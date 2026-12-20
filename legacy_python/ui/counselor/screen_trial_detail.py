from typing import Optional

from PyQt5.QtWidgets import (
    QButtonGroup,
    QComboBox,
    QFormLayout,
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
from report.interpretation_guard import VOICE_DATA_POLICY_NOTICE
from ui.typography import css
from ui.counselor_design_tokens import COLOR_CAPTION_TEXT, ERROR_TYPE_LABELS_KO
from ui.counselor.widgets_common import ErrorTypeLegend, MetricCard, SectionTitle, WordChip

_SEMANTIC_GRADE_LABELS = {None: "미정", 0: "0.무관", 1: "1.부분관련", 2: "2.대체가능", 3: "3.거의동일"}


def _error_key_for_word(error: WordLevelError) -> str:
    if error.error_type == "substitution":
        return f"substitution_{error.sub_type}" if error.sub_type else "substitution_unrelated"
    if error.error_type.startswith("transposition"):
        return f"transposition_{error.transposition_type}" if error.transposition_type else "transposition_adjacent"
    return error.error_type


class TrialDetailScreen(QWidget):
    """3-4. 문항 상세. 의미유사 등급 버튼 클릭 시 sentence_meaning_score를 즉시 재계산한다."""

    def __init__(self, session_id: str, parent=None):
        super().__init__(parent)
        self.session_id = session_id
        self.selected_trial_index: Optional[int] = None
        self._radio_groups: list[QButtonGroup] = []

        outer = QVBoxLayout(self)
        self.selector = QComboBox()
        self.selector.currentIndexChanged.connect(self._on_selector_changed)
        outer.addWidget(self.selector)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer.addWidget(scroll)

        self.content = QWidget()
        self.content_layout = QVBoxLayout(self.content)
        scroll.setWidget(self.content)

        self._reload_trial_list()

    def _reload_trial_list(self) -> None:
        self._trials = load_session_trials(self.session_id)
        self.selector.blockSignals(True)
        self.selector.clear()
        for trial in self._trials:
            self.selector.addItem(f"{trial.trial_index}번: {trial.original_text}", userData=trial.trial_index)
        self.selector.blockSignals(False)
        if self._trials and self.selected_trial_index is None:
            self.select_trial(self._trials[0].trial_index)

    def select_trial(self, trial_index: int) -> None:
        self.selected_trial_index = trial_index
        for i in range(self.selector.count()):
            if self.selector.itemData(i) == trial_index:
                self.selector.blockSignals(True)
                self.selector.setCurrentIndex(i)
                self.selector.blockSignals(False)
                break
        self.refresh()

    def _on_selector_changed(self, index: int) -> None:
        if index < 0:
            return
        self.selected_trial_index = self.selector.itemData(index)
        self.refresh()

    def refresh(self) -> None:
        self._trials = load_session_trials(self.session_id)
        trial = next((t for t in self._trials if t.trial_index == self.selected_trial_index), None)

        while self.content_layout.count():
            item = self.content_layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        self._radio_groups.clear()

        if trial is None:
            self.content_layout.addWidget(QLabel("문항을 선택하세요."))
            return

        self.content_layout.addWidget(SectionTitle(f"문항 {trial.trial_index} 상세"))
        self.content_layout.addWidget(MetricCard(f"{trial.sentence_meaning_score * 100:.0f}%", "문장 의미 보존율"))

        self.content_layout.addWidget(self._build_word_chip_row("제시 문장 (원문)", trial, use_response=False))
        self.content_layout.addWidget(self._build_word_chip_row("사용자 응답", trial, use_response=True))

        self.content_layout.addWidget(self._build_error_summary(trial))
        self.content_layout.addWidget(self._build_semantic_review_panel(trial))
        self.content_layout.addWidget(self._build_raw_data_panel(trial))
        self.content_layout.addWidget(ErrorTypeLegend())
        self.content_layout.addStretch(1)

    def _build_word_chip_row(self, title: str, trial: TrialRecord, use_response: bool) -> QWidget:
        box = QGroupBox(title)
        row = QHBoxLayout()
        box.setLayout(row)

        if not use_response:
            # word_id는 문제 은행 태깅 규칙상 항상 "w{원문 내 1-based 순번}" 형태다.
            error_by_word_id = {e.word_id: e for e in trial.word_level_errors if e.word_id}
            original_words = trial.original_text.rstrip(".?!").split()
            for i, word in enumerate(original_words, start=1):
                error = error_by_word_id.get(f"w{i}")
                if error is None:
                    row.addWidget(WordChip(word, "correct"))
                else:
                    label = word
                    if error.error_type == "transposition":
                        label = f"{word} (↳{error.response_position or '?'})"
                    row.addWidget(WordChip(label, _error_key_for_word(error)))
        else:
            response_words = trial.stt_text.rstrip(".?!").split() if trial.stt_text.strip() else []
            inserted_forms = {e.response_form for e in trial.word_level_errors if e.error_type == "insertion"}
            if not response_words:
                row.addWidget(WordChip("(무응답)", "unrelated"))
            for word in response_words:
                key = "insertion" if word in inserted_forms else "correct"
                row.addWidget(WordChip(word, key))

        row.addStretch(1)
        return box

    def _build_error_summary(self, trial: TrialRecord) -> QWidget:
        box = QGroupBox("오류 분석 요약")
        layout = QHBoxLayout()
        box.setLayout(layout)

        counts: dict[str, int] = {}
        for error in trial.word_level_errors:
            key = _error_key_for_word(error)
            counts[key] = counts.get(key, 0) + 1

        if not counts:
            layout.addWidget(QLabel("오류 없음 (완전 정반응)"))
        for key, count in counts.items():
            label_ko = ERROR_TYPE_LABELS_KO.get(key, key)
            layout.addWidget(MetricCard(str(count), label_ko))
        return box

    def _build_semantic_review_panel(self, trial: TrialRecord) -> QWidget:
        box = QGroupBox("의미 유사도 판정 (무관 후보 변형 오류만 해당)")
        grid = QGridLayout()
        box.setLayout(grid)

        candidates = [
            e
            for e in trial.word_level_errors
            if e.error_type == "substitution" and e.sub_type not in ("phonetic_similar", "pronunciation_based_correct")
        ]
        if not candidates:
            grid.addWidget(QLabel("판정이 필요한 변형 오류가 없습니다."), 0, 0)
            return box

        for row, error in enumerate(candidates):
            grid.addWidget(QLabel(f"'{error.surface_form}' → '{error.response_form}'"), row, 0)

            radio_row = QWidget()
            radio_layout = QHBoxLayout(radio_row)
            radio_layout.setContentsMargins(0, 0, 0, 0)
            group = QButtonGroup(radio_row)
            self._radio_groups.append(group)

            for grade in (None, 0, 1, 2, 3):
                btn = QRadioButton(_SEMANTIC_GRADE_LABELS[grade])
                btn.setChecked(error.is_semantic_similar == grade)
                group.addButton(btn)
                radio_layout.addWidget(btn)
                btn.toggled.connect(self._make_review_handler(trial.trial_index, error.word_id, grade))

            grid.addWidget(radio_row, row, 1)

        return box

    def _make_review_handler(self, trial_index: int, word_id: str, grade: Optional[int]):
        def handler(checked: bool) -> None:
            if not checked:
                return
            apply_counselor_semantic_review(self.session_id, trial_index, word_id, grade)
            self.refresh()

        return handler

    def _build_raw_data_panel(self, trial: TrialRecord) -> QWidget:
        box = QGroupBox("원시 데이터 / STT 신뢰도")
        form = QFormLayout()
        box.setLayout(form)

        form.addRow("신호음 시각", QLabel(trial.signal_timestamp))
        form.addRow("VAD 발화 시작 감지 시각", QLabel(trial.speech_start_timestamp or "(감지 안 됨)"))

        confidences = [e.stt_confidence for e in trial.word_level_errors if e.stt_confidence is not None]
        if confidences:
            conf_text = ", ".join(f"{c:.2f}" for c in confidences)
        else:
            conf_text = "이 세션의 STT 엔진은 confidence를 제공하지 않음"
        confidence_label = QLabel(conf_text)
        confidence_label.setWordWrap(True)
        form.addRow("단어별 confidence", confidence_label)

        policy_label = QLabel(VOICE_DATA_POLICY_NOTICE)
        policy_label.setWordWrap(True)
        policy_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; {css('small')}")
        form.addRow("음성 원본 저장 여부", policy_label)

        return box
