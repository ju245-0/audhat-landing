"""시간표 기반 활동(청기백기, 모양 방향 바꾸기)의 공통 자료형. 창은 Script를 그대로 재생하고, 활동 세션 객체가 점수를 매긴다."""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Event:
    t_ms: float  # 스크립트 시작 기준 예정 시각
    clip: str | None  # 재생할 음원 파일 경로(없으면 표시만)
    label: str = ""  # 화면에 보여 줄 짧은 문구(없으면 안 보임)
    kind: str = "play"  # play | cue | stimulus


@dataclass
class Script:
    events: list[Event]
    end_ms: float  # 스크립트 시작부터 끝까지(마지막 입력을 받는 시각)
    block_index: int = 0  # 본 활동 블록 번호(1부터). 연습은 0
    practice: bool = False
    meta: dict = field(default_factory=dict)
