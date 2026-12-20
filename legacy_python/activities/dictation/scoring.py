from dataclasses import dataclass
from statistics import mean, median, pstdev
from typing import Optional

import numpy as np

from activities.dictation.schema import ResponseDelayStats, WordLevelError, WordPositionBucket

# --- 5-4. 문장 의미 보존율 가중치 ---
# 1차 버전은 균등 가중치를 쓴다: 정반응과 발음유사 변형은 "청자가 의도된 소리를 그대로
# 재현했다"는 점에서 동일하게 취급(둘 다 1.0)하고, 의미유사는 상담가가 매긴 실측 등급
# (grade/3)을 그대로 쓰므로 별도의 임의 가중치를 곱하지 않는다. 그 외(누락/추가/무관 변형/
# 도치)는 스펙이 명시한 대로 0.0 고정. 추후 상담가 태깅 데이터가 쌓이면 재산정한다.
WEIGHT_CORRECT = 1.0
WEIGHT_PHONETIC_SIMILAR = 1.0
WEIGHT_PRONUNCIATION_BASED_CORRECT = 1.0  # 표기는 다르지만 표준발음(연음 등)이 같은 경우
WEIGHT_SEMANTIC_SIMILAR = 1.0  # (grade/3) 에 곱해지는 계수


def compute_sentence_meaning_score(total_original_words: int, errors: list[WordLevelError]) -> float:
    """스펙 5-4. 상담가가 is_semantic_similar 등급을 입력/수정하면 다시 호출해 재계산한다."""
    if total_original_words <= 0:
        return 0.0

    consumed_original_slots = 0  # omission + substitution + transposition (원문 단어 슬롯 소모)
    phonetic_count = 0
    pronunciation_based_correct_count = 0
    semantic_partial_sum = 0.0

    for error in errors:
        if error.error_type == "insertion":
            continue  # 원문에 없는 단어이므로 분모(원문 단어 수)에 영향 없음
        consumed_original_slots += 1
        if error.error_type == "substitution" and error.sub_type == "phonetic_similar":
            phonetic_count += 1
        elif error.error_type == "substitution" and error.sub_type == "pronunciation_based_correct":
            pronunciation_based_correct_count += 1
        elif error.error_type == "substitution" and error.is_semantic_similar not in (None, 0):
            semantic_partial_sum += error.is_semantic_similar / 3
        # transposition은 내용은 맞았지만 순서 오류이므로 의미 보존율에서는 "그 외"(0.0)로 취급
        # 하고, 순서 자체의 정확도는 order_accuracy_score로 별도 관리한다.

    correct_count = total_original_words - consumed_original_slots
    weighted_sum = (
        correct_count * WEIGHT_CORRECT
        + phonetic_count * WEIGHT_PHONETIC_SIMILAR
        + pronunciation_based_correct_count * WEIGHT_PRONUNCIATION_BASED_CORRECT
        + semantic_partial_sum * WEIGHT_SEMANTIC_SIMILAR
    )
    return weighted_sum / total_original_words


def compute_order_accuracy_score(total_original_words: int, errors: list[WordLevelError]) -> float:
    """스펙 5-5. 내용 정확도와 분리된 순서 정확도. 어순 도치로 태깅된 단어 수만 반영한다."""
    if total_original_words <= 0:
        return 0.0
    transposed_count = sum(1 for e in errors if e.error_type == "transposition")
    return max(0.0, (total_original_words - transposed_count) / total_original_words)


# --- 6-2. 수행 변동성 ---
def compute_variability_stats(
    meaning_scores: list[float],
    trial_durations: list[float],
    response_delays: list[Optional[float]],
) -> tuple[float, float, ResponseDelayStats]:
    accuracy_sd = pstdev(meaning_scores) if len(meaning_scores) > 1 else 0.0
    duration_sd = pstdev(trial_durations) if len(trial_durations) > 1 else 0.0

    valid_delays = [d for d in response_delays if d is not None]
    if valid_delays:
        delay_stats = ResponseDelayStats(
            mean=mean(valid_delays),
            median=median(valid_delays),
            sd=pstdev(valid_delays) if len(valid_delays) > 1 else 0.0,
        )
    else:
        delay_stats = ResponseDelayStats(mean=0.0, median=0.0, sd=0.0)

    return accuracy_sd, duration_sd, delay_stats


