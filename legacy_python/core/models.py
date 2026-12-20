from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Optional


class ErrorType(Enum):
    CORRECT = "정반응"
    OMISSION = "누락"
    ADDITION = "추가"
    DISTORTION = "변형"
    NO_RESPONSE = "무응답"
    FALSE_ALARM = "오경보"


class FunctionalDomain(Enum):
    SELECTIVE_ATTENTION = "청각 선택적 주의"
    SUSTAINED_ATTENTION = "청각 지속적 주의"
    RESPONSE_SPEED = "청각 반응 속도"
    INFORMATION_PROCESSING = "청각 정보 처리"
    MEMORY = "청각 기억"


@dataclass
class Trial:
    stimulus: str
    response: Optional[str]
    error_type: ErrorType
    reaction_time_ms: Optional[int]
    timestamp: datetime = field(default_factory=datetime.now)


@dataclass
class ActivityResult:
    activity_name: str
    domain: FunctionalDomain
    trials: list[Trial] = field(default_factory=list)

    @property
    def accuracy(self) -> float:
        if not self.trials:
            return 0.0
        correct = sum(1 for t in self.trials if t.error_type == ErrorType.CORRECT)
        return correct / len(self.trials)


@dataclass
class Session:
    user_id: str
    started_at: datetime = field(default_factory=datetime.now)
    activity_results: list[ActivityResult] = field(default_factory=list)
