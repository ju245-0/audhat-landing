from dataclasses import asdict, dataclass, field
from typing import Literal, Optional

PrimaryOutcome = Literal["Correct", "Incorrect", "Late_Correct", "Late_Incorrect", "Miss", "Out_of_window_Incorrect"]
ErrorContext = Literal["post_primary", "first_utterance", "non_transition"]
KeyRelation = Literal["same_key", "other_key"]


@dataclass
class ScriptUtterance:
    """스크립트 원본 1문장 (화자 매핑 전, 참조화자 무관)."""

    index: int
    speaker: str
    text: str
    prev_speaker: Optional[str]
    is_first: bool
    is_transition: bool


@dataclass
class ManifestEntry:
    script_id: str
    index: int
    voice: str
    file: str
    duration_ms: int

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(d: dict) -> "ManifestEntry":
        return ManifestEntry(**d)


@dataclass
class VoiceLineEntry:
    """guide/cue 처럼 문항과 무관하게 음성별로 1개씩만 있는 음원."""

    kind: str  # "guide" | "cue"
    voice: str
    file: str
    duration_ms: int

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(d: dict) -> "VoiceLineEntry":
        return VoiceLineEntry(**d)


@dataclass
class ProblemUtterance:
    """문제 1개 안에서 실제 재생되는 발화 1개 (화자->음성 배정 완료, 정답 포함)."""

    index: int
    script_speaker: str
    tts_voice_id: str
    is_reference: bool
    prev_speaker: Optional[str]
    is_first: bool
    is_transition: bool
    correct_key: Optional[str]  # "F" | "J", is_transition=False면 None
    file: str
    duration_ms: int


@dataclass
class Problem:
    script_id: str
    mode: str
    speaker_voice_map: dict[str, str]
    reference_speaker: str
    seed: int
    utterances: list[ProblemUtterance]
    n: int = 0
    m: int = 0
    quality_flags: list[str] = field(default_factory=list)


@dataclass
class AdditionalError:
    context: ErrorContext
    key: str
    key_relation: Optional[KeyRelation] = None  # post_primary일 때만


@dataclass
class Press:
    session_id: str
    problem_index: int
    utterance_index: int
    key: str
    t_ms: float
    rt_ms: float
    in_gap: bool
    pre_onset: bool
    rt_implausible: bool
    t_abs_ms: Optional[float] = None
    utt_onset_abs_ms: Optional[float] = None
    event_type: str = "KeyPress"
    is_autorepeat: bool = False

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class UtteranceEvent:
    session_id: str
    problem_index: int
    script_id: str
    script_speaker: str
    tts_voice_id: str
    is_reference: bool
    prev_speaker: Optional[str]
    is_first: bool
    is_transition: bool
    correct_key: Optional[str]
    primary_outcome: Optional[PrimaryOutcome]
    first_rt_ms: Optional[float]
    additional_errors: list[AdditionalError] = field(default_factory=list)
    correct_rejection: bool = False
    file: str = ""
    duration_ms: int = 0

    def to_dict(self) -> dict:
        d = asdict(self)
        return d


@dataclass
class ProblemRecord:
    session_id: str
    problem_index: int
    script_id: str
    mode: str
    speaker_voice_map: dict[str, str]
    reference_speaker: str
    seed: int
    n: int
    m: int
    quality_flags: list[str] = field(default_factory=list)
    difficulty_grade: Optional[str] = None  # 예약, 미계산

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class SessionConfigSnapshot:
    session_id: str
    edge_tts_version: str
    voice_pool: list[str]
    mode: str
    manifest_hash: str
    config: dict

    def to_dict(self) -> dict:
        return asdict(self)
