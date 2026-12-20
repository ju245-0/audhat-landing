import math
from datetime import date, timedelta
from types import SimpleNamespace

import pytest

from core.integration import config as integration_config
from core.integration.planner import (
    lower_bound_days,
    ChangeFromFirstCycleStrategy,
    Planner,
    even_ratios,
    lower_bounds,
    personalized_ratios,
    pick_activities,
    ratios_from_ranking,
    rerank,
    unit_share,
)
from core.integration.preference import (
    PreferenceState,
    PreferenceStore,
    options_for_today,
    record_choice,
)
from core.integration.storage import IntegrationStore

ACTIVITIES = ["dictation", "recall_answer", "cheonggi_baekgi", "voice_response"]


def _store(tmp_path):
    return IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")


def _days(start=date(2026, 10, 5), count=7):
    return [(start + timedelta(days=i)).isoformat() for i in range(count)]


def _config(**overrides):
    values = {name: getattr(integration_config, name) for name in dir(integration_config) if name.isupper()}
    values.update(overrides)
    return SimpleNamespace(**values)


def test_cycle_share_numbers_follow_the_spec_formula():
    assert unit_share([3, 3, 3, 3], 2, 21) == pytest.approx(1.5)  # 주기 총량 21 = 7일 x 3개
    assert lower_bounds([3, 3, 3, 3], 2, 21) == [4.5, 4.5, 4.5, 4.5]  # 첫 주기 균등, 소수 유지(내림 없음)
    assert [lower_bound_days(b) for b in lower_bounds([3, 3, 3, 3], 2, 21)] == [4, 4, 4, 4]  # 내림은 일수 환산용
    assert lower_bounds([4, 4, 3, 2], 2, 21) == pytest.approx([5.6, 5.6, 4.2, 2.8])  # 순위 비율 4:4:3:2 + 여유분 2
    assert even_ratios(4) == [3.0, 3.0, 3.0, 3.0]


def test_pick_activities_tie_break_order():
    remaining = {a: 4 for a in ACTIVITIES}

    # 전부 같으면 전날 하지 않은 활동 -> 점수 낮은 활동 -> 활동 번호 순
    assert pick_activities(ACTIVITIES, remaining, [], {}, 3) == ["dictation", "recall_answer", "cheonggi_baekgi"]
    assert pick_activities(ACTIVITIES, remaining, ["dictation", "recall_answer"], {}, 3)[:2] == [
        "cheonggi_baekgi", "voice_response"]
    scores = {"dictation": 90, "recall_answer": 40, "cheonggi_baekgi": 70, "voice_response": 60}
    assert pick_activities(ACTIVITIES, remaining, [], scores, 3) == ["recall_answer", "voice_response", "cheonggi_baekgi"]
    # 남은 하한선이 큰 활동이 우선
    assert pick_activities(ACTIVITIES, {**remaining, "voice_response": 5}, [], {}, 3)[0] == "voice_response"


def test_seven_days_meet_every_lower_bound_with_three_distinct_activities_per_day(tmp_path):
    planner = Planner(_store(tmp_path))
    counts = {a: 0 for a in ACTIVITIES}
    previous_last = None
    for index, day in enumerate(_days(), start=1):
        plan = planner.plan_today("u1", day, ACTIVITIES)
        assert len(plan.activities) == 3 and len(set(plan.activities)) == 3
        assert plan.day_index == index and plan.cycle_index == 1
        if previous_last is not None:
            assert plan.activities[0] != previous_last  # 같은 활동이 연달아 몰리지 않는다
        previous_last = plan.activities[-1]
        for activity in plan.activities:
            counts[activity] += 1

    assert sum(counts.values()) == 21 and all(count >= 4.5 - 0.5 for count in counts.values()), counts  # 하한선 4.5 -> 최소 4일


