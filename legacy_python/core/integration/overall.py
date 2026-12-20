"""상담가 "전체" 탭의 자료. 활동 구성, 완료 분량, planner 배분표, 선호 선택 기록, 참여도·참여 자기보고 요약, 활동별 품질 요약.

영역 점수 합산과 활동 간 순위는 만들지 않는다(점수 열 자체가 없다). 자기보고 요약 문구는 interpretation_guard를 거친다.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from core.daily.daily_repository import (
    DAILY_DATA_DIR,
    list_participation_ratings_for_user,
    list_today_plans_for_user,
    load_mood_checks_for_session,
)
from core.integration import config as integration_config
from core.integration.planner import Planner, lower_bound_days, lower_bounds
from core.integration.preference import PreferenceStore
from report.interpretation_guard import render_observation

MOOD_LABELS = {"good": "좋아요", "ok": "괜찮아요", "neutral": "보통이에요", "tired": "피곤해요", "very_tired": "많이 피곤해요"}


@dataclass
class DayActivityRow:
    date: str
    day_index: int
    activity_id: str
    display_name: str
    status: str  # completed / partial / aborted / not_done
    completed_blocks: int | None
    planned_blocks: int | None
    is_today: bool = False


@dataclass
class PlannerRow:
    activity_id: str
    display_name: str
    lower_bound: float
    lower_bound_days: int
    planned_days: int
    completed_days: int
    remaining: float


@dataclass
class QualityRow:
    activity_id: str
    display_name: str
    sessions: int
    status_counts: dict[str, int]
    total_trials: int
    invalid_trials: int
    low_confidence_trials: int | None  # None = 지원하지 않는 세션이 포함됨
    analysis_failures: int
    warnings: list[str]


@dataclass
class OverallSummary:
    user_id: str
    cycle_index: int = 1
    cycle_days: int = 0
    day_rows: list[DayActivityRow] = field(default_factory=list)
    planner_rows: list[PlannerRow] = field(default_factory=list)
    preference_history: list[dict] = field(default_factory=list)
    preference_streaks: dict[str, int] = field(default_factory=dict)
    preference_exclusions: dict[str, int] = field(default_factory=dict)
    selfreport_lines: list[str] = field(default_factory=list)
    quality_rows: list[QualityRow] = field(default_factory=list)
    display_names: dict[str, str] = field(default_factory=dict)
    scoring: dict | None = None  # 새 채점 체계의 주간 요소별 요약(이번 주 / 지난주, 참고용 초안)


def status_key(result) -> str:
    """상태 표시 키. 테스트 모드 기록은 일반 상태와 구분한다("(테스트·부분)" / "(테스트)")."""
    if getattr(result, "test_mode", False):
        return "test_partial" if result.partial else "test_completed"
    return result.status


def _guarded(lines: list[str]) -> list[str]:
    return [passed for passed in (render_observation(line) for line in lines) if passed]


def _flow_ratings(user_id: str, data_dir: Path | None) -> tuple[list[int], list[int]]:
    """새 흐름 기록(core.store)의 활동별 (참여도 평가, 옛 흥미도 평가) 점수 목록(점수가 있는 것만)."""
    from core.integration.storage import DATA_DIR
    from core.store.flow_sessions import FlowSessionRepository

    try:
        sessions = FlowSessionRepository(data_dir or DATA_DIR).list_sessions(user_id)
    except Exception:  # noqa: BLE001 - 자기보고 요약이 전체 탭을 막으면 안 된다
        return [], []
    activities = [a for s in sessions for a in s["activities"]]
    return ([a["participation_level"] for a in activities if isinstance(a.get("participation_level"), int)],
            [a["interest"] for a in activities if isinstance(a.get("interest"), int)])


def selfreport_lines(user_id: str, daily_dir: Path | None = None, display_names: dict[str, str] | None = None,
                     data_dir: Path | None = None) -> list[str]:
    base = daily_dir or DAILY_DATA_DIR
    names = display_names or {}
    moods = []
    for plan in list_today_plans_for_user(user_id, base):
        moods += load_mood_checks_for_session(user_id, plan.session_id, base)
    ratings = list_participation_ratings_for_user(user_id, base)
    lines: list[str] = []
    if moods:
        counts: dict[str, int] = {}
        for mood in moods:
            counts[mood.mood_rating] = counts.get(mood.mood_rating, 0) + 1
        lines.append(f"이전 기분 평가 기록(이전 흥미도 평가) {len(moods)}건: " + " · ".join(
            f"{MOOD_LABELS.get(key, key)} {n}" for key, n in counts.items()))
        by_activity: dict[str, dict[str, int]] = {}
        for mood in moods:
            bucket = by_activity.setdefault(mood.activity_id, {})
            bucket[mood.mood_rating] = bucket.get(mood.mood_rating, 0) + 1
        for activity_id, bucket in by_activity.items():
            lines.append(f"{names.get(activity_id, activity_id)}: " + " · ".join(
                f"{MOOD_LABELS.get(key, key)} {n}" for key, n in bucket.items()))
    levels, interests = _flow_ratings(user_id, data_dir)
    if levels:
        lines.append(f"활동 참여도 평가 {len(levels)}건, 평균 {sum(levels) / len(levels):.1f}점(5점 만점)")
    if interests:
        lines.append(f"활동 흥미도 평가(이전 기록) {len(interests)}건, 평균 {sum(interests) / len(interests):.1f}점(5점 만점)")
    if not moods and not interests and not levels:
        lines.append("참여도 평가 기록이 없음")
    if ratings:
        mean = sum(r.participation_rating for r in ratings) / len(ratings)
        lines.append(f"참여 평가 {len(ratings)}회, 평균 {mean:.1f}점(5점 만점)")
        tags: dict[str, int] = {}
        for rating in ratings:
            for tag in rating.attitude_tags:
                tags[tag] = tags.get(tag, 0) + 1
        if tags:
            lines.append("선택된 태도 항목: " + " · ".join(
                f"{tag} {n}회" for tag, n in sorted(tags.items(), key=lambda kv: -kv[1])))
        comments = sum(1 for r in ratings if r.comment)
        if comments:
            lines.append(f"자유 의견이 남은 평가 {comments}회(원문은 이 화면에 표시하지 않음)")
    else:
        lines.append("참여 평가 기록이 없음")
    return _guarded(lines)


def build_overall(service, user_id: str, today: str | None = None, daily_dir: Path | None = None) -> OverallSummary:
    registry, repository = service.registry, service.repository
    manifests = registry.list(include_disabled=False)
    names = {m.activity_id: m.display_name for m in manifests}
    summary = OverallSummary(user_id=user_id, display_names=names)
    store = repository.store
    planner = Planner(store)
    state = planner.load(user_id)
    summary.cycle_index = state.cycle_index
    cycle_days = [d for d in state.days if d.cycle_index == state.cycle_index]
    summary.cycle_days = integration_config.CYCLE_DAYS

    sessions = {m.activity_id: repository.list_sessions(user_id, m.activity_id) for m in manifests}

    def result_for(activity_id: str, date: str):
        found = [ref for ref in sessions.get(activity_id, []) if ref.session_date == date]
        if not found:
            return None
        return repository.load(user_id, activity_id, found[-1].session_id).result

    for day in cycle_days:
        for activity_id in day.activities:
            result = result_for(activity_id, day.date)
            summary.day_rows.append(DayActivityRow(
                day.date, day.day_index, activity_id, names.get(activity_id, activity_id),
                status_key(result) if result else "not_done", result.completed_blocks if result else None,
                result.planned_blocks if result else None, is_today=(today is not None and day.date == today)))

    daily_ids = integration_config.ACTIVITY_LISTS["daily"]  # [v2] 배분(planner)은 일반 모드 활동 목록만 대상으로 한다. 새 활동 3개는 테스트·시연 전용
    active = [m.activity_id for m in manifests if m.activity_id in daily_ids]
    if active:
        per_day = min(integration_config.DAILY_ACTIVITY_COUNT, len(active))
        ratios = planner.cycle_ratios(active, state)
        bounds = lower_bounds([ratios[a] for a in active], integration_config.SPARE_SHARE,
                              integration_config.CYCLE_DAYS * per_day)
        for activity_id, bound in zip(active, bounds):
            planned = sum(1 for d in cycle_days if activity_id in d.activities)
            completed = sum(1 for d in cycle_days if d.completed.get(activity_id))
            summary.planner_rows.append(PlannerRow(activity_id, names[activity_id], bound, lower_bound_days(bound),
                                                   planned, completed, bound - planned))

    preferences = PreferenceStore(store).load(user_id)
    summary.preference_history = list(preferences.history)
    summary.preference_streaks = dict(preferences.streaks)
    summary.preference_exclusions = dict(preferences.exclusions)
    summary.selfreport_lines = selfreport_lines(user_id, daily_dir, names, store.data_dir)

    for manifest in manifests:
        refs = sessions.get(manifest.activity_id, [])
        counts: dict[str, int] = {}
        total = invalid = failures = 0
        low: int | None = 0
        warnings: list[str] = []
        for ref in refs:
            quality_result = repository.load(user_id, manifest.activity_id, ref.session_id).result
            counts[status_key(quality_result)] = counts.get(status_key(quality_result), 0) + 1
            quality = quality_result.quality
            total += quality.total_trials
            invalid += quality.invalid_trials
            failures += quality.analysis_failures
            if quality.low_confidence_trials is None:
                low = None
            elif low is not None:
                low += quality.low_confidence_trials
            for warning in quality.warnings:
                if warning not in warnings:
                    warnings.append(warning)
        summary.quality_rows.append(QualityRow(manifest.activity_id, manifest.display_name, len(refs), counts, total,
                                               invalid, low, failures, _guarded(warnings)))
    try:
        from datetime import date as _date

        from core.scoring.weekly import weekly_for_user

        summary.scoring = weekly_for_user(repository, user_id, _date.fromisoformat(today) if today else _date.today())
    except Exception:  # noqa: BLE001 - 새 채점 요약이 실패해도 전체 탭의 나머지는 보인다
        summary.scoring = None
    return summary
