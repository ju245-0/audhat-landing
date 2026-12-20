"""recall_answer(기억하고 답변하기) 상담가 ReportAdapter (기본형).

공통 CommonTrial(detail)만으로 그린다. 활동이 기록하지 않는 값(질문 재생 시작 시각 기반 시간, 검토 사유, 키 이벤트)은
추정하지 않고 "기록 없음"으로 표시한다. 상담가 정정 입력(D15)은 아직 없다.
"""
from __future__ import annotations

from statistics import median

from PyQt5.QtWidgets import QFormLayout, QGroupBox, QLabel, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from core.integration.adapters.recall_answer import ACTIVITY_ID
from core.integration.contracts import SEMANTIC_COLORS, MetricSpec
from core.integration.report import MetricValue, ReportContext
from ui.counselor.report_adapter import NO_RECORD_TEXT, CardSpec, CounselorReportAdapter

# 상담가 화면에는 진단 단정 표현이 들어가면 안 되므로(금지어: "진단", "판정" 등) 한계 문구도 관찰형으로 쓴다.
_LIMITATIONS = (
    "이 활동의 점수는 참고용 지표이며 임상적 결론을 대신하지 않음",
    "문항 수가 적고 일부 채점 규칙(조사, 동의어, 숫자 표기)이 잠정적임",
    "임계값과 혼동어 사전은 파일럿 전 초기값임",
    "응답 시간은 타이핑 속도의 영향을 받음",
    "오류 유형은 오타, 오청, 오기억을 구분하지 못함",
)
_STATUS_LABELS = {"correct": "정답", "partial": "부분", "incorrect": "오답", "dont_know": "모름", "timeout": "timeout"}
# 오류 범주 매핑(통합 프롬프트 7-2): 활동 status/error_type -> 공통 의미 범주
_CATEGORY_OF_STATUS = {"correct": "correct", "partial": "omission", "timeout": "omission", "dont_know": "other"}
_CATEGORY_OF_ERROR = {
    "mentioned_other": "substitution", "cross_info": "substitution", "pre_change": "substitution", "not_mentioned": "substitution", "listening_confusion_candidate": "substitution",
    "input_error_candidate": "substitution", "spelling_similar_unclassified": "substitution", "pending_synonym": "other",
}
_CATEGORY_LABELS = {"correct": "정반응", "omission": "누락", "substitution": "대체·오답", "other": "기타"}


def _detail(trial, key):
    return (trial.detail or {}).get(key)


def _category(trial) -> str:
    if trial.outcome_label in _CATEGORY_OF_STATUS:
        return _CATEGORY_OF_STATUS[trial.outcome_label]
    return _CATEGORY_OF_ERROR.get(_detail(trial, "error_type") or "", "substitution")


def _canonical(question_id: str) -> str:
    try:
        from activities.recall_answer.question_bank import lookup_questions

        question = next(q for q in lookup_questions() if q.question_id == question_id)
        return ", ".join(unit.canonical for unit in question.units)
    except Exception:
        return NO_RECORD_TEXT


def _score_rate(ctx: ReportContext) -> MetricValue:
    valid = ctx.valid_trials
    scores = [t.score for t in valid if t.score is not None]
    if not scores:
        return MetricValue(unavailable_reason="유효 문항이 없음")
    total = sum(scores) / 100
    return MetricValue(value=sum(scores) / len(scores), text=f"{total:g}/{len(scores)}", n=len(scores))


def _count(label_key):
    return lambda ctx: MetricValue(
        text=str(sum(1 for t in ctx.valid_trials if t.outcome_label == label_key)), n=len(ctx.valid_trials))


def _first_key_range(ctx: ReportContext) -> MetricValue:
    values = [_detail(t, "first_key_latency_ms") for t in ctx.valid_trials]
    values = [v / 1000 for v in values if v is not None]
    if not values:
        return MetricValue(unavailable_reason="키 입력 기록 없음")
    return MetricValue(text=f"중앙값 {median(values):.1f}초 (범위 {min(values):.1f}~{max(values):.1f}초)", n=len(values))


def _auto_cut_ratio(ctx: ReportContext) -> MetricValue:
    valid = ctx.valid_trials
    if not valid:
        return MetricValue(unavailable_reason="유효 문항이 없음")
    cut = sum(1 for t in valid if _detail(t, "auto_cut"))
    return MetricValue(text=f"{cut / len(valid) * 100:.0f}% ({cut}/{len(valid)})", n=len(valid))


def _median_ms(key):
    def compute(ctx: ReportContext) -> MetricValue:
        values = [v / 1000 for v in (_detail(t, key) for t in ctx.valid_trials) if v is not None]
        return MetricValue(text=f"중앙값 {median(values):.1f}초", n=len(values)) if values else MetricValue(
            unavailable_reason=NO_RECORD_TEXT)

    return compute