def test_same_day_returns_the_same_plan_and_state_is_persisted(tmp_path):
    store = _store(tmp_path)
    first = Planner(store).plan_today("u1", "2026-10-05", ACTIVITIES)

    assert Planner(store).plan_today("u1", "2026-10-05", ACTIVITIES).activities == first.activities
    assert len(Planner(store).load("u1").days) == 1


def test_cycle_rolls_over_after_seven_planned_days_and_missed_days_are_ignored(tmp_path):
    planner = Planner(_store(tmp_path))
    dates = [date(2026, 10, 5) + timedelta(days=2 * i) for i in range(8)]  # 이틀에 한 번만 수행(미수행일 무시)
    plans = [planner.plan_today("u1", d.isoformat(), ACTIVITIES) for d in dates]

    assert [p.day_index for p in plans] == [1, 2, 3, 4, 5, 6, 7, 1]
    assert [p.cycle_index for p in plans] == [1] * 7 + [2]


def test_fewer_registered_activities_than_daily_count(tmp_path):
    plan = Planner(_store(tmp_path)).plan_today("u1", "2026-10-05", ["dictation"])

    assert plan.activities == ["dictation"]


def test_only_completed_results_are_recorded_for_personalization(tmp_path):
    planner = Planner(_store(tmp_path))
    plan = planner.plan_today("u1", "2026-10-05", ACTIVITIES)
    done = SimpleNamespace(activity_id=plan.activities[0], status="completed", allocation_score=80.0)
    partial = SimpleNamespace(activity_id=plan.activities[1], status="partial", allocation_score=10.0)

    planner.record_results("u1", "2026-10-05", [done, partial])

    state = planner.load("u1")
    assert state.days[0].completed == {plan.activities[0]: True, plan.activities[1]: False, plan.activities[2]: False}
    assert state.last_scores == {plan.activities[0]: 80.0}  # partial은 점수에 쓰지 않는다


def test_personalization_disabled_keeps_every_cycle_even(tmp_path):
    planner = Planner(_store(tmp_path), config=_config(PERSONALIZATION_ENABLED=False))
    state = planner.load("u1")
    state.cycle_index = 3
    state.cycle_means = {"dictation": [50, 30], "recall_answer": [50, 90]}

    assert planner.cycle_ratios(ACTIVITIES, state) == {a: 3.0 for a in ACTIVITIES}


def test_personalization_enabled_uses_rank_ratios_from_the_second_cycle(tmp_path):
    planner = Planner(_store(tmp_path), config=_config(PERSONALIZATION_ENABLED=True))
    state = planner.load("u1")
    assert planner.cycle_ratios(ACTIVITIES, state) == {a: 3.0 for a in ACTIVITIES}  # 첫 주기는 균등
    state.cycle_index = 2
    state.cycle_means = {"dictation": [60, 40], "recall_answer": [60, 60], "cheonggi_baekgi": [60, 80], "voice_response": [60, 62]}

    ratios = planner.cycle_ratios(ACTIVITIES, state)

    assert ratios["dictation"] == 4.0 and ratios["cheonggi_baekgi"] == 2.0  # 점수 하락 = 낮은 순위 = 더 많이
    assert sorted(ratios.values(), reverse=True) == [4.0, 4.0, 3.0, 2.0]


def test_default_strategy_weights_and_rank_threshold():
    strategy = ChangeFromFirstCycleStrategy()

    assert strategy.transform([60]) == 0.0
    assert strategy.transform([60, 70]) == pytest.approx(0.6 * 10)
    assert strategy.transform([60, 70, 50]) == pytest.approx(0.6 * (-10) + 0.4 * 6.0)
    # 문턱(3.0)보다 작은 차이로는 순위가 바뀌지 않는다
    assert rerank(["a", "b"], {"a": 5.0, "b": 3.0}, 3.0) == ["a", "b"]
    assert rerank(["a", "b"], {"a": 5.0, "b": 1.0}, 3.0) == ["b", "a"]
    assert ratios_from_ranking(["x", "y", "z", "w"]) == {"x": 4.0, "y": 4.0, "z": 3.0, "w": 2.0}
    custom = SimpleNamespace(transform=lambda means: -means[-1])  # 교체 가능한 전략
    assert personalized_ratios(["a", "b"], {"a": [10], "b": [90]}, strategy=custom)["b"] == 4.0


