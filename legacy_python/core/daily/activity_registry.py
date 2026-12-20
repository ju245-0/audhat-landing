from dataclasses import dataclass
from typing import Callable, Optional

from PyQt5.QtWidgets import QWidget


@dataclass
class ActivityDescriptor:
    """활동 1종에 대한 등록 정보. DailyFlowController는 이 목록만 순회하므로,
    나중에 활동이 추가돼도 이 파일에 항목 하나만 더하면 되고 컨트롤러 코드는
    그대로 둘 수 있다."""

    activity_id: str
    display_name: str
    # (user_id, session_id, block_count, tts, stt, on_session_completed) -> 활동 수행 위젯
    create_window: Callable[..., QWidget]


def _create_dictation_window(
    user_id: str,
    session_id: str,
    block_count: int,
    tts,
    stt,
    on_session_completed: Optional[Callable] = None,
) -> QWidget:
    from ui.dictation_user_window import DictationUserWindow

    return DictationUserWindow(
        tts=tts,
        stt=stt,
        user_id=user_id,
        session_id=session_id,
        block_count=block_count,
        on_session_completed=on_session_completed,
    )


AVAILABLE_ACTIVITIES: list[ActivityDescriptor] = [
    ActivityDescriptor(activity_id="dictation", display_name="받아 말하기", create_window=_create_dictation_window),
    # voice_reaction은 이번 범위(backend + 단독 활동 화면)라 아직 등록하지 않음 -
    # voice_reaction_main.py로 단독 실행. 통합하려면 ActivityDescriptor 등록 한 줄이면 됨
    # (단, PersonalizationStub이 모든 등록 활동을 매일 계획에 자동 포함하므로 먼저 검토 필요).
]


def get_activity_descriptor(activity_id: str) -> ActivityDescriptor:
    for descriptor in AVAILABLE_ACTIVITIES:
        if descriptor.activity_id == activity_id:
            return descriptor
    raise ValueError(f"알 수 없는 activity_id: {activity_id}")


def available_activity_ids() -> list[str]:
    return [descriptor.activity_id for descriptor in AVAILABLE_ACTIVITIES]
