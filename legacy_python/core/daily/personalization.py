from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Optional

from activities.dictation.repository import list_session_summaries_for_user

# 활동별 기본 블록 수. 오늘의 활동 화면에서 "보통"으로 표시되는 기준값이다.
DEFAULT_BLOCKS_PER_ACTIVITY = 3


@dataclass
class ActivityPlanItem:
    activity_id: str
    system_blocks: int


class PersonalizationEngine(ABC):
    """오늘의 활동 순서/블록 수를 정하는 인터페이스.

    지금은 "직전 세션에서 낮았던 영역과 연결된 활동을 앞에 배치"하는 단순
    규칙 스텁만 있다. 나중에 실제 개인화 엔진으로 교체해도 이 인터페이스만
    구현하면 되고, DailyFlowController 이하 호출부는 수정할 필요가 없다.
    """

    @abstractmethod
    def plan_today(self, user_id: str, available_activity_ids: list[str]) -> list[ActivityPlanItem]:
        raise NotImplementedError


class SimplePersonalizationStub(PersonalizationEngine):
    """직전 세션에서 낮았던 평가 영역과 연결된 활동을 목록 첫 번째로, 나머지는
    고정 순서로 로테이션. 블록 수는 설정값으로 고정."""

    # 활동 id -> 그 활동이 주로 평가하는 영역. 지금은 활동이 하나뿐이라 순서
    # 재배치가 실제로 눈에 보이는 효과는 없지만, 활동이 늘어났을 때 이 매핑만
    # 확장하면 되도록 구조를 미리 만들어둔다.
    ACTIVITY_DOMAIN = {"dictation": "청각 기억"}

    def plan_today(self, user_id: str, available_activity_ids: list[str]) -> list[ActivityPlanItem]:
        weak_activity_id = self._find_weakest_activity(user_id, available_activity_ids)
        ordered_ids = list(available_activity_ids)
        if weak_activity_id and weak_activity_id in ordered_ids:
            ordered_ids.remove(weak_activity_id)
            ordered_ids.insert(0, weak_activity_id)
        return [ActivityPlanItem(activity_id=aid, system_blocks=DEFAULT_BLOCKS_PER_ACTIVITY) for aid in ordered_ids]

    def _find_weakest_activity(self, user_id: str, available_activity_ids: list[str]) -> Optional[str]:
        if "dictation" not in available_activity_ids:
            return None
        summaries = list_session_summaries_for_user(user_id)
        if not summaries:
            return None
        return "dictation"
