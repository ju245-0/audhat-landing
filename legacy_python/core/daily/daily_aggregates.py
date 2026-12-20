import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from statistics import mean
from typing import Optional

from activities.dictation.repository import list_session_summaries_for_user
from core.daily.daily_repository import list_daily_summaries_for_user

_SESSION_ID_DATE_RE = re.compile(r"SESSION_(\d{8})_")


def _parse_session_date(session_id: str) -> Optional[date]:
    match = _SESSION_ID_DATE_RE.match(session_id)
    if not match:
        return None
    return datetime.strptime(match.group(1), "%Y%m%d").date()


def todays_summary(user_id: str) -> Optional[dict]:
    """오늘 이미 결과 공개까지 마친 하루 기록이 있으면 그 값을 반환한다."""
    today = date.today().isoformat()
    for summary in reversed(list_daily_summaries_for_user(user_id)):
        if summary.date == today:
            return {"completed_activity_count": summary.completed_activity_count,
                    "overall_score_percent": summary.overall_score_percent,
                    "activity_results": list(getattr(summary, "activity_results", []) or [])}
    return None


def current_streak_days(user_id: str) -> int:
    dates = {date.fromisoformat(s.date) for s in list_daily_summaries_for_user(user_id)}
    if not dates:
        return 0
    streak = 0
    day = date.today()
    while day in dates:
        streak += 1
        day -= timedelta(days=1)
    return streak


def this_week_participation(user_id: str) -> list[bool]:
    """월~일 순서로 이번 주 참여 여부 7개."""
    dates = {date.fromisoformat(s.date) for s in list_daily_summaries_for_user(user_id)}
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    return [(monday + timedelta(days=i)) in dates for i in range(7)]


@dataclass
class PeriodAccuracyPoint:
    session_date: date
    accuracy: float


def accuracy_trend(user_id: str, period: str = "week") -> list[PeriodAccuracyPoint]:
    """내 기록 화면의 정확도 추이. period: 'week' | 'month'."""
    today = date.today()
    start = today - timedelta(days=7) if period == "week" else today - timedelta(days=30)

    points = []
    for summary in list_session_summaries_for_user(user_id):
        session_date = _parse_session_date(summary.session_id)
        if session_date is None or session_date < start:
            continue
        if not summary.accuracy_trend:
            continue
        points.append(PeriodAccuracyPoint(session_date=session_date, accuracy=mean(summary.accuracy_trend)))

    return sorted(points, key=lambda p: p.session_date)


def participation_days_in_period(user_id: str, period: str = "week") -> list[tuple[date, bool]]:
    today = date.today()
    start = today - timedelta(days=6) if period == "week" else today - timedelta(days=29)
    participated_dates = {date.fromisoformat(s.date) for s in list_daily_summaries_for_user(user_id)}

    result = []
    day = start
    while day <= today:
        result.append((day, day in participated_dates))
        day += timedelta(days=1)
    return result
