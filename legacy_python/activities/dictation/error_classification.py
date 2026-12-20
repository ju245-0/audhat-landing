from typing import Optional

from activities.dictation.alignment import align_words
from activities.dictation.phonetic import is_phonetically_similar, to_standard_pronunciation
from activities.dictation.pos_tagging import estimate_pos_role
from activities.dictation.schema import Sentence, SubstitutionSubType, WordLevelError, WordPositionBucket
from activities.dictation.semantic import NullSemanticSimilarityJudge, SemanticSimilarityJudge

# LOW_CONFIDENCE_THRESHOLD 이하의 stt_confidence는 low_confidence=True로 표시한다 (스펙 7번).
# confidence를 지원하지 않는 STT 엔진(예: 현재 Qwen)에서는 confidence가 항상 None이며,
# 이 경우 판단 근거가 없으므로 low_confidence는 False로 둔다(있는데 낮다고 오판하지 않기 위함).
LOW_CONFIDENCE_THRESHOLD = 0.6


def tokenize_response(stt_text: str) -> list[str]:
    """STT 결과 문자열을 어절(공백) 단위로 분리한다. 문제 은행 단어 단위와 동일한 기준.

    STT가 문장 끝에 마침표를 붙여서 반환하는 경우(예: "날아간다." vs 원문 "날아간다")가
    있어, 실제로는 정반응인데 마지막 단어가 변형 오류로 잘못 잡히는 걸 막기 위해
    문장부호를 제거한다(문제 은행 단어도 build_question_bank.py에서 동일하게 처리함).
    """
    return [token.rstrip(".?!") for token in stt_text.split()]


def categorize_word_position(index: int, total: int) -> WordPositionBucket:
    """문장을 3등분해 몇 번째 구간의 단어인지 분류한다 (스펙 6-1-3)."""
    if total <= 0:
        return "middle"
    if index < total / 3:
        return "early"
    if index >= 2 * total / 3:
        return "late"
    return "middle"


def classify_substitution(
    original_word: str,
    response_word: str,
    semantic_judge: SemanticSimilarityJudge,
) -> tuple[SubstitutionSubType, Optional[int]]:
    """변형 오류 하위 분류. a) 표기 기준 발음 유사 -> b) 연음 등 표준발음 정규화 후
    발음 일치(표기는 다르지만 정답 취급) -> c) 의미 유사(0~3, 수동) -> d) 무관 순서.

    b)는 예를 들어 "일은"과 "이른"처럼 표기는 전혀 다르지만 표준발음이 같은
    경우를 잡기 위한 것 - a) 표기 기준 비교에서 걸러지지 않은 진짜 동음이의어만
    이 경로로 들어온다. sub_type을 "pronunciation_based_correct"로 별도 표기해서
    상담가가 "표기 유사"와 "발음만 같음"을 구분할 수 있게 한다.
    """
    if is_phonetically_similar(original_word, response_word):
        return "phonetic_similar", None

    if is_phonetically_similar(to_standard_pronunciation(original_word), to_standard_pronunciation(response_word)):
        return "pronunciation_based_correct", None

    grade = semantic_judge.judge(original_word, response_word)
    if grade is not None and grade >= 1:
        return "semantic_similar", grade
    if grade == 0:
        return "unrelated", 0
    return "unrelated", None  # 판정 대기: 상담가가 등급을 입력하면 is_semantic_similar 만 갱신된다.


def _confidence_fields(word_confidence: Optional[float]) -> tuple[Optional[float], bool]:
    if word_confidence is None:
        return None, False
    return word_confidence, word_confidence < LOW_CONFIDENCE_THRESHOLD


def classify_trial_errors(
    sentence: Sentence,
    stt_text: str,
    semantic_judge: Optional[SemanticSimilarityJudge] = None,
    word_confidences: Optional[list[float]] = None,
) -> list[WordLevelError]:
    """원문 문장과 STT 최종 결과를 비교해 word_level_errors 목록을 만든다 (정반응은 제외).

    word_confidences는 STT 엔진이 단어별 신뢰도를 제공할 때만 응답 단어 순서대로 전달한다
    (현재 QwenSTT는 지원하지 않으므로 None).
    """
    semantic_judge = semantic_judge or NullSemanticSimilarityJudge()

    original_words = [w.surface_form for w in sentence.words]
    response_words = tokenize_response(stt_text)
    total_original = len(original_words)

    def resp_confidence(resp_index: Optional[int]) -> Optional[float]:
        if resp_index is None or word_confidences is None or resp_index >= len(word_confidences):
            return None
        return word_confidences[resp_index]

    ops = align_words(original_words, response_words)
    errors: list[WordLevelError] = []

    for op in ops:
        if op.op_type == "equal":
            continue

        if op.op_type == "omission":
            word = sentence.words[op.orig_index]
            errors.append(
                WordLevelError(
                    error_type="omission",
                    word_id=word.word_id,
                    surface_form=word.surface_form,
                    pos_role=word.pos_role,
                    word_position_ratio=categorize_word_position(op.orig_index, total_original),
                )
            )

        elif op.op_type == "insertion":
            response_word = response_words[op.resp_index]
            confidence, low_conf = _confidence_fields(resp_confidence(op.resp_index))
            errors.append(
                WordLevelError(
                    error_type="insertion",
                    response_form=response_word,
                    pos_role=estimate_pos_role(response_word),
                    word_position_ratio=categorize_word_position(op.resp_index, len(response_words)),
                    stt_confidence=confidence,
                    low_confidence=low_conf,
                )
            )

        elif op.op_type == "substitution":
            word = sentence.words[op.orig_index]
            response_word = response_words[op.resp_index]
            sub_type, grade = classify_substitution(word.surface_form, response_word, semantic_judge)
            confidence, low_conf = _confidence_fields(resp_confidence(op.resp_index))
            errors.append(
                WordLevelError(
                    error_type="substitution",
                    word_id=word.word_id,
                    surface_form=word.surface_form,
                    response_form=response_word,
                    pos_role=word.pos_role,
                    sub_type=sub_type,
                    is_semantic_similar=grade,
                    word_position_ratio=categorize_word_position(op.orig_index, total_original),
                    stt_confidence=confidence,
                    low_confidence=low_conf,
                )
            )

        elif op.op_type == "transposition":
            word = sentence.words[op.orig_index]
            paired_word_id = (
                sentence.words[op.paired_orig_index].word_id if op.paired_orig_index is not None else None
            )
            confidence, low_conf = _confidence_fields(resp_confidence(op.resp_index))
            errors.append(
                WordLevelError(
                    error_type="transposition",
                    word_id=word.word_id,
                    surface_form=word.surface_form,
                    pos_role=word.pos_role,
                    transposition_type=op.transposition_kind,
                    paired_word_id=paired_word_id,
                    original_position=op.orig_index + 1,
                    response_position=(op.resp_index + 1) if op.resp_index is not None else None,
                    stt_confidence=confidence,
                    low_confidence=low_conf,
                )
            )

    return errors