# ------------------------------------------------------------------ 선호 선택

def test_three_consecutive_choices_exclude_the_activity_for_two_opportunities():
    state = PreferenceState()
    today = ["dictation", "recall_answer", "cheonggi_baekgi"]

    for day in range(3):
        state = record_choice(state, f"d{day}", today, "dictation")
    assert state.exclusions == {"dictation": 2} and options_for_today(state, today) == ["recall_answer", "cheonggi_baekgi"]

    state = record_choice(state, "d3", today, "recall_answer")  # 제외 1번째 기회
    assert options_for_today(state, today) == ["recall_answer", "cheonggi_baekgi"]
    state = record_choice(state, "d4", today, "recall_answer")  # 제외 2번째 기회 -> 끝, 연속 횟수 0
    assert state.exclusions == {} and state.streaks["dictation"] == 0
    assert options_for_today(state, today) == today
    with pytest.raises(ValueError, match="selectable"):
        state2 = record_choice(state, "d5", today, "dictation")
        state2 = record_choice(state2, "d6", today, "dictation")
        state2 = record_choice(state2, "d7", today, "dictation")
        record_choice(state2, "d8", today, "dictation")


def test_days_without_the_activity_do_not_count_as_opportunities():
    state = PreferenceState()
    all_three = ["dictation", "recall_answer", "cheonggi_baekgi"]
    for day in range(3):
        state = record_choice(state, f"d{day}", all_three, "dictation")
    without = ["recall_answer", "cheonggi_baekgi", "voice_response"]  # dictation이 오늘의 3개에 없는 날

    for day in range(5):  # 쏠림이 생기지 않게 번갈아 고른다
        state = record_choice(state, f"x{day}", without, ["recall_answer", "cheonggi_baekgi"][day % 2])

    assert state.exclusions == {"dictation": 2}  # 소진되지 않았다
    state = record_choice(state, "y1", all_three, "recall_answer")
    state = record_choice(state, "y2", all_three, "cheonggi_baekgi")
    assert state.exclusions == {} and "dictation" in options_for_today(state, all_three)


def test_breaking_the_streak_resets_the_count():
    state = PreferenceState()
    today = ["a", "b", "c"]
    state = record_choice(state, "1", today, "a")
    state = record_choice(state, "2", today, "a")
    state = record_choice(state, "3", today, "b")  # a 연속 끊김
    state = record_choice(state, "4", today, "a")
    state = record_choice(state, "5", today, "a")

    assert state.exclusions == {} and state.streaks["a"] == 2


def test_choices_and_options_are_recorded_and_persisted(tmp_path):
    store = PreferenceStore(_store(tmp_path))
    today = ["dictation", "recall_answer", "cheonggi_baekgi"]

    store.record("u1", "2026-10-05", today, "dictation")
    reloaded = PreferenceStore(_store(tmp_path)).load("u1")

    assert reloaded.history == [{"date": "2026-10-05", "today": today, "options": today, "chosen": "dictation"}]
    assert PreferenceStore.adjusts_volume() is False  # 분량 가산은 기록만


