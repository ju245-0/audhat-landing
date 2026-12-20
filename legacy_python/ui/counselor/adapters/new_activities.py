"""새 활동 3개(청기백기, 모양 방향 바꾸기, 소음 속 듣기)의 상담가 ReportAdapter.

시행 단위 기록(trials.json)에서 원지표(비율, 반응시간, 횟수)와 오류 유형 건수를 보여 주고 점수 하나로 합치지 않는다.
- 난이도: 모든 시행 행과 개요에 플레이한 난이도(레벨 또는 프리셋)를 적는다. 난이도가 다른 값은 서로 바로 비교하지 않는다.
- 연습: 연습 시행은 모든 지표와 통계에서 빼고, 문항 목록에는 "연습"으로 표시해 남긴다(무효 문항으로 저장되어 공통 집계에서 빠진다).
- 요소 점수는 여기서 만들지 않는다(요소 화면이 정규화한 지표와 가중치 현황으로 계산한다).
"""
from __future__ import annotations

from core.constructs import indicators as construct_indicators
from core.constructs import matrix as construct_matrix
from core.integration.contracts import SEMANTIC_COLORS, ErrorCategorySpec, MetricSpec
from core.integration.report import MetricValue, ReportContext
from ui.counselor.report_adapter import NO_RECORD_TEXT, CardSpec, CounselorReportAdapter

PRACTICE_LABEL = "연습"

ERROR_LABELS = {
    "cheongbaek_flags": {"COR": ("정반응", "correct"), "OMI": ("누락(무반응)", "omission"), "NEGV": ("부정 위반", "commission"), "FLG": ("깃발 오류", "substitution"),
                         "DIR": ("방향 오류", "substitution"), "FLD": ("깃발+방향 오류", "substitution"), "ORD": ("순서 오류", "ordering"),
                         "LAT": ("지연 반응", "other"), "EXT": ("추가 입력", "commission")},
    "shape_direction_switch": {"COR": ("정반응", "correct"), "SWF": ("전환 실패", "substitution"), "RMF": ("규칙 유지 실패", "substitution"), "WRL": ("규칙 내 오답", "substitution"),
                               "OMI": ("누락(무반응)", "omission"), "EARLY": ("조기 반응", "commission"), "LATE": ("지연 반응", "other")},
    "listening_in_noise": {"correct": ("정답", "correct"), "partial": ("부분 정답", "omission"), "incorrect": ("오답", "substitution"),
                           "timeout": ("시간 초과", "omission"), "dont_know": ("모름", "omission")},
}
LISTENING_ERROR_TYPES = {"pre_change": "변경 전 정보 응답", "cross_info": "다른 정보 혼동", "not_mentioned": "언급 없는 답", "spelling_similar_unclassified": "철자 비슷(미분류)",
                         "listening_confusion_candidate": "비슷하게 들리는 말", "input_error_candidate": "입력 오류 가능", "pending_synonym": "동의어 후보"}


def _level_text(ctx: ReportContext) -> str:
    snap = ctx.settings().get("difficulty") or {}
    if snap.get("level") is not None:
        params = snap.get("params") or {}
        return f"레벨 {snap['level']}" + (f" ({', '.join(f'{k} {v}' for k, v in params.items())})" if params else "")
    return str(snap.get("preset") or NO_RECORD_TEXT)


def _is_practice(trial) -> bool:
    return bool((trial.condition or {}).get("practice") or (trial.detail or {}).get("practice") or trial.invalid_reason == PRACTICE_LABEL)


def _unit_text(unit: str, value) -> str:
    if value is None:
        return "데이터 부족"
    return {"percent": f"{value:.0f}%", "ms": f"{value:.0f} ms", "count": f"{value:.0f}회", "ratio": f"{value:.2f}"}.get(unit, f"{value:.2f}")


def _metric(activity_id: str, indicator: dict):
    def compute(ctx: ReportContext) -> MetricValue:
        values = construct_indicators.from_trials(activity_id, ctx.trials)
        value = values.get(indicator["id"])
        n = len(construct_indicators.details_of(ctx.trials))
        if value is None:
            return MetricValue(unavailable_reason="데이터 부족")
        return MetricValue(value=value if indicator.get("unit") == "percent" else None, text=_unit_text(indicator.get("unit", ""), value), n=n)

    return compute


def _specs(activity_id: str) -> tuple[MetricSpec, ...]:
    catalog = construct_matrix.load_catalog()
    entry = catalog["activities"][activity_id]
    out = []
    for i, ind in enumerate(list(entry["indicators"]) + list(catalog.get("common_indicators", []))):
        out.append(MetricSpec(ind["id"], ind["label"], None, "main" if i == 0 else "sub", _metric(activity_id, ind), ("overview",), "자체 설계",
                              "원지표입니다. 점수 하나로 합치지 않고 난이도가 다른 값은 바로 비교하지 않습니다."))
    return tuple(out)


_LIMITATIONS = (
    "이 활동은 새로 만든 활동이라 기준값과 가중치가 확정되기 전입니다. 원지표와 오류 유형 건수를 있는 그대로 보세요.",
    "난이도(레벨)가 다른 기록의 값은 바로 비교하지 않습니다.",
    "연습 시행은 모든 지표에서 빠지고 문항 목록에만 '연습'으로 남습니다.",
)


