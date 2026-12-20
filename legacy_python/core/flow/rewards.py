"""블록 보상 메시지(2-3)와 활동 종료 안내(2-5). 문구는 core/integration/config.py에서 바꾼다."""
from __future__ import annotations

import random

from core.integration import config


class RewardPicker:
    """보상 메시지를 무작위로 고르되 같은 메시지가 연속으로 나오지 않게 한다."""

    def __init__(self, messages=None, rng: random.Random | None = None):
        self.messages = tuple(config.BLOCK_REWARD_MESSAGES if messages is None else messages)
        if len(self.messages) < 2:
            raise ValueError("at least two reward messages are needed to avoid immediate repeats")
        self._rng = rng or random.Random()
        self._last: int | None = None

    def pick(self, completed_blocks: int) -> str:
        choices = [i for i in range(len(self.messages)) if i != self._last]
        self._last = self._rng.choice(choices)
        return self.messages[self._last].format(M=completed_blocks)


def activity_end_message(activity_name: str, next_activity_name: str | None) -> str:
    """"{A} 활동을 마쳤습니다. 수고하셨습니다." 마지막 활동이든 아니든 같은 문구다(다음 활동 안내는 하지 않는다).
    next_activity_name은 호출하는 쪽과의 호환을 위해 받지만 문구에는 쓰지 않는다."""
    return config.ACTIVITY_END_MESSAGE.format(A=activity_name)
