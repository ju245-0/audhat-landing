import json
from pathlib import Path

from core.data_root import DATA_ROOT
from core.daily.daily_schema import DailySummary, MoodCheck, ParticipationRating, TodayPlan

DAILY_DATA_DIR = DATA_ROOT / "daily"


def _user_dir(user_id: str, base_dir: Path = DAILY_DATA_DIR) -> Path:
    return base_dir / user_id


def save_today_plan(plan: TodayPlan, base_dir: Path = DAILY_DATA_DIR) -> None:
    user_dir = _user_dir(plan.user_id, base_dir)
    user_dir.mkdir(parents=True, exist_ok=True)
    with open(user_dir / f"today_plan_{plan.session_id}.json", "w", encoding="utf-8") as f:
        json.dump(plan.to_dict(), f, ensure_ascii=False, indent=2)


def list_today_plans_for_user(user_id: str, base_dir: Path = DAILY_DATA_DIR) -> list[TodayPlan]:
    user_dir = _user_dir(user_id, base_dir)
    if not user_dir.exists():
        return []
    plans = []
    for path in sorted(user_dir.glob("today_plan_*.json")):
        with open(path, encoding="utf-8") as f:
            plans.append(TodayPlan.from_dict(json.load(f)))
    return plans


def append_mood_check(mood_check: MoodCheck, user_id: str, base_dir: Path = DAILY_DATA_DIR) -> None:
    user_dir = _user_dir(user_id, base_dir)
    user_dir.mkdir(parents=True, exist_ok=True)
    path = user_dir / f"mood_checks_{mood_check.session_id}.json"

    existing = _load_mood_checks(path)
    existing.append(mood_check)
    with open(path, "w", encoding="utf-8") as f:
        json.dump([m.to_dict() for m in existing], f, ensure_ascii=False, indent=2)


def _load_mood_checks(path: Path) -> list[MoodCheck]:
    if not path.exists():
        return []
    with open(path, encoding="utf-8") as f:
        return [MoodCheck.from_dict(item) for item in json.load(f)]


def load_mood_checks_for_session(user_id: str, session_id: str, base_dir: Path = DAILY_DATA_DIR) -> list[MoodCheck]:
    return _load_mood_checks(_user_dir(user_id, base_dir) / f"mood_checks_{session_id}.json")


def save_participation_rating(rating: ParticipationRating, base_dir: Path = DAILY_DATA_DIR) -> None:
    user_dir = _user_dir(rating.user_id, base_dir)
    user_dir.mkdir(parents=True, exist_ok=True)
    with open(user_dir / f"participation_{rating.session_id}.json", "w", encoding="utf-8") as f:
        json.dump(rating.to_dict(), f, ensure_ascii=False, indent=2)


def list_participation_ratings_for_user(user_id: str, base_dir: Path = DAILY_DATA_DIR) -> list[ParticipationRating]:
    user_dir = _user_dir(user_id, base_dir)
    if not user_dir.exists():
        return []
    ratings = []
    for path in sorted(user_dir.glob("participation_*.json")):
        with open(path, encoding="utf-8") as f:
            ratings.append(ParticipationRating.from_dict(json.load(f)))
    return ratings


def save_daily_summary(summary: DailySummary, base_dir: Path = DAILY_DATA_DIR) -> None:
    user_dir = _user_dir(summary.user_id, base_dir)
    user_dir.mkdir(parents=True, exist_ok=True)
    with open(user_dir / f"daily_summary_{summary.session_id}.json", "w", encoding="utf-8") as f:
        json.dump(summary.to_dict(), f, ensure_ascii=False, indent=2)


def list_daily_summaries_for_user(user_id: str, base_dir: Path = DAILY_DATA_DIR) -> list[DailySummary]:
    user_dir = _user_dir(user_id, base_dir)
    if not user_dir.exists():
        return []
    summaries = []
    for path in sorted(user_dir.glob("daily_summary_*.json")):
        with open(path, encoding="utf-8") as f:
            summaries.append(DailySummary.from_dict(json.load(f)))
    return summaries
