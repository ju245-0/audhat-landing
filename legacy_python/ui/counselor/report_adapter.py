"""상담가 화면용 ReportAdapter 기반 클래스.

선언(MetricSpec, ErrorCategorySpec, 한계 문구 등)으로 처리되는 것은 공통 화면 코드가 그리고, 활동은 코드로
raw_rows / trial_detail_widget / detail_panels(+필요한 훅)만 제공한다. 훅의 기본 구현은 CommonTrial만으로 동작하는
"활동 수행" 일반 표시라서, 어댑터가 없는 부분은 비워 두면 된다.
"""
from __future__ import annotations

from dataclasses import dataclass

from PyQt5.QtWidgets import QLabel, QWidget

from core.integration.report import MetricValue, ReportContext, SessionChoice
from core.integration.runner import ReportAdapter

NO_RECORD_TEXT = "기록 없음"


@dataclass
class CardSpec:
    value: str
    caption: str
    reference: bool = False  # True면 "점수 아님" 참고 카드


class CounselorReportAdapter(ReportAdapter):
    activity_id: str = ""
    # 음성 원본 정책 문구 배너를 보여 줄지(STT 활동만)
    show_voice_policy: bool = False
    score_label: str = "점수"  # 블록/추이 표의 점수 열 이름(dictation은 "정확도")
    block_extra_header: str = "평균 응답 지연"
    has_observation_templates: bool = False

    # ------------------------------------------------------------ 데이터 접근
    def legacy_sessions(self, user_id: str) -> list[SessionChoice]:
        """통합 이전에 활동이 자체 위치에만 저장한 세션 목록."""
        return []

    def legacy_context(self, user_id: str, session_id: str, manifest) -> ReportContext | None:
        return None

    def native_trials(self, ctx: ReportContext) -> list:
        """활동 고유 원자료. 기본은 공통 trial."""
        return list(ctx.trials)

    # ------------------------------------------------------------ 세션 개요
    def planned_trial_count(self, ctx: ReportContext) -> int | None:
        settings = ctx.settings()
        if settings.get("planned_items"):  # 실제 출제 계획(테스트 모드 설정·문제은행 부족 반영)
            return int(settings["planned_items"])
        volume = settings.get("volume") or {}
        if volume.get("items_per_block") and volume.get("blocks"):
            return volume["items_per_block"] * volume["blocks"]
        return None

    def legacy_block_card(self, ctx: ReportContext) -> CardSpec | None:
        return None

    def overview_warnings(self, ctx: ReportContext) -> list[str]:
        return []

    def overview_quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        return self.quality_cards(ctx)

    # ------------------------------------------------------------ 원자료 / 문항 목록
    def raw_table(self, ctx: ReportContext) -> tuple[list[str], list[list[str]]]:
        headers = ["문항 번호", "결과", "점수"]
        rows = [[str(t.trial_index), t.outcome_label or NO_RECORD_TEXT,
                 f"{t.score:.0f}" if t.score is not None else NO_RECORD_TEXT] for t in ctx.trials]
        return headers, rows

    def trial_table(self, ctx: ReportContext) -> tuple[list[str], list[list[str]], list[dict]]:
        """(열 제목, 행 값, 행 스타일). 스타일 키: score_col(정확도 색을 칠할 열)/score(0~1), background."""
        headers = ["문항", "결과", "점수", "응답 지연"]
        rows, styles = [], []
        for t in ctx.trials:
            rows.append([str(t.trial_index), t.outcome_label or NO_RECORD_TEXT,
                         f"{t.score:.0f}" if t.score is not None else NO_RECORD_TEXT,
                         f"{t.response_delay_sec:.2f}초" if t.response_delay_sec is not None else NO_RECORD_TEXT])
            styles.append({})
        return headers, rows, styles

    def trial_indexes(self, ctx: ReportContext) -> list[int]:
        return [t.trial_index for t in ctx.trials]

    # ------------------------------------------------------------ 문항 상세
    def trial_choices(self, ctx: ReportContext) -> list[tuple[str, int]]:
        return [(f"{t.trial_index}번", t.trial_index) for t in ctx.trials]

    def trial_detail_widget(self, ctx: ReportContext, trial_index: int) -> QWidget:
        trial = next((t for t in ctx.trials if t.trial_index == trial_index), None)
        label = QLabel("문항을 선택하세요." if trial is None else
                       f"문항 {trial.trial_index}: {trial.outcome_label or NO_RECORD_TEXT}")
        return label

    def custom_screen(self, name: str, ctx: ReportContext, window) -> QWidget | None:
        """활동이 화면 전체를 직접 제공하고 싶을 때(예: dictation의 기존 문항 상세). 기본은 None(공통 화면 사용)."""
        return None

    # ------------------------------------------------------------ 블록 / 분석 / 세부 / 품질
    def block_cards(self, ctx: ReportContext) -> list[CardSpec]:
        return []

    def block_table_extra(self, ctx: ReportContext) -> dict[int, str] | None:
        """블록별 평균 응답 지연 같은 보조 열(블록 번호 -> 텍스트). None이면 열을 만들지 않는다."""
        return None

    def analysis_panels(self, ctx: ReportContext) -> list[QWidget]:
        return []

    def error_distribution(self, ctx: ReportContext) -> list[tuple[str, int, str]]:
        """오류 분포(공통 색 범례): (라벨, 건수, 색). 활동이 오류 범주를 선언하지 않으면 빈 목록."""
        return []

    def detail_panels(self, ctx: ReportContext, summary=None) -> list[QWidget]:  # type: ignore[override]
        return []

    def quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        quality = ctx.result.quality if ctx.result else None
        if quality is None:
            return [CardSpec(str(len(ctx.trials)), "완료 문항")]
        low = "미지원" if quality.low_confidence_trials is None else str(quality.low_confidence_trials)
        return [CardSpec(str(quality.total_trials), "완료 문항"), CardSpec(str(quality.invalid_trials), "무효 문항"),
                CardSpec(low, "신뢰도 낮음 건수"), CardSpec(str(quality.analysis_failures), "분석 실패")]

    def quality_issues(self, ctx: ReportContext) -> list[tuple]:
        """(문항, 이슈, 상세, 해석 권장사항) 행. 문구는 interpretation_guard를 거친 것만."""
        rows = []
        for t in ctx.trials:
            if t.invalid:
                rows.append((t.trial_index, "무효 문항", t.invalid_reason or NO_RECORD_TEXT, ""))
        return rows

    # ------------------------------------------------------------ 요약 / 추이
    def observations(self, ctx: ReportContext) -> list[tuple[str, bool]]:
        """수행 특성 요약 문구(text, is_reference). 템플릿은 interpretation_guard를 거친다."""
        return []

    def trend_value(self, ctx: ReportContext) -> float | None:
        """기간별 추이 그래프의 세션별 값(0~100). 기본은 유효 trial 점수 평균."""
        scores = [t.score for t in ctx.valid_trials if t.score is not None]
        return sum(scores) / len(scores) if scores else None

    def trend_cards(self, contexts: list[ReportContext]) -> list[CardSpec]:
        return []

    def trend_ylabel(self) -> str:
        return "점수(%)"

    # ------------------------------------------------------------ ReportAdapter 인터페이스(기존 시그니처 호환)
    def raw_rows(self, trials: list) -> list[dict]:  # pragma: no cover - 공통 화면은 raw_table 사용
        return []

    def metric_value(self, spec, ctx: ReportContext) -> MetricValue:
        return spec.compute(ctx) if spec.compute else MetricValue(unavailable_reason="계산 방법 없음")