def _review_count(ctx: ReportContext) -> MetricValue:
    return MetricValue(text=str(sum(1 for t in ctx.valid_trials if _detail(t, "needs_review"))), n=len(ctx.valid_trials))


class RecallAnswerReportAdapter(CounselorReportAdapter):
    activity_id = ACTIVITY_ID
    limitation_texts = _LIMITATIONS

    metrics = (
        MetricSpec("score_rate", "총점/만점", "청각-언어 기억·재현", "main", _score_rate, ("overview",), "자체 설계",
                   "문항 수가 적어 단독 해석은 참고"),
        MetricSpec("n_correct", "정답", None, "sub", _count("correct"), ("overview",), "채점 규칙"),
        MetricSpec("n_partial", "부분", None, "sub", _count("partial"), ("overview",), "채점 규칙"),
        MetricSpec("n_incorrect", "오답", None, "sub", _count("incorrect"), ("overview",), "채점 규칙"),
        MetricSpec("n_dont_know", "모름", None, "sub", _count("dont_know"), ("overview",), "채점 규칙"),
        MetricSpec("n_timeout", "timeout", None, "sub", _count("timeout"), ("overview",), "채점 규칙"),
        MetricSpec("first_key_latency", "첫 키 입력 지연", None, "observe", _first_key_range, ("overview",), "참고 지표"),
        MetricSpec("auto_cut_ratio", "10초 자동 제출 비율", None, "observe", _auto_cut_ratio, ("overview",), "참고 지표"),
        MetricSpec("submit_time", "제출 시간", None, "raw", _median_ms("submit_latency_ms"), ("overview",), "점수 아님"),
        MetricSpec("typing_time", "타이핑 시간", None, "raw", _median_ms("typing_duration_ms"), ("overview",), "점수 아님"),
        MetricSpec("review_count", "검토 대기 문항 수", None, "raw", _review_count, ("overview",), "점수 아님"),
    )

    # ------------------------------------------------------------ 개요 / 목록
    def planned_trial_count(self, ctx: ReportContext) -> int | None:
        settings = ctx.settings()
        if settings.get("planned_questions"):
            return int(settings["planned_questions"])
        if settings.get("block_count") and settings.get("questions_per_block"):
            return settings["block_count"] * settings["questions_per_block"]  # 이야기 1개당 질문 수 x 블록 수
        return super().planned_trial_count(ctx)

    def raw_table(self, ctx: ReportContext):
        headers = ["문항", "정답", "원문 입력", "채점 결과", "오류 후보", "flag"]
        rows = []
        for t in ctx.trials:
            rows.append([str(t.trial_index), _canonical(t.stimulus_id or ""), _detail(t, "response_text_raw") or "(무응답)",
                         t.outcome_label or NO_RECORD_TEXT, _detail(t, "error_type") or "-",
                         "검토 필요" if _detail(t, "needs_review") else "-"])
        return headers, rows

    def trial_table(self, ctx: ReportContext):
        headers = ["문항", "질문 유형", "답 범주", "점수", "결과", "첫 키 지연", "제출 시간", "검토"]
        rows, styles = [], []
        for t in ctx.trials:
            first = _detail(t, "first_key_latency_ms")
            submit = _detail(t, "submit_latency_ms")
            rows.append([str(t.trial_index), t.condition.get("question_type", NO_RECORD_TEXT),
                         t.condition.get("answer_category", NO_RECORD_TEXT),
                         f"{t.score:.0f}" if t.score is not None else "-", "무효" if t.invalid else (t.outcome_label or "-"),
                         f"{first / 1000:.1f}초" if first is not None else "-",
                         f"{submit / 1000:.1f}초" if submit is not None else "-",
                         "필요" if _detail(t, "needs_review") else ""])
            styles.append({"score_col": 3, "score": (t.score or 0) / 100} if t.score is not None else {})
        return headers, rows, styles

    # ------------------------------------------------------------ 문항 상세
    def trial_detail_widget(self, ctx: ReportContext, trial_index: int) -> QWidget:
        trial = next((t for t in ctx.trials if t.trial_index == trial_index), None)
        box = QWidget()
        layout = QVBoxLayout(box)
        if trial is None:
            layout.addWidget(QLabel("문항을 선택하세요."))
            return box
        group = QGroupBox(f"문항 {trial.trial_index} 상세")
        form = QFormLayout(group)
        form.addRow("정답", QLabel(_canonical(trial.stimulus_id or "")))
        form.addRow("원문 입력", QLabel(_detail(trial, "response_text_raw") or "(무응답)"))
        form.addRow("단위별 일치", QLabel(f"입력 단위 {_detail(trial, 'response_units') or []} / 일치 {_detail(trial, 'matched_units') or []}"))
        form.addRow("채점 결과", QLabel(f"{trial.outcome_label or NO_RECORD_TEXT} · 점수 {trial.score if trial.score is not None else NO_RECORD_TEXT}"))
        form.addRow("오류 후보", QLabel(str(_detail(trial, "error_type") or "-")))
        form.addRow("검토 사유", QLabel(NO_RECORD_TEXT))  # 활동이 review_reasons를 저장하지 않는다
        t0, first, submit = _detail(trial, "t0_ms"), _detail(trial, "first_key_ms"), _detail(trial, "submit_ms")
        if t0 is not None and submit is not None:
            first_text = f"{(first - t0) / 1000:.2f}초" if first is not None else "입력 없음"
            form.addRow("시각 타임라인", QLabel(f"t0(질문 종료) 0.00초 → 첫 키 {first_text} → 제출 {(submit - t0) / 1000:.2f}초"))
        else:
            form.addRow("시각 타임라인", QLabel(NO_RECORD_TEXT))
        form.addRow("질문 재생 시작~제출", QLabel(NO_RECORD_TEXT))
        layout.addWidget(group)
        return box

    # ------------------------------------------------------------ 오류 / 세부 / 품질
    def error_distribution(self, ctx: ReportContext):
        counts: dict[str, int] = {}
        for t in ctx.valid_trials:
            counts[_category(t)] = counts.get(_category(t), 0) + 1
        return [(_CATEGORY_LABELS[c], counts[c], SEMANTIC_COLORS[c]["fill"]) for c in ("correct", "omission", "substitution", "other")
                if c in counts]

    def _group_table(self, title: str, groups: dict[str, list]) -> QWidget:
        box = QGroupBox(title)
        layout = QVBoxLayout(box)
        table = QTableWidget(len(groups), 3)
        table.setHorizontalHeaderLabels(["구분", "정답률", "문항 수(n)"])
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        for row, (name, trials) in enumerate(groups.items()):
            rate = sum(1 for t in trials if t.outcome_label == "correct") / len(trials) * 100
            table.setItem(row, 0, QTableWidgetItem(name))
            table.setItem(row, 1, QTableWidgetItem(f"{rate:.0f}%"))
            table.setItem(row, 2, QTableWidgetItem(str(len(trials))))
        table.resizeColumnsToContents()
        layout.addWidget(table)
        return box

    def detail_panels(self, ctx: ReportContext, summary=None) -> list[QWidget]:
        valid = ctx.valid_trials
        by_type: dict[str, list] = {}
        by_category: dict[str, list] = {}
        for t in valid:
            by_type.setdefault(t.condition.get("question_type", NO_RECORD_TEXT), []).append(t)
            by_category.setdefault(t.condition.get("answer_category", NO_RECORD_TEXT), []).append(t)
        panels = []
        if by_type:
            panels.append(self._group_table("질문 유형별 정답률", by_type))
            panels.append(self._group_table("답 범주별 정답률", by_category))
        blocks = sorted({t.block_index for t in valid})
        comparison = QGroupBox("블록·질문 위치 비교")
        text = QLabel(
            "질문 1 vs 질문 2, 초반 vs 후반 블록 비교는 이 분량(블록 수, 질문 수)에서는 해당 없음" if len(blocks) < 2
            else "블록이 둘 이상이지만 표본이 작아 비교 수치는 표시하지 않음")
        text.setWordWrap(True)
        QVBoxLayout(comparison).addWidget(text)
        panels.append(comparison)
        review = [t for t in valid if _detail(t, "needs_review")]
        flags = QGroupBox("검토 대기(needs_review) 문항")
        flags_layout = QVBoxLayout(flags)
        flags_layout.addWidget(QLabel(f"{len(review)}개 · 검토 사유는 {NO_RECORD_TEXT}(활동이 저장하지 않음)"))
        panels.append(flags)
        return panels

    def quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        base = super().quality_cards(ctx)
        review = sum(1 for t in ctx.valid_trials if _detail(t, "needs_review"))
        return base + [CardSpec(str(review), "검토 대기 문항")]

    def overview_warnings(self, ctx: ReportContext) -> list[str]:
        from core.integration import config as integration_config

        valid = ctx.valid_trials
        warnings = []
        if valid:
            cut = sum(1 for t in valid if _detail(t, "auto_cut")) / len(valid)
            timeout = sum(1 for t in valid if t.outcome_label == "timeout" and _detail(t, "first_key_ms") is None) / len(valid)
            if cut >= integration_config.RECALL_AUTO_CUT_WARN_RATIO:
                warnings.append("10초 자동 제출 비율이 높아 응답 시간 해석에 주의가 필요함")
            if timeout >= integration_config.RECALL_TIMEOUT_WARN_RATIO:
                warnings.append("키 입력 없는 timeout 비율이 높아 결과 해석에 주의가 필요함")
        return warnings

    def quality_issues(self, ctx: ReportContext) -> list[tuple]:
        rows = super().quality_issues(ctx)
        for t in ctx.valid_trials:
            if _detail(t, "needs_review"):
                rows.append((t.trial_index, "검토 필요", "자동 채점에 영향을 줄 수 있는 판정", "상담가 확인 권장"))
        return rows
