from dataclasses import dataclass, field

from activities.recall_answer.config import (
    CORRECT_SCORE,
    ERROR_SCORE,
    PARTIAL_SCORE,
    CONTAINS_MATCH_ENABLED,
    CONTAINS_MATCH_FLAG,
    CONTAINS_MATCH_MIN_LEN,
    DONT_KNOW_ANSWERS,
    INPUT_ERROR_MAX_DIST,
    SPELLING_SIMILAR_MAX_DIST,
    SPELLING_SIMILAR_MAX_RATIO,
)
from activities.recall_answer.normalization import normalize_answer, normalize_response_units
from activities.recall_answer.schema import AnswerUnit, Question, Story
from activities.recall_answer.spelling_adapter import spelling_distance


@dataclass
class ScoreResult:
    response_text_raw: str
    response_units: list[str]
    matched_units: list[str]
    wrong_unit_types: list[str]
    extra_units: list[str]
    status: str
    error_type: str | None
    score: float
    needs_review: bool = False
    review_flags: list[str] = field(default_factory=list)


ERROR_PRIORITY = (
    "pending_synonym",
    "pre_change",  # [v2] 바뀌기 전 값으로 답함
    "cross_info",  # [v2] 같은 지문의 다른 정보로 답함(v1 은행의 mentioned_other와 같은 뜻, 새 지문 은행에서 쓰는 이름)
    "mentioned_other",
    "listening_confusion_candidate",
    "input_error_candidate",
    "spelling_similar_unclassified",
    "not_mentioned",
)


def score_response(
    question: Question,
    story: Story,
    response_text_raw: str,
    *,
    auto_submitted: bool = False,
) -> ScoreResult:
    """Score using only answer and error candidates explicitly present in the bank."""
    response_units = normalize_response_units(response_text_raw, len(question.units))
    normalized_dont_know = {normalize_answer(answer) for answer in DONT_KNOW_ANSWERS}

    if auto_submitted and not normalize_answer(response_text_raw):
        return _result(response_text_raw, response_units, [], [], [], "timeout", None, ERROR_SCORE)
    if normalize_answer(response_text_raw) in normalized_dont_know:
        return _result(response_text_raw, response_units, [], [], [], "dont_know", None, ERROR_SCORE)

    matched_ids, unmatched_responses, contains_used = _match_answer_units(question.units, response_units)
    if len(matched_ids) == len(question.units):
        extra_units = unmatched_responses
        return _result(
            response_text_raw, response_units, matched_ids, [], extra_units, "correct", None, CORRECT_SCORE,
            contains_used,
        )

    wrong_count = max(1, len(question.units) - len(matched_ids))
    wrong_responses = unmatched_responses[:wrong_count]
    extra_units = unmatched_responses[wrong_count:]
    wrong_unit_types = [
        _classify_wrong_response(response, question, story)
        for response in wrong_responses
    ]
    error_type = min(wrong_unit_types, key=ERROR_PRIORITY.index, default="not_mentioned")
    if len(question.units) == 2 and len(matched_ids) == 1:
        return _result(
            response_text_raw,
            response_units,
            matched_ids,
            wrong_unit_types,
            extra_units,
            "partial",
            error_type,
            PARTIAL_SCORE,
            contains_used,
        )

    return _result(
        response_text_raw,
        response_units,
        matched_ids,
        wrong_unit_types,
        extra_units,
        "incorrect",
        error_type,
        ERROR_SCORE,
        contains_used,
    )


def _match_answer_units(units: list[AnswerUnit], responses: list[str]) -> tuple[list[str], list[str], bool]:
    normalized_accepted = [
        {normalize_answer(answer) for answer in unit.accepted}
        | {normalize_answer(unit.canonical)}
        for unit in units
    ]
    response_to_unit: dict[int, int] = {}

    def assign(unit_index: int, visited_responses: set[int]) -> bool:
        for response_index, response in enumerate(responses):
            if response_index in visited_responses or response not in normalized_accepted[unit_index]:
                continue
            visited_responses.add(response_index)
            current_unit = response_to_unit.get(response_index)
            if current_unit is None or assign(current_unit, visited_responses):
                response_to_unit[response_index] = unit_index
                return True
        return False

    for unit_index in range(len(units)):
        assign(unit_index, set())

    # 정확 일치가 항상 우선. 남은 응답/단위에 대해서만 포함 일치를 시도한다.
    contains_used = False
    if CONTAINS_MATCH_ENABLED:
        for response_index, response in enumerate(responses):
            if response_index in response_to_unit:
                continue
            hits = [
                unit_index
                for unit_index, accepted in enumerate(normalized_accepted)
                if any(
                    len(candidate) >= CONTAINS_MATCH_MIN_LEN and candidate in response
                    for candidate in accepted
                )
            ]
            # 한 응답이 필수 단위 2개와 동시에 포함 일치하면 포함 판정을 쓰지 않는다.
            if len(hits) != 1 or hits[0] in response_to_unit.values():
                continue
            response_to_unit[response_index] = hits[0]
            contains_used = True

    matched_ids = [units[index].unit_id for index in sorted(response_to_unit.values())]
    matched_response_indices = set(response_to_unit)
    unmatched_responses = [response for index, response in enumerate(responses) if index not in matched_response_indices]
    return matched_ids, unmatched_responses, contains_used


def _classify_wrong_response(response: str, question: Question, story: Story) -> str:
    pending = {
        normalize_answer(candidate)
        for unit in question.units
        for candidate in unit.pending_accepted
    }
    if response in pending:
        return "pending_synonym"

    pre_change = {normalize_answer(candidate) for candidate in question.difficulty_metadata.get("pre_change_accepted", [])}
    if response in pre_change:
        return "pre_change"  # [v2] 바뀐 정보의 바뀌기 전 값(질문마다 저장되어 있다)

    other_story_information = {
        normalize_answer(form)
        for information_unit in story.info_units
        for form in information_unit.forms
    }
    if response in other_story_information:
        return "cross_info" if story.difficulty_metadata.get("v2") else "mentioned_other"

    # Confusables remain error candidates; they are never added to accepted answers.
    # input_error_candidates are optional and only candidates in the bank are compared.
    if response in {normalize_answer(candidate) for candidate in question.confusables}:
        return "listening_confusion_candidate"

    input_error_candidates = [normalize_answer(candidate) for candidate in question.input_error_candidates]
    if any(spelling_distance(response, candidate) <= INPUT_ERROR_MAX_DIST for candidate in input_error_candidates):
        return "input_error_candidate"

    accepted_candidates = {
        normalize_answer(candidate)
        for unit in question.units
        for candidate in [unit.canonical, *unit.accepted]
    }
    for candidate in accepted_candidates:
        distance = spelling_distance(response, candidate)
        ratio = distance / max(len(response), len(candidate), 1)
        if 0 < distance <= SPELLING_SIMILAR_MAX_DIST and ratio <= SPELLING_SIMILAR_MAX_RATIO:
            return "spelling_similar_unclassified"

    return "not_mentioned"


def _result(
    raw: str,
    response_units: list[str],
    matched_units: list[str],
    wrong_unit_types: list[str],
    extra_units: list[str],
    status: str,
    error_type: str | None,
    score: float,
    contains_used: bool = False,
) -> ScoreResult:
    return ScoreResult(
        raw, response_units, matched_units, wrong_unit_types, extra_units, status, error_type, score,
        needs_review=contains_used,
        review_flags=[CONTAINS_MATCH_FLAG] if contains_used else [],
    )
