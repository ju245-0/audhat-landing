"""song_word(노래 속 단어 찾기) 상담가 ReportAdapter.

원자료 건수(hit/late/miss/추가 입력)와 정답률·적중률 같은 요약 지표가 먼저, 활동 점수(= 정답률)는 참고 요약이다. 점수가 요약 지표를 대신하지 않는다.
세부(오류 분포, 요소별 값, 시행별 판정, 보고 R·N, 임시값 표시)는 "채점 결과(참고용 초안)" 화면이 보여 준다.
"""
from __future__ import annotations

from core.integration.adapters.song_word import ACTIVITY_ID, TEMPORARY_NOTICE, rescore_loaded
from core.integration.contracts import SEMANTIC_COLORS, ErrorCategorySpec, MetricSpec
from core.integration.report import MetricValue, ReportContext
from ui.counselor.report_adapter import NO_RECORD_TEXT, CardSpec, CounselorReportAdapter

OUTCOME_NAMES = {"hit": "hit 제때 반응", "lat": "late 늦은 정반응", "omi": "miss 누락", "extra": "추가 입력"}
ERROR_CATEGORIES = (
    ErrorCategorySpec("OMI", "누락(miss)", "omission"), ErrorCategorySpec("COM", "추가 입력", "commission"),
    ErrorCategorySpec("LAT", "늦은 정반응(late, 일부만 정답으로 인정)", "other"), ErrorCategorySpec("CNT", "등장 횟수 보고 오차", "other"),
)
_LIMITATIONS = (
    "이 활동의 점수는 참고용 지표이며 임상적 결론을 대신하지 않음",
    "hit 범위와 late 범위 길이, late 가중치는 임시값(미확정)일 수 있으며, 확정되면 같은 기록도 다시 계산해야 함",
    "목표 단어 시각을 사람이 확인하기 전(검증 전)의 음원 팩 기록도 일반 기록으로 집계하며, \"검증 전\"으로만 표시함",
    "곡 친숙도, 보컬 두드러짐, 가사 명료도가 누락과 늦은 반응에 영향을 줄 수 있음",
    "사후 보고 오차는 기억 외에 실시간 집계 전략, 주의 이탈, 수량 판단의 영향이 섞여 있어 오차만으로 원인을 단정하지 않음",
    "구간별 기회 수가 적으면 비율이 크게 흔들림",
)


def _counts(ctx: ReportContext) -> dict[str, int]:
    out = {"hit": 0, "lat": 0, "omi": 0, "extra": 0}
    for t in ctx.valid_trials:
        if t.outcome_label in out:
            out[t.outcome_label] += 1
    return out


def _rate(numerator: int, denominator: int, label: str = "") -> MetricValue:
    if not denominator:
        return MetricValue(unavailable_reason="데이터 부족")
    return MetricValue(value=numerator / denominator * 100, text=f"{numerator / denominator * 100:.0f}%{label}", n=denominator)


def _targets(c: dict) -> int:
    return c["hit"] + c["lat"] + c["omi"]


def _late_weight() -> float:
    from core.scoring.engine import load_config

    return float((load_config()["activities"]["song_word"].get("late_hit") or {}).get("weight", 0.5))


def _accuracy(ctx):
    """정답률 = (hit + late 가중치 x late) / (정답 수 + 추가 입력 수) x 100. 곡이 여러 개면 곡마다 따로 내고 평균은 활동 점수에 있다."""
    c = _counts(ctx)
    denominator = _targets(c) + c["extra"]
    if not denominator:
        return MetricValue(unavailable_reason="데이터 부족")
    value = (c["hit"] + _late_weight() * c["lat"]) / denominator * 100
    return MetricValue(value=value, text=f"{value:.0f}%", n=denominator)


def _hit_rate(ctx):
    c = _counts(ctx)
    return _rate(c["hit"], _targets(c))


