"""흐름 기록(core.store.flow_sessions) 이전에 저장된 하루 세션을 같은 모양으로 읽는다(읽기 전용).

옛 기록은 data/daily/{user}/ 의 today_plan / mood_checks / participation / daily_summary 와
data/{user}/{날짜}/{활동}/ 의 result·trials 로 흩어져 있다. 기분 평가(mood_checks)는 예전 "흥미도 평가" 자리에
"legacy_mood"로 넣어서 상담가 모드에서 계속 읽을 수 있게 한다(값을 흥미도 점수로 바꾸지 않는다).
"""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from core.daily.daily_repository import DAILY_DATA_DIR
from core.integration.contracts import canonical_activity_id
from core.integration.storage import DATA_DIR, _DATE, _SAFE

MOOD_LABELS = {"good": "좋음", "ok": "괜찮음", "neutral": "보통", "tired": "조금 힘듦", "very_tired": "많이 힘듦"}
ACTIVITY_NAMES = {
    "dictation": "받아 말하기", "recall_answer": "기억하고 답변하기", "cheonggi_baekgi": "지시키 누르기",
    "voice_response": "목소리 반응하기", "song_word": "노래 속 단어 찾기",
}


def _read(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _activity_results(data_dir: Path, user_id: str) -> list[tuple[dict, Path]]:
    user_dir = data_dir / user_id
    found = []
    if not user_dir.is_dir():
        return found
    for date_dir in sorted(p for p in user_dir.iterdir() if p.is_dir() and _DATE.fullmatch(p.name)):
        for folder in sorted(p for p in date_dir.iterdir() if p.is_dir() and (p / "result.json").is_file()):
            result = _read(folder / "result.json")
            if isinstance(result, dict):
                found.append((result, folder))
    return found


def _items(folder: Path) -> list[dict]:
    trials = _read(folder / "trials.json") or []
    items = []
    for number, trial in enumerate(trials, start=1):
        items.append({
            "index": number, "block": trial.get("block_index"), "stimulus": trial.get("stimulus_id"),
            "rt_ms": None if trial.get("response_delay_sec") is None else trial["response_delay_sec"] * 1000,
            "outcome": trial.get("outcome_label"), "score": trial.get("score"), "tags": [],
        })
    return items


def list_legacy_sessions(user_id: str, data_dir: Path = DATA_DIR, daily_dir: Path = DAILY_DATA_DIR) -> list[dict]:
    plan_dir = Path(daily_dir) / user_id
    if not plan_dir.is_dir() or not _SAFE.fullmatch(user_id):
        return []
    results = _activity_results(Path(data_dir), user_id)
    sessions = []
    for plan_path in sorted(plan_dir.glob("today_plan_*.json")):
        plan = _read(plan_path)
        if not isinstance(plan, dict) or "session_id" not in plan:
            continue
        session_id = plan["session_id"]
        moods = {m.get("activity_id"): m for m in (_read(plan_dir / f"mood_checks_{session_id}.json") or [])}
        participation = _read(plan_dir / f"participation_{session_id}.json")
        summary = _read(plan_dir / f"daily_summary_{session_id}.json")
        mine = [(r, f) for r, f in results if r.get("day_session_id") == session_id]
        activities = []
        for order, planned in enumerate(plan.get("planned_activities", []), start=1):
            activity_id = canonical_activity_id(planned["activity_id"])
            found = next(((r, f) for r, f in mine if canonical_activity_id(r.get("activity_id", "")) == activity_id), None)
            mood = moods.get(activity_id) or moods.get(planned["activity_id"])
            activities.append({
                "activity_id": activity_id, "display_name": ACTIVITY_NAMES.get(activity_id, activity_id), "order": order,
                "status": found[0]["status"] if found else "no record", "planned_blocks": planned.get("user_adjusted_blocks"),
                "planned_items": None, "started_at": found[0].get("started_at") if found else None,
                "ended_at": found[0].get("ended_at") if found else None, "items": _items(found[1]) if found else [],
                "interest": None, "interest_at": None,
                "legacy_mood": None if not mood else {"rating": mood.get("mood_rating"), "label": MOOD_LABELS.get(mood.get("mood_rating"), mood.get("mood_rating"))},
            })
        started = min((r["started_at"] for r, _f in mine if r.get("started_at")), default=None)
        started = started or (summary or {}).get("timestamp") or datetime.fromtimestamp(plan_path.stat().st_mtime).isoformat(timespec="seconds")
        evaluation = None
        if participation:
            parts = [participation.get("comment") or ""]
            if participation.get("attitude_tags"):
                parts.append("태도: " + ", ".join(participation["attitude_tags"]))
            evaluation = {"text": " / ".join(p for p in parts if p) or f"참여 평가 {participation.get('participation_rating')}점", "at": participation.get("timestamp")}
        sessions.append({
            "schema": "legacy", "legacy": True, "session_id": session_id, "user_id": user_id, "mode": "daily",
            "status": "completed" if summary else "interrupted", "date": (summary or {}).get("date") or str(started)[:10],
            "started_at": started, "ended_at": (summary or {}).get("timestamp"), "interrupted_reason": None,
            "activities": activities, "daily_evaluation": evaluation,
        })
    return sessions
