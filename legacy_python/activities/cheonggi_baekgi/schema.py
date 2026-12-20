from __future__ import annotations

import platform
import sys
from dataclasses import asdict, dataclass, field, fields
from typing import Any

# 시각 필드는 모두 하나의 단조 시계(time.perf_counter_ns 기반 ms). key_events의 각 항목:
# {"key": "F|J|SPACE", "event": "press|release", "t_ms": float, "qt_event_ts": int}


@dataclass
class TrialRecord:
    userid: str
    sessionid: str
    dayindex: int
    activityid: str
    blockindex: int
    trialindex: int
    is_practice: bool
    item_id: str
    dsl: str
    condition: str  # positive | negation
    num_actions: int
    num_negations: int
    num_positive_actions: int
    num_keypresses: int
    sequence_length: int
    num_unique_keys: int
    target_events: str
    target_keys: str
    clauses: list[dict]

    audio_onset_ms: float | None = None
    audio_offset_ms: float | None = None
    audio_finished_signal_ms: float | None = None  # 실제 종료 신호가 없으면 None
    key_events: list[dict] = field(default_factory=list)
    autorepeat_ignored: int = 0
    other_key_presses: int = 0
    pre_onset_key_presses: int = 0
    response_events: str = ""
    response_keys: str = ""
    trial_end_ms: float | None = None
    end_reason: str | None = None  # idle | max

    aligned: bool | None = None
    alignment_failed: bool | None = None
    trial_accuracy: bool | None = None
    trial_accuracy_keys: bool | None = None
    trial_responded: bool | None = None
    sequence_accuracy: float | None = None
    space_count_ok: bool | None = None
    delimiter_accuracy: bool | None = None
    instruction_correct: list[bool] | None = None
    negation_correct: list[bool] | None = None
    labels: list[str] = field(default_factory=list)
    first_rt_onset_ms: float | None = None
    first_rt_offset_ms: float | None = None
    completion_time_ms: float | None = None
    iki: list[dict] = field(default_factory=list)
    early_response: bool | None = None
    key_phase: list[dict] | None = None
    rt_clause_onset_ms: list[float | None] | None = None
    rt_clause_offset_ms: list[float | None] | None = None
    space_latency_ms: list[float] | None = None
    violation_timing: list[dict] | None = None
    chatter_ignored: int = 0  # 채터링(같은 키가 CHATTER_MS 이내에 다시 들어옴)으로 판정 전에 뺀 입력 수

    audio_ok: bool = True
    input_ok: bool = True
    invalid: bool = False
    invalid_reason: str | None = None
    scoring_version: str = ""
    config_snapshot_id: str = ""
    tags: list[str] = field(default_factory=list)  # 예: "재시작"(일시정지 뒤 다시 재생), "skip"(테스트 모드 건너뜀)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> TrialRecord:
        return TrialRecord(**data)


@dataclass
class SessionRecord:
    userid: str
    sessionid: str
    dayindex: int
    activityid: str
    config_snapshot_id: str
    config_snapshot: dict
    seed: int
    tts_settings: dict
    manifest_hash: str | None
    output_device: str | None
    keyboard_info: dict
    os_version: str
    python_version: str
    pyqt_version: str
    mood_response: str | None = None  # 자기평가(기분 묻기) 응답
    end_reason: str | None = None  # completed | interrupted
    output_bluetooth_guess: bool | None = None  # 장치 이름 기반 추정(None = 알 수 없음)
    aggregate: dict | None = None  # aggregate_session 결과(연습·invalid 제외)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> SessionRecord:
        return SessionRecord(**data)


def trial_field_names() -> list[str]:
    return [f.name for f in fields(TrialRecord)]


def environment_versions() -> dict[str, str]:
    from PyQt5.QtCore import PYQT_VERSION_STR

    return {
        "os_version": platform.platform(),
        "python_version": sys.version.split()[0],
        "pyqt_version": PYQT_VERSION_STR,
    }