def _late_rate(ctx):
    c = _counts(ctx)
    return _rate(c["lat"], _targets(c))


def _omission_rate(ctx):
    c = _counts(ctx)
    return _rate(c["omi"], _targets(c))


def _extra_inputs(ctx):
    c = _counts(ctx)
    return MetricValue(value=c["extra"], text=f"{c['extra']}회", n=_targets(c))


def _report(ctx):
    """보고 정확도 = 1 - |보고 - 실제| / 실제 (정답률과 따로 표시)."""
    metrics = (ctx.summary.metrics if ctx.summary else None) or {}
    reports = [r for r in (metrics.get("reports") or []) if (r or {}).get("R") is not None]
    if not reports:
        return MetricValue(unavailable_reason="보고 없음(보고 정확도는 정답률과 따로 표시)")
    parts = []
    for i, r in enumerate(reports, start=1):
        size = r.get("size")
        accuracy = "" if size is None else f" · 정확도 {(1 - size) * 100:.0f}%"
        parts.append((f"곡{i} " if len(reports) > 1 else "") + f"보고 {r['R']}회 / 실제 {r['N']}회{accuracy}")
    return MetricValue(text=" · ".join(parts), n=len(reports))


def _song_label(trial) -> str:
    return f"곡{trial.item_index} ({(trial.condition or {}).get('pack_id', '')})" if trial.item_index else ""


def _rt(ctx):
    """hit와 late의 반응시간 중앙값(정답률에는 넣지 않는다)."""
    metrics = (ctx.summary.metrics if ctx.summary else None) or {}
    hit, late = metrics.get("rt_hit_median"), metrics.get("rt_late_median")
    if hit is None and late is None:
        return MetricValue(unavailable_reason="데이터 부족")
    text = " · ".join(x for x in (None if hit is None else f"hit 중앙값 {hit:.0f} ms", None if late is None else f"late 중앙값 {late:.0f} ms") if x)
    return MetricValue(text=text, n=len([t for t in ctx.valid_trials if t.response_delay_sec is not None]))


