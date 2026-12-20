"""공통 trial 스키마와 세션 요약 (통합 계약). 활동 고유 필드는 detail에 두고 기존 기록은 지우지 않는다.

시각 필드(ms)는 활동 내부 시계 기준 상대값이다. 활동 간 시계가 달라서(perf_counter, monotonic 등) 절대 비교는 하지 않고
settings_snapshot.clock_source에 어떤 시계인지 기록만 한다.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

from core.integration.contracts import QualitySummary


@dataclass
class CommonTrial:
    # 식별
    user_id: str
    session_id: str
    day_session_id: str
    activity_id: str
    trial_index: int
    block_index: int
    item_index: int | None = None  # 옵션. voice_response는 문제 번호
    # 조건
    stimulus_id: str | None = None
    difficulty_level: int | None = None  # null 허용
    condition: dict = field(default_factory=dict)
    # 시각(ms, 활동 내부 시계 기준 상대값)
    stimulus_start_ms: float | None = None
    stimulus_end_ms: float | None = None
    signal_ms: float | None = None
    response_start_ms: float | None = None
    response_end_ms: float | None = None
    key_events: list | None = None
    # 결과
    score: float | None = None  # 0~100, null 허용
    outcome_label: str | None = None
    response_delay_sec: float | None = None
    trial_duration_sec: float | None = None
    session_elapsed_sec: float | None = None
    # 품질
    invalid: bool = False
    invalid_reason: str | None = None
    low_confidence: bool | None = None  # true/false/null(미지원)
    analysis_failed: bool = False
    scoring_version: str | None = None
    detail: dict = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.score is not None and not (0 <= self.score <= 100):
            raise ValueError(f"score must be within 0..100 (got {self.score})")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> CommonTrial:
        return CommonTrial(**data)


@dataclass
class CommonBlockSummary:
    block_index: int
    score_mean: float | None  # 기존 accuracy_mean을 매핑(원본 필드는 활동 쪽 파일에 그대로 남는다)
    trial_count: int
    metrics: dict = field(default_factory=dict)


@dataclass
class CommonSessionSummary:
    activity_id: str
    session_id: str
    user_id: str
    blocks: list[CommonBlockSummary] = field(default_factory=list)
    metrics: dict = field(default_factory=dict)
    quality: QualitySummary = field(default_factory=QualitySummary)
    settings_snapshot: dict = field(default_factory=dict)  # 분량 config와 clock_source 포함

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> CommonSessionSummary:
        values = dict(data)
        values["blocks"] = [CommonBlockSummary(**b) for b in values.get("blocks", [])]
        values["quality"] = QualitySummary(**values.get("quality", {}))
        return CommonSessionSummary(**values)
