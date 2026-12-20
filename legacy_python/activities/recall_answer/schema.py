from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Literal

QuestionType = Literal["basic", "attribute", "relation_order"]
AnswerCategory = Literal["person", "place", "object", "attribute", "time", "number", "person_place"]
TrialStatus = Literal["correct", "partial", "incorrect", "timeout", "dont_know", "invalid"]
ErrorType = Literal[
    "pending_synonym",
    "mentioned_other",
    "pre_change",
    "cross_info",
    "listening_confusion_candidate",
    "input_error_candidate",
    "spelling_similar_unclassified",
    "not_mentioned",
]


@dataclass
class InformationUnit:
    forms: list[str]

    def to_dict(self) -> dict:
        return {"forms": self.forms}

    @staticmethod
    def from_dict(data: dict) -> InformationUnit:
        return InformationUnit(**data)


@dataclass
class Story:
    story_id: str
    text: str
    info_units: list[InformationUnit]
    audio_id: str | None
    duration_ms: int | None
    word_count: int
    sentence_count: int
    difficulty_metadata: dict[str, object] = field(default_factory=dict)

    def to_dict(self) -> dict:
        data = asdict(self)
        data["info_units"] = [unit.to_dict() for unit in self.info_units]
        return data

    @staticmethod
    def from_dict(data: dict) -> Story:
        return Story(
            story_id=data["story_id"],
            text=data["text"],
            info_units=[InformationUnit.from_dict(unit) for unit in data["info_units"]],
            audio_id=data.get("audio_id"),
            duration_ms=data.get("duration_ms"),
            word_count=data["word_count"],
            sentence_count=data["sentence_count"],
            difficulty_metadata=data.get("difficulty_metadata", {}),
        )


@dataclass
class AnswerUnit:
    unit_id: str
    canonical: str
    accepted: list[str]
    pending_accepted: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> AnswerUnit:
        return AnswerUnit(**data)


@dataclass
class Question:
    question_id: str
    story_id: str
    order_in_block: int
    question_type: QuestionType
    answer_category: AnswerCategory
    question_text: str
    units: list[AnswerUnit]
    confusables: list[str] = field(default_factory=list)
    input_error_candidates: list[str] = field(default_factory=list)
    difficulty_metadata: dict[str, object] = field(default_factory=dict)

    def to_dict(self) -> dict:
        data = asdict(self)
        data["units"] = [unit.to_dict() for unit in self.units]
        return data

    @staticmethod
    def from_dict(data: dict) -> Question:
        return Question(
            question_id=data["question_id"],
            story_id=data["story_id"],
            order_in_block=data["order_in_block"],
            question_type=data["question_type"],
            answer_category=data["answer_category"],
            question_text=data["question_text"],
            units=[AnswerUnit.from_dict(unit) for unit in data["units"]],
            confusables=data.get("confusables", []),
            input_error_candidates=data.get("input_error_candidates", []),
            difficulty_metadata=data.get("difficulty_metadata", {}),
        )


@dataclass
class QuestionBank:
    stories: list[Story]
    questions: list[Question]

    def to_dict(self) -> dict:
        return {
            "stories": [story.to_dict() for story in self.stories],
            "questions": [question.to_dict() for question in self.questions],
        }


@dataclass
class TrialRecord:
    userid: str
    sessionid: str
    dayindex: int
    activityid: str
    blockindex: int
    trialindex: int
    order_in_block: int
    story_id: str
    question_id: str
    question_type: QuestionType
    answer_category: AnswerCategory
    response_text_raw: str
    response_units: list[str]
    matched_units: list[str]
    wrong_unit_types: list[str]
    extra_units: list[str]
    status: TrialStatus
    error_type: ErrorType | None
    score: float
    needs_review: bool
    t0_ms: float
    first_key_ms: float | None
    submit_ms: float
    first_key_latency_ms: float | None
    submit_latency_ms: float
    typing_duration_ms: float | None
    auto_cut: bool = False
    wall_clock_iso: str = ""
    story_audio_ok: bool = True
    question_audio_ok: bool = True
    input_ok: bool = True
    invalid: bool = False
    invalid_reason: str | None = None
    scoring_version: str = ""
    config_snapshot_id: str = ""
    tags: list[str] = field(default_factory=list)  # 예: "재시작", "skip"

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> TrialRecord:
        return TrialRecord(**data)