from dataclasses import replace

import pytest

from activities.recall_answer.question_bank import load_question_bank
from activities.recall_answer.scoring import score_response


@pytest.fixture(scope="module")
def bank():
    return load_question_bank()


def _story(bank, story_id):
    return next(story for story in bank.stories if story.story_id == story_id)


def _question(bank, question_id):
    return next(question for question in bank.questions if question.question_id == question_id)


def test_accepted_answer_is_correct_and_preserves_raw_response(bank):
    raw = "  사과!!  "
    result = score_response(_question(bank, "S01Q1"), _story(bank, "S01"), raw)

    assert result.status == "correct"
    assert result.score == 1.0
    assert result.matched_units == ["u1"]
    assert result.response_text_raw == raw


def test_info_unit_variants_are_not_automatically_answer_synonyms(bank):
    result = score_response(_question(bank, "S01Q1"), _story(bank, "S01"), "세개")

    assert result.status == "incorrect"
    assert result.error_type == "mentioned_other"
    assert result.score == 0


def test_pending_answer_is_not_accepted(bank):
    result = score_response(_question(bank, "S04Q2"), _story(bank, "S04"), "녹색")

    assert result.status == "incorrect"
    assert result.error_type == "pending_synonym"
    assert result.score == 0


def test_confusables_are_error_candidates_not_accepted_answers(bank):
    result = score_response(_question(bank, "S01Q1"), _story(bank, "S01"), "사자")

    assert result.status == "incorrect"
    assert result.error_type == "listening_confusion_candidate"
    assert result.score == 0


def test_registered_input_error_candidate_is_classified_without_invention(bank):
    question = replace(_question(bank, "S01Q1"), input_error_candidates=["사꽈"])
    result = score_response(question, _story(bank, "S01"), "사꽈")

    assert result.error_type == "input_error_candidate"
    assert result.status == "incorrect"


def test_unregistered_spelling_candidate_is_classified_by_configured_threshold(bank, monkeypatch):
    import activities.recall_answer.scoring as scoring

    monkeypatch.setattr(scoring, "CONTAINS_MATCH_ENABLED", False)
    result = score_response(_question(bank, "S01Q1"), _story(bank, "S01"), "사과아")

    assert result.error_type == "spelling_similar_unclassified"
    assert result.status == "incorrect"


def test_unknown_synonym_is_not_invented(bank):
    result = score_response(_question(bank, "S01Q1"), _story(bank, "S01"), "과일")

    assert result.status == "incorrect"
    assert result.error_type == "not_mentioned"


def test_multi_unit_answers_match_by_unit_id_independent_of_order(bank):
    result = score_response(_question(bank, "S03Q1"), _story(bank, "S03"), "공원, 태오")

    assert result.status == "correct"
    assert result.score == 1.0
    assert result.matched_units == ["u1", "u2"]


def test_two_unit_question_awards_half_credit_for_one_matched_unit(bank):
    result = score_response(_question(bank, "S03Q1"), _story(bank, "S03"), "태오, 태우")

    assert result.status == "partial"
    assert result.score == 0.5
    assert result.matched_units == ["u1"]
    assert result.wrong_unit_types == ["listening_confusion_candidate"]
    assert result.error_type == "listening_confusion_candidate"


def test_multi_unit_correct_answer_retains_extra_response_units(bank):
    result = score_response(_question(bank, "S03Q1"), _story(bank, "S03"), "태오, 공원, 벤치")

    assert result.status == "correct"
    assert result.extra_units == ["벤치"]


def test_empty_automatic_submission_is_timeout_but_manual_empty_is_incorrect(bank):
    question = _question(bank, "S01Q1")
    story = _story(bank, "S01")

    timed_out = score_response(question, story, "", auto_submitted=True)
    manual = score_response(question, story, "", auto_submitted=False)

    assert (timed_out.status, timed_out.score) == ("timeout", 0)
    assert (manual.status, manual.error_type, manual.score) == ("incorrect", "not_mentioned", 0)


def test_explicit_dont_know_is_zero_score(bank):
    result = score_response(_question(bank, "S01Q1"), _story(bank, "S01"), "기억 이 안 나요")

    assert (result.status, result.score) == ("dont_know", 0)


@pytest.mark.parametrize(
    "question_id, story_id, raw, status, score, review",
    [
        ("S01Q1", "S01", "사과가", "correct", 1.0, True),
        ("S01Q1", "S01", "사과나무", "correct", 1.0, True),
        ("S01Q1", "S01", "사과", "correct", 1.0, False),
    ],
)
def test_contains_match_is_correct_and_flagged_for_review(bank, question_id, story_id, raw, status, score, review):
    result = score_response(_question(bank, question_id), _story(bank, story_id), raw)

    assert (result.status, result.score, result.needs_review) == (status, score, review)
    assert result.review_flags == (["contains_accepted"] if review else [])
    assert result.response_text_raw == raw


def test_contains_match_skips_accepted_shorter_than_min_len(bank):
    result = score_response(_question(bank, "S04Q1"), _story(bank, "S04"), "두부")

    assert result.review_flags == []
    assert not result.needs_review
    assert result.status == "incorrect"


def test_contains_match_not_used_when_one_response_hits_two_required_units(bank):
    question = _question(bank, "S03Q1")
    result = score_response(question, _story(bank, "S03"), "태오공원, 벤치")

    assert result.review_flags == []
    assert result.status != "correct"


def test_contains_match_can_be_disabled_by_config(bank, monkeypatch):
    import activities.recall_answer.scoring as scoring

    monkeypatch.setattr(scoring, "CONTAINS_MATCH_ENABLED", False)
    result = score_response(_question(bank, "S01Q1"), _story(bank, "S01"), "사과가")

    assert result.status == "incorrect"
