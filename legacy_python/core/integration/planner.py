"""planner (D8): 활동 4개, 하루 3개, 주기 7일. 순위 비율 4:4:3:2 + 여유분 2, 첫 주기는 균등(3:3:3:3 + 여유분 2).

- 1등분 = 주기 총량 / (비율 합 + 여유분). 활동별 하한선 = 비율 x 1등분(소수 유지, 내림은 일수 환산 표시용). 하한선과 비율은 활성 활동만 대상으로 계산한다.
- 하루 선정: 남은 하한선이 큰 순서, 동점이면 전날 하지 않은 활동, 점수가 낮은 활동, 활동 번호(등록 순서).
- 주기는 "계획된 날 수"로 센다(미수행일은 무시, 보충 없음).
- PERSONALIZATION_ENABLED=False면 모든 주기를 균등 배분. 켜면 점수 변환 전략(교체 가능)으로 순위를 정해 비율을 쓴다.
  (개인화 계산은 순수 함수 + 단위 테스트까지만. personalization_rules 문서가 아직 없어 기본 전략은 [가정].)
"""
from __future__ import annotations

import math
import random
from dataclasses import asdict, dataclass, field
from typing import Protocol, Sequence

from core.integration import config as integration_config
from core.integration.storage import IntegrationStore

PLANNER_FILE = "planner"


# ---------------------------------------------------------------- 순수 함수

def unit_share(ratios: Sequence[float], spare: float, total_slots: int) -> float:
    return total_slots / (sum(ratios) + spare)


def lower_bounds(ratios: Sequence[float], spare: float, total_slots: int) -> list[float]:
    """활동별 하한선은 분량 단위(소수)로 유지한다(예: 3 x 1.5 = 4.5). 내림하지 않는다."""
    unit = unit_share(ratios, spare, total_slots)
    return [ratio * unit for ratio in ratios]


def lower_bound_days(bound: float) -> int:
    """일수로 환산해 보여 줄 때만 내림한다(구현 세부. 선정에는 소수 하한선을 그대로 쓴다)."""
    return math.floor(bound + 1e-9)


def even_ratios(count: int, even_ratio: float | None = None) -> list[float]:
    return [float(integration_config.EVEN_RATIO if even_ratio is None else even_ratio)] * count


class ScoreStrategy(Protocol):
    def transform(self, cycle_means: Sequence[float]) -> float:
        """한 활동의 주기별 평균 allocation_score(첫 주기 ~ 현재)를 개인화 점수로 바꾼다. 낮을수록 보강이 필요."""


@dataclass(frozen=True)
class ChangeFromFirstCycleStrategy:
    """기본 전략 [가정]: 첫 주기 대비 변화량 + 이전 주기 점수와 가중 평균(현재 0.6 / 이전 0.4)."""

    weight_current: float = 0.6
    weight_previous: float = 0.4

    def transform(self, cycle_means: Sequence[float]) -> float:
        if not cycle_means:
            return 0.0
        first = cycle_means[0]
        score = 0.0
        for mean in cycle_means[1:]:
            score = self.weight_current * (mean - first) + self.weight_previous * score
        return score


def rerank(previous_order: Sequence[str], scores: dict[str, float], threshold: float) -> list[str]:
    """순위 변경 문턱: 인접한 두 활동의 점수 차가 문턱을 넘을 때만 순서를 바꾼다(낮은 점수가 앞)."""
    order = list(previous_order)
    changed = True
    while changed:
        changed = False
        for i in range(len(order) - 1):
            a, b = order[i], order[i + 1]
            if scores.get(b, 0.0) < scores.get(a, 0.0) - threshold:
                order[i], order[i + 1] = b, a
                changed = True
    return order


def ratios_from_ranking(order: Sequence[str], rank_ratios: Sequence[float] | None = None) -> dict[str, float]:
    rank_ratios = list(integration_config.RANK_RATIOS if rank_ratios is None else rank_ratios)
    ratios = {}
    for rank, activity_id in enumerate(order):
        ratios[activity_id] = float(rank_ratios[min(rank, len(rank_ratios) - 1)])
    return ratios


def personalized_ratios(
    activity_ids: Sequence[str], cycle_means: dict[str, Sequence[float]], previous_order: Sequence[str] | None = None,
    strategy: ScoreStrategy | None = None, threshold: float | None = None,
) -> dict[str, float]:
    strategy = strategy or ChangeFromFirstCycleStrategy()
    threshold = integration_config.RANK_CHANGE_THRESHOLD if threshold is None else threshold
    scores = {a: strategy.transform(cycle_means.get(a, [])) for a in activity_ids}
    start = list(previous_order) if previous_order else sorted(activity_ids, key=lambda a: (scores[a], activity_ids.index(a)))
    return ratios_from_ranking(rerank(start, scores, threshold))


# ---------------------------------------------------------------- 상태와 하루 선정

@dataclass
class DayPlan:
    date: str
    day_index: int  # 주기 안의 번호(1부터)
    cycle_index: int
    activities: list[str]
    completed: dict[str, bool] = field(default_factory=dict)


@dataclass
class PlannerState:
    cycle_index: int = 1
    days: list[DayPlan] = field(default_factory=list)
    last_scores: dict[str, float] = field(default_factory=dict)  # 활동별 가장 최근 allocation_score(타이브레이크용)
    cycle_means: dict[str, list[float]] = field(default_factory=dict)  # 개인화용: 활동별 주기 평균 점수

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> PlannerState:
        return PlannerState(
            cycle_index=data.get("cycle_index", 1), days=[DayPlan(**d) for d in data.get("days", [])],
            last_scores=data.get("last_scores", {}), cycle_means=data.get("cycle_means", {}),
        )