@pytest.mark.parametrize("n_active", [1, 2, 3, 4, 5])
def test_bounds_and_ratios_use_only_the_active_activities(tmp_path, n_active):
    """활성 활동이 3개 미만이어도(또는 늘어도) 코드 수정 없이: 하루에 활성 활동을 전부(최대 3개) 보여 주고,
    첫 주기 균등 비율/하한선은 활성 활동 수 기준으로 계산한다(4개 기준 3:3:3:3 고정이 아님)."""
    active = [f"act{i}" for i in range(n_active)]
    planner = Planner(_store(tmp_path))
    per_day = min(3, n_active)
    total_slots = 7 * per_day

    state = planner.load("u1")
    ratios = planner.cycle_ratios(active, state)
    assert ratios == {a: 3.0 for a in active}  # 활성 활동 수만큼의 균등 비율
    bounds = lower_bounds([ratios[a] for a in active], 2, total_slots)
    unit = total_slots / (3.0 * n_active + 2)
    assert bounds == pytest.approx([3.0 * unit] * n_active) and sum(bounds) <= total_slots

    counts = {a: 0 for a in active}
    for day in _days():
        plan = planner.plan_today("u1", day, active)
        assert len(plan.activities) == per_day and len(set(plan.activities)) == per_day
        if n_active <= 3:
            assert set(plan.activities) == set(active)  # 활성 활동 전부를 보여 준다
        for activity in plan.activities:
            counts[activity] += 1
    assert sum(counts.values()) == total_slots
    assert all(count >= math.floor(bound + 1e-9) for count, bound in zip(counts.values(), bounds)), (counts, bounds)


def test_two_active_activities_both_appear_every_day_in_the_daily_flow(tmp_path):
    from datetime import date as _date

    from core.integration.bootstrap import build_registry

    registry = build_registry(store=_store(tmp_path))
    active = [m.activity_id for m in registry.list() if m.activity_id in integration_config.ACTIVITY_LISTS["daily"]]  # v2: 새 활동 3개는 일반 모드 배분 밖
    plan = Planner(_store(tmp_path)).plan_today("u1", "2026-10-05", active)

    # 활동이 늘어도 코드 수정 없이 맞는다: 활성 활동이 5개가 되어도 하루에 3개를 고른다
    assert active == ["dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word"]
    assert len(plan.activities) == 3 and set(plan.activities) <= set(active)


def test_daily_count_and_lower_bounds_are_unchanged_when_the_active_set_grows_from_two_to_five(tmp_path):
    """활동 수가 2 -> 3 -> 4로 늘어도 하루 3개 선정(DAILY_ACTIVITY_COUNT)과 하한선 규칙은 그대로다.
    기대값은 config 값과 규칙 공식에서 직접 계산한다(실제 선정 결과를 베껴 오지 않는다)."""
    from core.integration.bootstrap import build_registry

    registry_ids = [m.activity_id for m in build_registry(store=_store(tmp_path)).list() if m.activity_id in integration_config.ACTIVITY_LISTS["daily"]]
    assert registry_ids == ACTIVITIES + ["song_word"]  # 5개 활동 모두 오늘의 활동 선정 대상
    daily, cycle = integration_config.DAILY_ACTIVITY_COUNT, integration_config.CYCLE_DAYS
    assert (daily, cycle) == (3, 7)

    for n_active in (2, 3, 4, 5):
        active = registry_ids[:n_active]
        planner = Planner(_store(tmp_path / f"n{n_active}"))
        per_day = min(daily, n_active)
        total = per_day * cycle
        bounds = lower_bounds(even_ratios(n_active), integration_config.SPARE_SHARE, total)
        counts = {a: 0 for a in active}
        for day in _days():
            plan = planner.plan_today("u1", day, active)
            assert len(plan.activities) == per_day and len(set(plan.activities)) == per_day
            for activity in plan.activities:
                counts[activity] += 1
        assert sum(counts.values()) == total
        for activity, bound in zip(active, bounds):
            assert counts[activity] >= lower_bound_days(bound), (n_active, activity, counts, bounds)
        # 하루에 고르는 수가 활동 수보다 적을 때만 활동별 횟수가 갈린다(균등 첫 주기: 최대-최소 <= 1)
        assert max(counts.values()) - min(counts.values()) <= 1, counts
