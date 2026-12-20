from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Literal, Optional

PosRole = Literal["modifier", "head_noun", "head_verb", "function"]
ErrorType = Literal["omission", "insertion", "substitution", "transposition"]
SubstitutionSubType = Literal["phonetic_similar", "pronunciation_based_correct", "semantic_similar", "unrelated"]
TranspositionType = Literal["adjacent", "non_adjacent"]
WordPositionBucket = Literal["early", "middle", "late"]


@dataclass
class Word:
    """문제 은행 문장의 단어 1개 (사전 태깅됨)."""

    word_id: str
    surface_form: str
    pos_role: PosRole
    phonetic_neighbors: list[str] = field(default_factory=list)
    semantic_neighbors: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "Word":
        return Word(
            word_id=data["word_id"],
            surface_form=data["surface_form"],
            pos_role=data["pos_role"],
            phonetic_neighbors=data.get("phonetic_neighbors", []),
            semantic_neighbors=data.get("semantic_neighbors", []),
        )


@dataclass
class Sentence:
    """문제 은행의 문장 1개."""

    sentence_id: str
    text: str
    word_count: int
    difficulty_level: int  # 1~5
    words: list[Word]

    def to_dict(self) -> dict:
        return {
            "sentence_id": self.sentence_id,
            "text": self.text,
            "word_count": self.word_count,
            "difficulty_level": self.difficulty_level,
            "words": [w.to_dict() for w in self.words],
        }

    @staticmethod
    def from_dict(data: dict) -> "Sentence":
        return Sentence(
            sentence_id=data["sentence_id"],
            text=data["text"],
            word_count=data["word_count"],
            difficulty_level=data["difficulty_level"],
            words=[Word.from_dict(w) for w in data["words"]],
        )


@dataclass
class WordLevelError:
    """word_level_errors 배열의 원소 1개. 정반응은 이 목록에 포함하지 않는다.

    error_type 에 따라 쓰이는 필드가 다르다:
    - omission: word_id/surface_form/pos_role/word_position_ratio
    - insertion: response_form/pos_role/word_position_ratio (word_id/surface_form 없음)
    - substitution: word_id/surface_form/response_form/pos_role/sub_type/
      is_semantic_similar/word_position_ratio
    - transposition: word_id/surface_form/pos_role/transposition_type/paired_word_id/
      original_position/response_position (word_position_ratio 는 사용하지 않음 —
      내용 오류가 아니라 순서 오류이므로 order_accuracy_score 쪽에서 다룬다)
    """

    error_type: ErrorType
    word_id: Optional[str] = None
    surface_form: Optional[str] = None
    response_form: Optional[str] = None
    pos_role: Optional[PosRole] = None

    sub_type: Optional[SubstitutionSubType] = None
    is_semantic_similar: Optional[int] = None  # null | 0 | 1 | 2 | 3 (상담가 등급)

    transposition_type: Optional[TranspositionType] = None
    paired_word_id: Optional[str] = None
    original_position: Optional[int] = None  # 1-based
    response_position: Optional[int] = None  # 1-based

    word_position_ratio: Optional[WordPositionBucket] = None  # "early"/"middle"/"late"
    word_position_time_ratio: Optional[float] = None  # STT 단어 타임스탬프가 있을 때만 참고용

    stt_confidence: Optional[float] = None
    low_confidence: bool = False

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "WordLevelError":
        return WordLevelError(**data)


@dataclass
class CounselorReview:
    reviewed: bool = False
    semantic_similar_overrides: list[str] = field(default_factory=list)
    """의미 유사 등급이 입력된 word_id 목록. sentence_meaning_score 재계산의 기준이 된다."""

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "CounselorReview":
        return CounselorReview(
            reviewed=data.get("reviewed", False),
            semantic_similar_overrides=data.get("semantic_similar_overrides", []),
        )