def pick_activities(
    activity_ids: Sequence[str], remaining: dict[str, float], yesterday: Sequence[str], last_scores: dict[str, float],
    count: int,
) -> list[str]:
    """하루 선정: 남은 하한선이 큰 순서 -> 전날 하지 않은 활동 -> 점수가 낮은 활동 -> 활동 번호(등록 순)."""
    def key(activity_id: str):
        score = last_scores.get(activity_id)
        return (-remaining[activity_id], activity_id in yesterday, math.inf if score is None else score,
                list(activity_ids).index(activity_id))

    chosen = sorted(activity_ids, key=key)[:count]
    # 같은 활동이 연달아 몰리지 않게: 전날 마지막 활동이 오늘 첫 활동이면 둘째와 바꾼다
    if yesterday and len(chosen) > 1 and chosen[0] == yesterday[-1]:
        chosen[0], chosen[1] = chosen[1], chosen[0]
    return chosen


def shuffle_order(chosen: Sequence[str], yesterday: Sequence[str], rng: random.Random) -> list[str]:
    """오늘 할 활동의 실행 순서를 무작위로 섞는다. 전날 마지막 활동이 오늘 첫 활동이 되지 않게 한다(가능할 때만)."""
    order = list(chosen)
    rng.shuffle(order)
    if yesterday and len(order) > 1 and order[0] == yesterday[-1]:
        swap = rng.randrange(1, len(order))
        order[0], order[swap] = order[swap], order[0]
    return order


class Planner:
    def __init__(self, store: IntegrationStore | None = None, config=integration_config, rng: random.Random | None = None):
        self.store = store or IntegrationStore()
        self.config = config
        self.rng = rng or random.Random()

    def load(self, user_id: str) -> PlannerState:
        data = self.store.load_plan_file(user_id, PLANNER_FILE)
        return PlannerState.from_dict(data) if data else PlannerState()

    def save(self, user_id: str, state: PlannerState) -> None:
        self.store.save_plan_file(user_id, PLANNER_FILE, state.to_dict())

    def cycle_ratios(self, activity_ids: Sequence[str], state: PlannerState) -> dict[str, float]:
        """첫 주기, 또는 개인화가 꺼져 있으면 모든 주기를 균등 배분한다."""
        if not self.config.PERSONALIZATION_ENABLED or state.cycle_index <= 1:
            return dict(zip(activity_ids, even_ratios(len(activity_ids), self.config.EVEN_RATIO)))
        return personalized_ratios(list(activity_ids), state.cycle_means)

    def plan_today(self, user_id: str, today: str, activity_ids: Sequence[str]) -> DayPlan:
        """오늘의 활동 선정(같은 날 다시 부르면 이미 정한 계획을 그대로 돌려준다)."""
        state = self.load(user_id)
        for day in state.days:
            if day.date == today:
                return day
        n = len(activity_ids)
        per_day = min(self.config.DAILY_ACTIVITY_COUNT, n)
        cycle_days = [d for d in state.days if d.cycle_index == state.cycle_index]
        if len(cycle_days) >= self.config.CYCLE_DAYS:
            self._close_cycle(state, activity_ids)
            state.cycle_index += 1
            cycle_days = []
        total_slots = self.config.CYCLE_DAYS * per_day
        ratios = self.cycle_ratios(activity_ids, state)
        bounds = dict(zip(activity_ids, lower_bounds([ratios[a] for a in activity_ids], self.config.SPARE_SHARE, total_slots)))
        used = {a: sum(1 for d in cycle_days if a in d.activities) for a in activity_ids}
        remaining = {a: bounds[a] - used[a] for a in activity_ids}  # 소수. 하한선을 채운 뒤의 남는 칸도 같은 정렬 규칙으로 채운다
        yesterday = state.days[-1].activities if state.days else []
        chosen = pick_activities(activity_ids, remaining, yesterday, state.last_scores, per_day)
        chosen = shuffle_order(chosen, yesterday, self.rng)  # 하루 안의 실행 순서는 무작위(어떤 활동을 할지는 위 규칙이 정한다)
        day = DayPlan(today, len(cycle_days) + 1, state.cycle_index, chosen, {a: False for a in chosen})
        state.days.append(day)
        self.save(user_id, state)
        return day

    def record_results(self, user_id: str, today: str, results) -> None:
        """끝난 활동 결과를 반영한다. completed만 센다(partial/aborted는 개인화 계산에서 제외)."""
        state = self.load(user_id)
        day = next((d for d in state.days if d.date == today), None)
        for result in results:
            if day is not None and result.activity_id in day.completed:
                day.completed[result.activity_id] = day.completed[result.activity_id] or result.status == "completed"
            if result.status == "completed" and result.allocation_score is not None:
                state.last_scores[result.activity_id] = result.allocation_score
        self.save(user_id, state)

    def _close_cycle(self, state: PlannerState, activity_ids: Sequence[str]) -> None:
        """주기가 끝날 때 활동별 평균 점수를 저장한다(개인화가 켜졌을 때 쓰는 입력)."""
        for activity_id in activity_ids:
            score = state.last_scores.get(activity_id)
            if score is not None:
                state.cycle_means.setdefault(activity_id, []).append(score)
