"""선호 선택 기록과 쏠림 방지.

- 사용자는 오늘의 활동 중 가장 마음에 드는 것 1개를 고른다. 선택과 그날의 선택지를 기록한다(참고 자료, 사용자 화면에 노출 없음).
- 쏠림 방지: 같은 활동을 3번 연속 고르면 이후 2번의 "선택 기회" 동안 그 활동은 선택지에서 뺀다.
  선택 기회는 그 활동이 오늘의 3개에 들어 있는 날만 센다. 제외가 끝나면 연속 횟수를 0으로 되돌린다.
  제외된 이유는 사용자에게 말하지 않고, 그 활동도 오늘 수행한다.
- 분량 가산은 PREFERENCE_ADJUSTS_VOLUME=False(기록만)라 여기서는 계산하지 않는다.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Sequence

from core.integration import config as integration_config
from core.integration.storage import IntegrationStore

PREFERENCE_FILE = "preferences"


@dataclass
class PreferenceState:
    streaks: dict[str, int] = field(default_factory=dict)  # 활동 -> 연속 선택 횟수
    exclusions: dict[str, int] = field(default_factory=dict)  # 활동 -> 남은 제외 기회
    history: list[dict] = field(default_factory=list)  # {date, today, options, chosen}

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> PreferenceState:
        return PreferenceState(streaks=data.get("streaks", {}), exclusions=data.get("exclusions", {}),
                               history=data.get("history", []))


def options_for_today(state: PreferenceState, today_activities: Sequence[str]) -> list[str]:
    """오늘 선택지: 제외 중인 활동을 뺀다. 전부 제외되는 경우는 막기 위해 전체를 돌려준다."""
    options = [a for a in today_activities if state.exclusions.get(a, 0) <= 0]
    return options or list(today_activities)


def record_choice(state: PreferenceState, date: str, today_activities: Sequence[str], chosen: str,
                  streak_limit: int = 3, exclusion_opportunities: int = 2) -> PreferenceState:
    """선택 1건을 반영해 새 상태를 돌려준다(입력 상태는 바꾸지 않는다)."""
    options = options_for_today(state, today_activities)
    if chosen not in options:
        raise ValueError(f"{chosen!r} is not selectable today (options: {options})")
    streaks, exclusions = dict(state.streaks), dict(state.exclusions)
    for activity in today_activities:
        if exclusions.get(activity, 0) > 0:
            # 제외 중인 활동이 오늘의 3개에 들어 있는 날 = 선택 기회 1번 소진
            exclusions[activity] -= 1
            if exclusions[activity] <= 0:
                exclusions.pop(activity)
                streaks[activity] = 0  # 제외가 끝나면 연속 횟수를 되돌린다
            continue
        if activity == chosen:
            streaks[activity] = streaks.get(activity, 0) + 1
            if streaks[activity] >= streak_limit:
                exclusions[activity] = exclusion_opportunities
        else:
            streaks[activity] = 0  # 이번 기회에 선택되지 않으면 연속이 끊긴다
    history = state.history + [{"date": date, "today": list(today_activities), "options": options, "chosen": chosen}]
    return PreferenceState(streaks, exclusions, history)


class PreferenceStore:
    def __init__(self, store: IntegrationStore | None = None):
        self.store = store or IntegrationStore()

    def load(self, user_id: str) -> PreferenceState:
        data = self.store.load_plan_file(user_id, PREFERENCE_FILE)
        return PreferenceState.from_dict(data) if data else PreferenceState()

    def options(self, user_id: str, today_activities: Sequence[str]) -> list[str]:
        return options_for_today(self.load(user_id), today_activities)

    def record(self, user_id: str, date: str, today_activities: Sequence[str], chosen: str) -> PreferenceState:
        state = record_choice(self.load(user_id), date, today_activities, chosen)
        self.store.save_plan_file(user_id, PREFERENCE_FILE, state.to_dict())
        return state

    @staticmethod
    def adjusts_volume() -> bool:
        return integration_config.PREFERENCE_ADJUSTS_VOLUME
