"""공용 계약 타입 (6절). Qt에 의존하지 않는다."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Callable

ACTIVITY_ALIASES = {
    "listen_and_answer": "recall_answer",
    "flag": "cheonggi_baekgi",
    "voice_reaction": "voice_response",  # 폴더/코드명 -> 레지스트리·result.json의 activity_id
}

# 평가 지표 등급(표시 방식을 고정): main=막대, sub=카드, observe=서술/분포, raw=회색 카드, assign=배분용
METRIC_GRADES = ("main", "sub", "observe", "raw", "assign")
RESULT_STATUSES = ("completed", "partial", "aborted")


def canonical_activity_id(activity_id: str) -> str:
    return ACTIVITY_ALIASES.get(activity_id, activity_id)


@dataclass(frozen=True)
class BlockSpec:
    blocks_range: tuple[int, int]  # 고정이면 (n, n)
    trials_per_block: int
    block_weight: float
    est_block_seconds: float | None
    est_session_seconds: float | None


@dataclass(frozen=True)
class ActivityManifest:
    activity_id: str
    display_name: str
    main_domain: str | None  # null 허용(상담가 개요는 "활동 수행" 막대 1개)
    secondary_domains: tuple[str, ...]
    input_modes: tuple[str, ...]
    uses_stt: bool
    uses_mic: bool
    block_spec: BlockSpec
    messages_key: str
    allocation_score_spec: dict
    replay_allowed: bool = False
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.replay_allowed:
            raise ValueError("replay_allowed must always be False (no replay in any activity)")
        if self.activity_id != canonical_activity_id(self.activity_id):
            raise ValueError(f"{self.activity_id!r} is an alias; use {canonical_activity_id(self.activity_id)!r}")


@dataclass
class ActivityPlan:
    activity_id: str
    day_session_id: str
    user_id: str
    day_index: int
    block_count: int
    trials_per_block: int | None = None
    integrated: bool = True
    settings_snapshot: dict = field(default_factory=dict)


@dataclass
class QualitySummary:
    total_trials: int = 0
    invalid_trials: int = 0
    low_confidence_trials: int | None = 0  # None = 이 세션은 신뢰도를 지원하지 않음("미지원" 표시)
    analysis_failures: int = 0
    warnings: list[str] = field(default_factory=list)


@dataclass
class ActivitySessionResult:
    activity_id: str
    session_id: str
    day_session_id: str
    user_id: str
    status: str
    planned_blocks: int
    completed_blocks: int
    started_at: str
    ended_at: str
    duration_sec: float
    allocation_score: float | None
    allocation_score_basis: str | None
    quality: QualitySummary
    trials_path: str | None
    summary_path: str | None
    settings_snapshot: dict
    scoring_version: str | None
    # 테스트 모드 기록 표지(일반 모드 기록은 기본값 그대로): 저장 시 IntegrationStore가 채운다
    test_mode: bool = False
    partial: bool = False
    completed_trials: int | None = None

    def __post_init__(self) -> None:
        if self.status not in RESULT_STATUSES:
            raise ValueError(f"status must be one of {RESULT_STATUSES}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> ActivitySessionResult:
        values = dict(data)
        values.pop("demo_mode", None)  # 시연 모드 기록에만 붙는 표시(저장 시 result.json에 추가되고, 결과 객체에는 넣지 않는다)
        values["quality"] = QualitySummary(**values["quality"])
        return ActivitySessionResult(**values)


@dataclass(frozen=True)
class MetricSpec:
    id: str
    label_ko: str
    domain: str | None
    grade: str
    compute: Callable[..., Any] | None
    shown_in: tuple[str, ...]
    evidence_level: str
    limitation_text: str | None = None

    def __post_init__(self) -> None:
        if self.grade not in METRIC_GRADES:
            raise ValueError(f"grade must be one of {METRIC_GRADES}")


@dataclass(frozen=True)
class ErrorCategorySpec:
    id: str
    label_ko: str
    semantic_category: str  # correct/omission/commission/substitution/ordering/other
    sub_color_key: str | None = None


# 공통 색(6절). 활동은 semantic_category만 선언하고 색은 여기서 정한다.
SEMANTIC_COLORS = {
    "correct": {"fill": "#EAF3F1", "text": "#245C57"},
    "omission": {"fill": "#B0A798"},
    "commission": {"fill": "#6E8CAE"},
    "substitution": {"fill": "#C77B63"},
    "ordering": {"fill": "#E07856"},
    "other": {"fill": "#9C9184"},
}
SUB_COLORS = {
    "substitution_phonetic": "#D9A441",
    "substitution_semantic": "#8A6FB0",
    "ordering_far": "#B45A3C",
}