class NewActivityReportAdapter(CounselorReportAdapter):
    activity_id: str = ""
    score_label = "정확도"
    block_extra_header = "정답 비율"
    limitation_texts = _LIMITATIONS

    def __init__(self, activity_id: str):
        self.activity_id = activity_id
        self.metrics = _specs(activity_id)
        self.error_categories = tuple(ErrorCategorySpec(code, label, cat) for code, (label, cat) in ERROR_LABELS[activity_id].items())
        self._labels = ERROR_LABELS[activity_id]

    # ------------------------------------------------------------ 표
    def _result_name(self, trial) -> str:
        if _is_practice(trial):
            return PRACTICE_LABEL
        code = trial.outcome_label or ""
        if self.activity_id == "listening_in_noise":
            error = (trial.detail or {}).get("error_type")
            if error:
                return LISTENING_ERROR_TYPES.get(error, error)
        label = self._labels.get(code, (code or NO_RECORD_TEXT, ""))[0]
        sub = (trial.detail or {}).get("sub")
        return label + (f" ({'성급' if sub == 'hasty' else '이해 실패'})" if code == "NEGV" and sub else "")

    def _level(self, trial) -> str:
        return "-" if trial.difficulty_level is None else f"레벨 {trial.difficulty_level}"

    def trial_table(self, ctx: ReportContext):
        headers = ["번호", "자극", "난이도", "결과", "반응시간"]
        rows, styles = [], []
        for t in ctx.trials:
            practice = _is_practice(t)
            stimulus = (t.detail or {}).get("text") or (t.detail or {}).get("stimulus") or t.stimulus_id or ""
            rt = (t.detail or {}).get("rt_ms")
            rows.append([f"연습 {-t.trial_index}" if practice and t.trial_index < 0 else str(t.trial_index), str(stimulus), self._level(t), self._result_name(t),
                         "-" if rt is None and t.response_delay_sec is None else f"{(rt if rt is not None else t.response_delay_sec * 1000):.0f} ms"])
            styles.append({} if practice or t.score is None else {"score_col": 3, "score": t.score / 100})
        return headers, rows, styles

    def raw_table(self, ctx: ReportContext):
        headers = ["번호", "자극", "난이도", "결과", "누른 키 / 응답", "반응시간", "비고"]
        rows = []
        for t in ctx.trials:
            d = t.detail or {}
            pressed = d.get("pressed") or d.get("response_text_raw") or ""
            pressed = " ".join(pressed) if isinstance(pressed, list) else str(pressed)
            rt = d.get("rt_ms")
            note = PRACTICE_LABEL if _is_practice(t) else (d.get("decision_source") and f"결정점 {d['decision_source']}") or ""
            rows.append([str(t.trial_index), str(d.get("text") or d.get("stimulus") or t.stimulus_id or ""), self._level(t), self._result_name(t), pressed,
                         "-" if rt is None else f"{rt:.0f} ms", note])
        return headers, rows

    def quality_issues(self, ctx: ReportContext) -> list[tuple]:
        return [(t.trial_index, PRACTICE_LABEL if _is_practice(t) else "무효 문항", "" if _is_practice(t) else (t.invalid_reason or NO_RECORD_TEXT), "")
                for t in ctx.trials if t.invalid]

    def error_distribution(self, ctx: ReportContext) -> list[tuple[str, int, str]]:
        counts: dict[str, int] = {}
        for t in construct_indicators_details(ctx):
            name = self._result_name(t)
            counts[name] = counts.get(name, 0) + 1
        out = []
        for code, (label, cat) in self._labels.items():
            n = counts.get(label, 0)
            if n:
                out.append((label, n, SEMANTIC_COLORS[cat]["fill"]))
        for name, n in counts.items():
            if name not in {v[0] for v in self._labels.values()}:
                out.append((name, n, SEMANTIC_COLORS["substitution"]["fill"]))
        return out

    def overview_warnings(self, ctx: ReportContext) -> list[str]:
        out = [f"난이도: {_level_text(ctx)} (난이도가 다른 기록의 값은 바로 비교하지 않습니다)"]
        out += list(ctx.result.quality.warnings if ctx.result else [])
        if ctx.result and ctx.result.test_mode:
            out.append("테스트 세션: 주간 집계와 보고서에서 제외됩니다")
        return out

    def quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        practice = sum(1 for t in ctx.trials if _is_practice(t))
        quality = ctx.result.quality if ctx.result else None
        return [CardSpec(str(len(construct_indicators.details_of(ctx.trials))), "점수에 들어간 시행"), CardSpec(str(practice), "연습 시행(제외)"),
                CardSpec(_level_text(ctx), "플레이한 난이도"), CardSpec(str(len(quality.warnings)) if quality else NO_RECORD_TEXT, "주의 사항")]

    def trend_value(self, ctx: ReportContext) -> float | None:
        return construct_indicators.from_trials(self.activity_id, ctx.trials).get("accuracy")


def construct_indicators_details(ctx: ReportContext):
    """연습·무효를 뺀 시행(CommonTrial)."""
    return [t for t in ctx.trials if not t.invalid and not _is_practice(t)]


def adapters() -> dict[str, NewActivityReportAdapter]:
    return {aid: NewActivityReportAdapter(aid) for aid in construct_indicators.NEW_ACTIVITIES}