# --- 청각 기억 점수 (스펙 8. MAIN) ---
# 입력: 단어 정확도/의미 보존율(사용된 sentence_meaning_score), 순서 정확도(order_accuracy_score),
# 문장 내 단어 위치 효과(후반부 오류 편중), 문장 길이 효과(길수록 오류가 느는 정도).
MEMORY_SCORE_SCALE = 100.0
MEMORY_MEANING_WEIGHT = 0.7
MEMORY_ORDER_WEIGHT = 0.3
MEMORY_EXPECTED_LATE_SHARE = 1 / 3  # 오류가 앞/중/뒤에 고르게 분포한다면 이 값과 비슷해야 함
MEMORY_LATE_POSITION_PENALTY_WEIGHT = 60.0
MEMORY_LENGTH_EFFECT_PENALTY_WEIGHT = 50.0


@dataclass
class TrialMemoryInput:
    sentence_meaning_score: float
    order_accuracy_score: float
    sentence_word_count: int
    error_position_buckets: list[WordPositionBucket]  # 해당 문항의 omission/substitution 오류 위치


def compute_memory_score(trials: list[TrialMemoryInput]) -> float:
    if not trials:
        return 0.0

    mean_meaning = mean(t.sentence_meaning_score for t in trials)
    mean_order = mean(t.order_accuracy_score for t in trials)
    combined = (MEMORY_MEANING_WEIGHT * mean_meaning + MEMORY_ORDER_WEIGHT * mean_order) * MEMORY_SCORE_SCALE

    all_buckets = [b for t in trials for b in t.error_position_buckets]
    if all_buckets:
        late_share = all_buckets.count("late") / len(all_buckets)
        late_penalty = max(0.0, late_share - MEMORY_EXPECTED_LATE_SHARE) * MEMORY_LATE_POSITION_PENALTY_WEIGHT
    else:
        late_penalty = 0.0

    length_penalty = _length_effect_penalty(trials)

    return max(0.0, min(MEMORY_SCORE_SCALE, combined - late_penalty - length_penalty))


def _length_effect_penalty(trials: list[TrialMemoryInput]) -> float:
    lengths = [t.sentence_word_count for t in trials]
    if len(set(lengths)) < 2:
        return 0.0
    error_rates = [1 - t.sentence_meaning_score for t in trials]
    slope = float(np.polyfit(lengths, error_rates, 1)[0])  # 단어 수 1개당 오류율 증가폭
    return max(0.0, slope) * MEMORY_LENGTH_EFFECT_PENALTY_WEIGHT


# --- 청각 지속적 주의력 점수 (스펙 8) ---
# 입력: 세션 경과 시간 대비 오류율 추세 + 수행 변동성(정확도/소요시간 흔들림) 두 축.
SUSTAINED_ATTENTION_SCALE = 100.0
SUSTAINED_ATTENTION_TREND_PENALTY_WEIGHT = 100.0
SUSTAINED_ATTENTION_ACCURACY_VARIABILITY_PENALTY_WEIGHT = 60.0
SUSTAINED_ATTENTION_DURATION_CV_PENALTY_WEIGHT = 20.0


@dataclass
class TrialAttentionPoint:
    session_elapsed_time_sec: float
    error_rate: float  # 해당 문항의 (누락+추가+변형+도치 단어 수) / 원문 단어 수
    trial_duration_sec: float


def _linear_slope(x: list[float], y: list[float]) -> float:
    if len(x) < 2 or len(set(x)) < 2:
        return 0.0
    slope, _intercept = np.polyfit(x, y, 1)
    return float(slope)


def compute_sustained_attention_score(
    points: list[TrialAttentionPoint],
    accuracy_variability_sd: float,
    trial_duration_variability_sd: float,
) -> float:
    if len(points) < 2:
        return SUSTAINED_ATTENTION_SCALE

    elapsed = [p.session_elapsed_time_sec for p in points]
    error_rates = [p.error_rate for p in points]
    durations = [p.trial_duration_sec for p in points]

    slope = _linear_slope(elapsed, error_rates)
    session_span = max(elapsed) - min(elapsed)
    trend_penalty = max(0.0, slope) * session_span * SUSTAINED_ATTENTION_TREND_PENALTY_WEIGHT

    accuracy_var_penalty = accuracy_variability_sd * SUSTAINED_ATTENTION_ACCURACY_VARIABILITY_PENALTY_WEIGHT

    duration_mean = mean(durations)
    duration_cv = (trial_duration_variability_sd / duration_mean) if duration_mean > 0 else 0.0
    duration_penalty = duration_cv * SUSTAINED_ATTENTION_DURATION_CV_PENALTY_WEIGHT

    score = SUSTAINED_ATTENTION_SCALE - trend_penalty - accuracy_var_penalty - duration_penalty
    return max(0.0, min(SUSTAINED_ATTENTION_SCALE, score))
