from __future__ import annotations

from core import difficulty
from core.integration.contracts import ActivityPlan
from core.integration.volume import VolumeSpec, volume_for


def make_plan(activity_id: str, day_session_id: str, user_id: str, day_index: int,
              volume: VolumeSpec | None = None, volume_table: dict | None = None) -> ActivityPlan:
    """분량 config(단일 출처)에서 ActivityPlan을 만든다. 사용한 분량은 settings_snapshot에 기록된다."""
    volume = volume or volume_for(activity_id, volume_table)
    return ActivityPlan(
        activity_id=activity_id, day_session_id=day_session_id, user_id=user_id, day_index=day_index,
        block_count=volume.blocks, trials_per_block=volume.items_per_block, integrated=True,
        settings_snapshot={"volume": volume.to_dict(), "difficulty": difficulty.snapshot(activity_id)},  # v2: 플레이한 난이도(프리셋/레벨)를 모든 기록에 남긴다
    )
