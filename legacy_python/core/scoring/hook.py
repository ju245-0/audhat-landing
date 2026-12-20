"""활동 어댑터가 세션 종료 때 부르는 채점 기록 저장. 실패해도 활동 흐름을 막지 않고 오류만 남긴다."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from core.scoring import records, session
from core.scoring.engine import load_config


def has_items(raw: dict) -> bool:
    return any(bool(raw.get(key)) for key in ("problems", "trials", "rows", "input"))


def save_session_scoring(runner: Any, activity_id: str, session_date: str, raw: dict, *, audio_pack: dict | None = None,
                         part: int = 1) -> bool:
    """runner: store, plan, session_id를 가진 어댑터 Runner. 저장했으면 True. part: 한 세션의 n번째 채점 기록(노래는 곡마다 1개)."""
    errors = runner.__dict__.setdefault("scoring_errors", [])
    try:
        if not has_items(raw):
            return False
        plan = runner.plan
        record = session.build_record(
            activity_id, raw, session_id=runner.session_id, user_id=plan.user_id, day_session_id=plan.day_session_id,
            test_mode=bool(plan.settings_snapshot.get("test_mode")), audio_pack=audio_pack, cfg=load_config(),
            created_at=datetime.now().isoformat())
        folder = runner.store.session_dir(plan.user_id, session_date, activity_id, runner.session_id)
        records.save_record(folder, record, part)
        return True
    except Exception as error:  # noqa: BLE001 - 채점 저장 실패가 활동 흐름을 끊으면 안 된다
        errors.append(f"{activity_id}: scoring record not saved ({type(error).__name__}: {error})")
        return False
