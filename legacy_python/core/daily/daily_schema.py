from dataclasses import asdict, dataclass, field
from typing import Literal, Optional

MoodRating = Literal["good", "ok", "neutral", "tired", "very_tired"]

# 참여 평가 태도 체크리스트 (고정 문구, 임의로 늘리거나 바꾸지 않는다)
ATTITUDE_TAGS = [
    "집중해서 참여했어요",
    "끝까지 최선을 다했어요",
    "어려워도 포기하지 않았어요",
    "중간에 집중이 흐트러졌어요",
    "대충 빨리 끝내고 싶었어요",
    "다음에 다시 잘 해보고 싶어요",
]


@dataclass
class MoodCheck:
    """활동 1회가 끝날 때마다 저장 (스펙 5절)."""

    session_id: str
    activity_id: str
    activity_instance_id: str
    mood_rating: MoodRating
    timestamp: str

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "MoodCheck":
        return MoodCheck(**data)


@dataclass
class ParticipationRating:
    """하루 세션당 1건 저장."""

    session_id: str
    user_id: str
    participation_rating: int  # 1~5
    attitude_tags: list[str] = field(default_factory=list)
    comment: Optional[str] = None
    timestamp: str = ""

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "ParticipationRating":
        return ParticipationRating(**data)


@dataclass
class PlannedActivity:
    activity_id: str
    system_blocks: int
    user_adjusted_blocks: int

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class DailySummary:
    """하루 흐름이 결과 공개까지 끝났을 때 1건 저장 (홈/내 기록 화면 조회용 캐시성 데이터,
    스펙 5절의 3개 스키마와는 별개로 화면 표시 편의를 위해 추가함)."""

    session_id: str
    user_id: str
    date: str  # YYYY-MM-DD
    completed_activity_count: int
    overall_score_percent: float
    timestamp: str
    # 통합 흐름(additive): 활동별 결과. 활동 간 합산·평균은 만들지 않는다. [{activity_id, display_name, allocation_score}]
    activity_results: list = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "DailySummary":
        return DailySummary(**data)


@dataclass
class TodayPlan:
    """하루 세션 시작 시 1건 저장."""

    session_id: str
    user_id: str
    planned_activities: list[PlannedActivity]

    def to_dict(self) -> dict:
        return {
            "session_id": self.session_id,
            "user_id": self.user_id,
            "planned_activities": [a.to_dict() for a in self.planned_activities],
        }

    @staticmethod
    def from_dict(data: dict) -> "TodayPlan":
        return TodayPlan(
            session_id=data["session_id"],
            user_id=data["user_id"],
            planned_activities=[PlannedActivity(**a) for a in data["planned_activities"]],
        )