@dataclass
class TrialRecord:
    """문항 1회 수행에 대한 저장 스키마 (스펙 9번)."""

    session_id: str
    user_id: str
    sentence_id: str
    trial_index: int
    sentence_word_count: int
    sentence_difficulty_level: int
    block_index: int
    session_elapsed_time_sec: float
    trial_duration_sec: float
    signal_timestamp: str  # ISO8601
    speech_start_timestamp: Optional[str]  # ISO8601, VAD가 발화를 못 잡으면 null
    response_delay_sec: Optional[float]
    original_text: str
    stt_text: str
    word_level_errors: list[WordLevelError]
    sentence_meaning_score: float
    order_accuracy_score: float
    counselor_review: CounselorReview = field(default_factory=CounselorReview)
    tags: list[str] = field(default_factory=list)  # 예: "재시작"(일시정지 뒤 문제를 처음부터 다시 재생한 문항)

    def to_dict(self) -> dict:
        return {
            "session_id": self.session_id,
            "user_id": self.user_id,
            "sentence_id": self.sentence_id,
            "trial_index": self.trial_index,
            "sentence_word_count": self.sentence_word_count,
            "sentence_difficulty_level": self.sentence_difficulty_level,
            "block_index": self.block_index,
            "session_elapsed_time_sec": self.session_elapsed_time_sec,
            "trial_duration_sec": self.trial_duration_sec,
            "signal_timestamp": self.signal_timestamp,
            "speech_start_timestamp": self.speech_start_timestamp,
            "response_delay_sec": self.response_delay_sec,
            "original_text": self.original_text,
            "stt_text": self.stt_text,
            "word_level_errors": [e.to_dict() for e in self.word_level_errors],
            "sentence_meaning_score": self.sentence_meaning_score,
            "order_accuracy_score": self.order_accuracy_score,
            "counselor_review": self.counselor_review.to_dict(),
            "tags": list(self.tags),
        }

    @staticmethod
    def from_dict(data: dict) -> "TrialRecord":
        return TrialRecord(
            session_id=data["session_id"],
            user_id=data["user_id"],
            sentence_id=data["sentence_id"],
            trial_index=data["trial_index"],
            sentence_word_count=data["sentence_word_count"],
            sentence_difficulty_level=data["sentence_difficulty_level"],
            block_index=data["block_index"],
            session_elapsed_time_sec=data["session_elapsed_time_sec"],
            trial_duration_sec=data["trial_duration_sec"],
            signal_timestamp=data["signal_timestamp"],
            speech_start_timestamp=data.get("speech_start_timestamp"),
            response_delay_sec=data.get("response_delay_sec"),
            original_text=data["original_text"],
            stt_text=data["stt_text"],
            word_level_errors=[WordLevelError.from_dict(e) for e in data["word_level_errors"]],
            sentence_meaning_score=data["sentence_meaning_score"],
            order_accuracy_score=data["order_accuracy_score"],
            counselor_review=CounselorReview.from_dict(data.get("counselor_review", {})),
            tags=list(data.get("tags", [])),
        )


@dataclass
class ResponseDelayStats:
    mean: float
    median: float
    sd: float

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class BlockSummary:
    """블록(체크포인트) 1개에 대한 집계. 지금은 저장만 하고, 청각 지속적 주의력
    분석에 활용하는 건 이후 범위(블록이 진행될수록 수행이 어떻게 변하는가)."""

    block_index: int
    accuracy_mean: float
    trial_count: int

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class SessionSummaryRecord:
    """세션 요약 저장 스키마 (스펙 9번, 문항 단위와 분리 저장)."""

    session_id: str
    user_id: str
    accuracy_trend: list[float]
    accuracy_variability_sd: float
    trial_duration_variability_sd: float
    response_delay_stats: ResponseDelayStats
    error_type_profile: dict[str, float]
    blocks: list[BlockSummary] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "session_id": self.session_id,
            "user_id": self.user_id,
            "accuracy_trend": self.accuracy_trend,
            "accuracy_variability_sd": self.accuracy_variability_sd,
            "trial_duration_variability_sd": self.trial_duration_variability_sd,
            "response_delay_stats": self.response_delay_stats.to_dict(),
            "error_type_profile": self.error_type_profile,
            "blocks": [b.to_dict() for b in self.blocks],
        }

    @staticmethod
    def from_dict(data: dict) -> "SessionSummaryRecord":
        return SessionSummaryRecord(
            session_id=data["session_id"],
            user_id=data["user_id"],
            accuracy_trend=data["accuracy_trend"],
            accuracy_variability_sd=data["accuracy_variability_sd"],
            trial_duration_variability_sd=data["trial_duration_variability_sd"],
            response_delay_stats=ResponseDelayStats(**data["response_delay_stats"]),
            error_type_profile=data["error_type_profile"],
            blocks=[BlockSummary(**b) for b in data.get("blocks", [])],
        )