class SongWordReportAdapter(CounselorReportAdapter):
    activity_id = ACTIVITY_ID
    score_label = "활동 요약 점수(참고용 초안)"
    block_extra_header = "제때 반응/목표"
    limitation_texts = _LIMITATIONS
    error_categories = ERROR_CATEGORIES

    metrics = (
        MetricSpec("accuracy", "정답률", None, "main", _accuracy, ("overview",), "자체 설계",
                   "(hit + late 가중치 x late) ÷ (정답 수 + 추가 입력 수). hit·late 범위와 가중치는 임시값일 수 있음"),
        MetricSpec("hit_rate", "적중률(hit)", None, "main", _hit_rate, ("overview",), "자체 설계"),
        MetricSpec("extra_inputs", "추가 입력", None, "sub", _extra_inputs, ("overview",), "자체 설계",
                   "범위 밖 입력, 이미 처리된 뒤의 입력, 정답 시각보다 일찍 누른 입력"),
        MetricSpec("late_rate", "지연 반응률(late)", None, "sub", _late_rate, ("overview",), "자체 설계", "late 범위 길이는 임시값(미확정)"),
        MetricSpec("omission_rate", "누락률(miss)", None, "sub", _omission_rate, ("overview",), "자체 설계"),
        MetricSpec("report_error", "보고 정확도", None, "sub", _report, ("overview",), "자체 설계", "정답률에는 넣지 않음. 기억 외 요인이 섞임. 탐색적 지표"),
        MetricSpec("rt", "반응 시간(hit·late)", None, "sub", _rt, ("overview",), "자체 설계", "정답률과 별도 지표(점수에 넣지 않음)"),
    )

    def detail_panels(self, ctx: ReportContext, summary=None):
        """곡마다 정답 시각·hit/late 범위·실제 누른 시점을 시간축에 그린 그림."""
        from ui.counselor.song_timeline import data_from_trials, timeline_panel

        settings = ctx.settings()
        songs = {}
        for trial in ctx.trials:
            songs.setdefault(trial.item_index, []).append(trial)
        data = [data_from_trials(f"곡{index} ({(items[0].condition or {}).get('pack_id', '')})", items, settings.get("window_ms"), settings.get("late_tol_ms"))
                for index, items in sorted(songs.items())]
        return [timeline_panel(data)]

    def rescore(self, loaded, folder):
        """지난 기록도 현재 채점 규칙으로 원자료에서 다시 계산해 보여 준다."""
        return rescore_loaded(loaded, folder)

    def planned_trial_count(self, ctx: ReportContext) -> int | None:
        return None  # 기록 단위가 문제 수와 달라(문제 1개에 여러 기회/전환) 계획 문제 수와 비교하지 않고 기록된 문항 수를 쓴다

    def overview_warnings(self, ctx: ReportContext) -> list[str]:
        warnings = []
        settings = ctx.settings()
        if settings.get("temporary"):
            warnings.append(f"임시값(미확정): {TEMPORARY_NOTICE}. hit 범위 {settings.get('window_ms')} ms · late 범위 {settings.get('late_tol_ms')} ms")
        warnings += [w for w in dict.fromkeys(settings.get("pack_warnings") or []) if "범위가 겹침" in w]  # 두 정답 간격이 hit+late보다 짧은 곡
        unverified = [p.get("id") for p in settings.get("packs", []) if not p.get("verified")]
        if unverified:
            warnings.append("검증 전: " + ", ".join(dict.fromkeys(str(i) for i in unverified)))
        if ctx.result and ctx.result.test_mode:
            warnings.append("테스트 세션: 주간 집계와 보고서에서 제외됩니다")
        warnings += [w for w in (ctx.result.quality.warnings if ctx.result else []) if w.startswith("음원 팩 검증 실패")]
        return warnings

    def raw_table(self, ctx: ReportContext):
        headers = ["곡", "구분", "시각(ms)", "자동 분류", "입력", "반응시간(ms)", "비고"]
        rows = [[_song_label(t), "정답" if t.condition.get("opportunity") == "target" else "추가 입력", f"{t.condition.get('onset_ms', 0):.0f}",
                 (t.detail or {}).get("auto", NO_RECORD_TEXT), str((t.detail or {}).get("input", "")),
                 "-" if t.response_delay_sec is None else f"{t.response_delay_sec * 1000:.0f}", (t.detail or {}).get("note", "")]
                for t in ctx.trials]
        return headers, rows

    def trial_table(self, ctx: ReportContext):
        headers = ["번호", "곡", "구분", "시각", "결과", "반응시간"]
        rows, styles = [], []
        for t in ctx.trials:
            rows.append([str(t.trial_index), _song_label(t), "정답" if t.condition.get("opportunity") == "target" else "추가 입력",
                         f"{t.condition.get('onset_ms', 0) / 1000:.1f}초", OUTCOME_NAMES.get(t.outcome_label or "", t.outcome_label or NO_RECORD_TEXT),
                         "-" if t.response_delay_sec is None else f"{t.response_delay_sec * 1000:.0f} ms"])
            styles.append({} if t.score is None else {"score_col": 4, "score": t.score / 100})
        return headers, rows, styles

    def quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        quality = ctx.result.quality if ctx.result else None
        return [CardSpec(str(len(ctx.valid_trials)), "정답 + 추가 입력"),
                CardSpec("예" if ctx.settings().get("temporary") else "아니오", "임시값(미확정) 사용"),
                CardSpec("예" if ctx.result and ctx.result.test_mode else "아니오", "테스트 세션"),
                CardSpec(str(len(quality.warnings)) if quality else NO_RECORD_TEXT, "주의 사항")]

    def trend_ylabel(self) -> str:
        return "활동 요약 점수(참고, %)"
