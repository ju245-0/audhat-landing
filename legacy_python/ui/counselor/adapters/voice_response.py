"""voice_response(목소리 반응하기) 상담가 ReportAdapter.

목소리 반응하기 상담가 명세가 아직 없어 문구·임계값은 [가정]이다(integration_conflicts.md 참고).
입력 중복 기록이 의심되는 세션(같은 발화에서 같은 키가 1ms 이내에 두 번 기록)은 반응시간·정확도·추가 오류를
"해석 불가(입력 중복 기록)"로 표시하고 저장된 값은 건드리지 않는다.
"""
from __future__ import annotations

from PyQt5.QtWidgets import QGroupBox, QLabel, QScrollArea, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from core.integration import config as integration_config
from core.integration.adapters.voice_response import ACTIVITY_ID, DUPLICATE_LABEL
from core.integration.contracts import SEMANTIC_COLORS, ErrorCategorySpec, MetricSpec
from core.integration.report import MetricValue, ReportContext
from reports.view_session import ProblemPanel
from ui.counselor.report_adapter import NO_RECORD_TEXT, CardSpec, CounselorReportAdapter
from ui.counselor.widgets_common import CaptionLabel

OUTCOME_LABELS = {
    "correct": "정답", "incorrect": "오답 키", "late_correct": "늦은 정답", "late_incorrect": "늦은 오답 키",
    "miss": "입력 없음", "out_of_window_incorrect": "시간 밖 입력",
}
# 오류 범주 매핑: 활동 결과 라벨 -> 공통 의미 범주
CATEGORY_OF_OUTCOME = {
    "Correct": "correct", "Incorrect": "substitution", "Late_Incorrect": "substitution", "Miss": "omission",
    "Out_of_window_Incorrect": "other", "Late_Correct": "other",
}
CATEGORY_LABELS_KO = {"correct": "정답", "omission": "입력 없음", "commission": "추가 입력", "substitution": "오답 키",
                      "ordering": "순서", "other": "늦은 정답·시간 밖"}
ERROR_CATEGORIES = tuple(
    ErrorCategorySpec(name, OUTCOME_LABELS[name.lower()], category) for name, category in CATEGORY_OF_OUTCOME.items()
) + (ErrorCategorySpec("additional_error", "추가 입력", "commission"),)

_LIMITATIONS = (
    "이 활동의 점수는 참고용 지표이며 임상적 결론을 대신하지 않음",
    "문항 수가 적어 비율은 경향을 보는 용도로만 참고해야 함",
    "반응시간은 오디오 출력 지연 추정에 의존하므로 장치에 따라 오차가 있을 수 있음",
    "늦은 정답(0.8~1.0초)은 정반응률의 분자에 넣지 않고 분모에만 넣으며 별도 비율로 표시함",
    "같은 발화에서 같은 키가 1ms 이내에 중복 기록된 세션은 반응시간·정확도·추가 오류를 해석할 수 없음",
    "이 활동에는 난이도 구분이 없어 난이도 열은 비어 있음",
)
TIMING_NOTE = "참고용"


def _duplicate(ctx: ReportContext) -> bool:
    if ctx.result and ctx.result.settings_snapshot.get("duplicate_input_suspected"):
        return True
    return any((t.detail or {}).get("duplicate_input") for t in ctx.trials)


def _unreadable() -> MetricValue:
    return MetricValue(unavailable_reason=DUPLICATE_LABEL)


def _outcomes(ctx: ReportContext) -> dict[str, int]:
    counts: dict[str, int] = {}
    for t in ctx.valid_trials:
        name = (t.detail or {}).get("primary_outcome")
        if name:
            counts[name] = counts.get(name, 0) + 1
    return counts


def _summary_metric(ctx: ReportContext, key):
    return (ctx.summary.metrics.get(key) if ctx.summary else None)


def _rate_value(ctx, name: str, label: str = "") -> MetricValue:
    if _duplicate(ctx):
        return _unreadable()
    n = len(ctx.valid_trials)
    if not n:
        return MetricValue(unavailable_reason="데이터 부족")
    value = _outcomes(ctx).get(name, 0) / n * 100
    return MetricValue(value=value, text=f"{value:.0f}%{label}", n=n)


def _accuracy(ctx):
    return _rate_value(ctx, "Correct")


def _late_correct(ctx):
    return _rate_value(ctx, "Late_Correct")


def _miss(ctx):
    n = len(ctx.valid_trials)
    if not n:
        return MetricValue(unavailable_reason="데이터 부족")
    value = _outcomes(ctx).get("Miss", 0) / n * 100
    return MetricValue(value=value, text=f"{value:.0f}%", n=n)


def _rt_correct(ctx):
    if _duplicate(ctx):
        return _unreadable()
    values = [t.response_delay_sec * 1000 for t in ctx.valid_trials
              if (t.detail or {}).get("primary_outcome") == "Correct" and t.response_delay_sec is not None]
    if not values:
        return MetricValue(unavailable_reason="정답 반응이 없음")
    from statistics import fmean, median

    return MetricValue(text=f"평균 {fmean(values):.0f}ms · 중앙값 {median(values):.0f}ms ({TIMING_NOTE})", n=len(values))


def _additional_errors(ctx):
    if _duplicate(ctx):
        return _unreadable()
    contexts = _summary_metric(ctx, "additional_error_contexts")
    if contexts is None:
        return MetricValue(unavailable_reason=NO_RECORD_TEXT)
    total = sum(contexts.values())
    return MetricValue(text=f"{total}건 (전환 후 추가 {contexts.get('post_primary', 0)} · 첫 발화 "
                            f"{contexts.get('first_utterance', 0)} · 전환 아닌 발화 {contexts.get('non_transition', 0)})",
                       n=_summary_metric(ctx, "transition_count"))


def _correct_rejection(ctx):
    if _duplicate(ctx):
        return _unreadable()
    non = _summary_metric(ctx, "non_transition_count")
    if not non:
        return MetricValue(unavailable_reason="데이터 부족")
    rejected = _summary_metric(ctx, "correct_rejection_count") or 0
    return MetricValue(value=rejected / non * 100, text=f"{rejected / non * 100:.0f}%", n=non)


def _outcome_distribution(ctx):
    counts = _outcomes(ctx)
    if not counts:
        return MetricValue(unavailable_reason="데이터 부족")
    return MetricValue(text=" · ".join(f"{OUTCOME_LABELS[k.lower()]} {v}" for k, v in counts.items()), n=sum(counts.values()))


def _problems(ctx: ReportContext) -> list[dict]:
    return _summary_metric(ctx, "problems") or []


class VoiceResponseReportAdapter(CounselorReportAdapter):
    activity_id = ACTIVITY_ID
    score_label = "화자 전환 정반응률"
    block_extra_header = "정반응/전환"
    has_observation_templates = True
    limitation_texts = _LIMITATIONS
    error_categories = ERROR_CATEGORIES

    metrics = (
        MetricSpec("transition_accuracy", "화자 전환 정반응률", None, "main", _accuracy, ("overview",), "자체 설계"),
        MetricSpec("late_correct_rate", "늦은 정답 비율", None, "sub", _late_correct, ("overview",), "자체 설계",
                   "분모에는 포함되고 정반응률 분자에는 들어가지 않음"),
        MetricSpec("rt_correct", "정답 반응시간", None, "sub", _rt_correct, ("overview",), "자체 설계",
                   "오디오 출력 지연 추정에 의존함"),
        MetricSpec("miss_rate", "입력 없음 비율", None, "sub", _miss, ("overview",), "자체 설계"),
        MetricSpec("additional_errors", "추가 입력", None, "sub", _additional_errors, ("overview",), "자체 설계"),
        MetricSpec("correct_rejection", "전환이 아닌 발화에서 입력하지 않은 비율", None, "observe", _correct_rejection,
                   ("overview",), "자체 설계"),
        MetricSpec("outcome_distribution", "결과 분포", None, "observe", _outcome_distribution, ("overview",), "자체 설계"),
    )

    # ------------------------------------------------------------ 개요
    def planned_trial_count(self, ctx: ReportContext) -> int | None:
        return None  # 기록 단위가 문제 수와 달라(문제 1개에 여러 기회/전환) 계획 문제 수와 비교하지 않고 기록된 문항 수를 쓴다

    def overview_warnings(self, ctx: ReportContext) -> list[str]:
        warnings = []
        if _duplicate(ctx):
            warnings.append(f"입력이 중복 기록된 것으로 보여 반응시간·정확도·추가 입력을 해석할 수 없음 ({DUPLICATE_LABEL})")
        n = len(ctx.valid_trials)
        if n and _outcomes(ctx).get("Miss", 0) / n >= integration_config.VOICE_MISS_WARN_RATIO:
            warnings.append("화자 전환 중 입력이 없는 비율이 높음: 입력 환경 확인 필요")
        return warnings

    # ------------------------------------------------------------ 원자료 / 목록
    def raw_table(self, ctx: ReportContext):
        """원자료는 가공하지 않는다(입력 중복 의심 세션도 저장된 값 그대로 보여 준다)."""
        headers = ["문제", "발화", "화자", "전환", "정답 키", "결과", "첫 반응(ms)", "입력(키@ms)"]
        rows = []
        for problem in _problems(ctx):
            for u in problem["utterances"]:
                presses = " ".join(f"{p['key']}@{p['rt_ms']:.0f}" for p in u["presses"]) or "(없음)"
                rows.append([str(problem["problem_index"] + 1), str(u["index"] + 1), u["speaker"],
                             "예" if u["is_transition"] else "아니오", u["correct_key"] or "-",
                             u["primary_outcome"] or ("무입력(정답)" if u["correct_rejection"] else "추가 입력"),
                             f"{u['first_rt_ms']:.0f}" if u["first_rt_ms"] is not None else "-", presses])
        return headers, rows

    def trial_table(self, ctx: ReportContext):
        duplicate = _duplicate(ctx)
        headers = ["문제", "전환 번호", "바뀐 화자", "정답 키", "결과", "반응시간", "추가 입력"]
        rows, styles = [], []
        for t in ctx.trials:
            rt = t.response_delay_sec
            extra = len((t.detail or {}).get("additional_errors") or [])
            rows.append([f"{t.item_index}번", str(t.trial_index), str(t.condition.get("speaker", NO_RECORD_TEXT)),
                         str(t.condition.get("correct_key") or "-"),
                         DUPLICATE_LABEL if duplicate else OUTCOME_LABELS.get(t.outcome_label or "", t.outcome_label or NO_RECORD_TEXT),
                         DUPLICATE_LABEL if duplicate else (f"{rt * 1000:.0f}ms" if rt is not None else "-"),
                         DUPLICATE_LABEL if duplicate else str(extra)])
            styles.append({} if duplicate or t.score is None else {"score_col": 4, "score": t.score / 100})
        return headers, rows, styles

    # ------------------------------------------------------------ 문항 상세
    def trial_choices(self, ctx: ReportContext) -> list[tuple[str, int]]:
        return [(f"문제 {t.item_index} · 전환 {t.trial_index}", t.trial_index) for t in ctx.trials]

    def timeline_widget(self, problem: dict) -> QWidget:
        """기존 점 지도(ProblemPanel)를 그대로 쓴다: 위 줄 F, 아래 줄 J, 원은 정답 키, 점은 실제 입력."""
        utterances = [{"script_speaker": u["speaker"], "is_transition": u["is_transition"], "correct_key": u["correct_key"]}
                      for u in problem["utterances"]]
        presses = {u["index"]: u["presses"] for u in problem["utterances"]}
        return ProblemPanel(f"문제 {problem['problem_index'] + 1}  ({problem['script_id']})", utterances, presses)

    def trial_detail_widget(self, ctx: ReportContext, trial_index: int) -> QWidget:
        trial = next((t for t in ctx.trials if t.trial_index == trial_index), None)
        box = QWidget()
        layout = QVBoxLayout(box)
        if trial is None:
            layout.addWidget(QLabel("문항을 선택하세요."))
            return box
        problem = next((p for p in _problems(ctx) if p["problem_index"] + 1 == trial.item_index), None)
        duplicate = _duplicate(ctx)
        outcome = DUPLICATE_LABEL if duplicate else OUTCOME_LABELS.get(trial.outcome_label or "", trial.outcome_label)
        rt = trial.response_delay_sec
        layout.addWidget(CaptionLabel(
            f"문제 {trial.item_index} · 화자 {trial.condition.get('prev_speaker')} → {trial.condition.get('speaker')} · "
            f"정답 키 {trial.condition.get('correct_key')} · 결과 {outcome} · 반응시간 "
            + (DUPLICATE_LABEL if duplicate else (f"{rt * 1000:.0f}ms" if rt is not None else "-"))))
        if problem is not None:
            area = QScrollArea()
            area.setWidgetResizable(True)
            area.setMinimumHeight(210)
            area.setWidget(self.timeline_widget(problem))
            layout.addWidget(area)
        layout.addWidget(CaptionLabel("원 = 정답 키, 점 = 실제 입력, 숫자 = 첫 입력의 반응시간(ms), ×N = 추가 입력. "
                                      "시각은 첫 발화 onset 기준 상대값이며 입력이 없는 구간의 위치는 추정"))
        return box

    # ------------------------------------------------------------ 오류 / 세부 분석 / 품질
    def error_distribution(self, ctx: ReportContext):
        if _duplicate(ctx):
            return []
        counts: dict[str, int] = {}
        for name, n in _outcomes(ctx).items():
            category = CATEGORY_OF_OUTCOME.get(name)
            if category:
                counts[category] = counts.get(category, 0) + n
        extra = sum((_summary_metric(ctx, "additional_error_contexts") or {}).values())
        if extra:
            counts["commission"] = counts.get("commission", 0) + extra
        order = ("correct", "omission", "commission", "substitution", "ordering", "other")
        return [(CATEGORY_LABELS_KO[c], counts[c], SEMANTIC_COLORS[c]["fill"]) for c in order if counts.get(c)]

    def _group(self, title: str, lines: list[str]) -> QWidget:
        box = QGroupBox(title)
        layout = QVBoxLayout(box)
        for line in lines:
            label = QLabel(line)
            label.setWordWrap(True)
            layout.addWidget(label)
        return box

    def detail_panels(self, ctx: ReportContext, summary=None) -> list[QWidget]:
        duplicate = _duplicate(ctx)
        counts = _outcomes(ctx)
        n = len(ctx.valid_trials)
        panels = []
        # (1) 결과 분포
        panels.append(self._group("화자 전환 결과 분포", [DUPLICATE_LABEL] if duplicate else
                                  [f"{OUTCOME_LABELS[k.lower()]}: {counts.get(k, 0)}건 (n={n})" for k in
                                   ("Correct", "Late_Correct", "Incorrect", "Late_Incorrect", "Out_of_window_Incorrect", "Miss")]))
        # (2) 반응시간
        rt = _rt_correct(ctx)
        late = _late_correct(ctx)
        panels.append(self._group("반응시간", [f"정답 반응시간: {rt.text or rt.unavailable_reason}",
                                            f"늦은 정답 비율: {late.text or late.unavailable_reason}"]))
        # (3) 추가 입력
        contexts = _summary_metric(ctx, "additional_error_contexts") or {}
        relations = _summary_metric(ctx, "additional_error_relations") or {}
        panels.append(self._group("추가 입력", [DUPLICATE_LABEL] if duplicate else [
            f"전환 후 추가 입력 {contexts.get('post_primary', 0)}건 (같은 키 {relations.get('same_key', 0)} · 다른 키 {relations.get('other_key', 0)})",
            f"첫 발화 입력 {contexts.get('first_utterance', 0)}건 · 전환이 아닌 발화 입력 {contexts.get('non_transition', 0)}건",
            f"전환이 아닌 발화에서 입력하지 않음 {_summary_metric(ctx, 'correct_rejection_count') or 0}"
            f"/{_summary_metric(ctx, 'non_transition_count') or 0}"]))
        # (4) 문제별 표
        table = QTableWidget(len(_problems(ctx)), 4)
        table.setHorizontalHeaderLabels(["문제", "전환 수", "정답", "입력 없음"])
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        for row, problem in enumerate(_problems(ctx)):
            transitions = [u for u in problem["utterances"] if u["is_transition"]]
            cells = [f"{problem['problem_index'] + 1}번", str(len(transitions)),
                     DUPLICATE_LABEL if duplicate else str(sum(1 for u in transitions if u["primary_outcome"] == "Correct")),
                     str(sum(1 for u in transitions if u["primary_outcome"] == "Miss"))]
            for column, value in enumerate(cells):
                table.setItem(row, column, QTableWidgetItem(value))
        by_problem = QGroupBox("문제별 요약")
        QVBoxLayout(by_problem).addWidget(table)
        panels.append(by_problem)
        return panels

    def block_table_extra(self, ctx: ReportContext):
        extra = {}
        for block in sorted({t.block_index for t in ctx.valid_trials}):
            group = [t for t in ctx.valid_trials if t.block_index == block]
            extra[block] = DUPLICATE_LABEL if _duplicate(ctx) else (
                f"{sum(1 for t in group if (t.detail or {}).get('primary_outcome') == 'Correct')}/{len(group)}")
        return extra

    def quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        valid = ctx.valid_trials
        implausible = sum(1 for t in valid if (t.detail or {}).get("rt_implausible"))
        return [
            CardSpec(str(len(valid)), "완료 전환 사건"),
            CardSpec("의심됨" if _duplicate(ctx) else "없음", "입력 중복 기록"),
            CardSpec(str(implausible), "너무 빠른 입력(신뢰도 낮음)"),
            CardSpec(str(_outcomes(ctx).get("Miss", 0)), "입력 없음"),
        ]

    def quality_issues(self, ctx: ReportContext) -> list[tuple]:
        rows = []
        if _duplicate(ctx):
            first = ctx.trials[0].trial_index if ctx.trials else "-"
            rows.append((first, "입력 중복 기록", "같은 발화에서 같은 키가 1ms 이내에 두 번 기록됨",
                         f"반응시간·정확도·추가 입력은 {DUPLICATE_LABEL}로 표시하며 기록은 그대로 보존됨"))
        for t in ctx.valid_trials:
            if (t.detail or {}).get("rt_implausible"):
                rows.append((t.trial_index, "너무 빠른 입력", "첫 입력이 발화 시작 후 150ms 이내",
                             "발화 전 입력이거나 이전 발화에 대한 반응일 수 있음"))
        return rows

    # ------------------------------------------------------------ 요약 / 추이
    def observations(self, ctx: ReportContext) -> list[tuple[str, bool]]:
        if _duplicate(ctx):
            return []
        n = len(ctx.valid_trials)
        counts = _outcomes(ctx)
        out: list[tuple[str, bool]] = []
        if n and counts.get("Miss", 0) / n >= integration_config.VOICE_MISS_WARN_RATIO:
            out.append(("화자가 바뀐 지점에서 입력이 없는 비율이 높게 관찰됨", False))
        if counts.get("Late_Correct", 0):
            out.append(("화자가 바뀐 뒤 늦게(0.8~1.0초) 입력된 정답이 관찰됨", False))
        if counts.get("Incorrect", 0) + counts.get("Late_Incorrect", 0):
            out.append(("화자 전환에서 정답과 다른 키 입력이 관찰됨", False))
        contexts = _summary_metric(ctx, "additional_error_contexts") or {}
        if contexts.get("non_transition", 0) + contexts.get("first_utterance", 0):
            out.append(("화자가 바뀌지 않은 구간에서의 추가 입력이 관찰됨", False))
        return out

    def trend_value(self, ctx: ReportContext) -> float | None:
        if _duplicate(ctx):
            return None
        return super().trend_value(ctx)

    def trend_ylabel(self) -> str:
        return "화자 전환 정반응률(%)"
