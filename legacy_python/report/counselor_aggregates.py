"""상담가 모드 11개 화면이 공통으로 쓰는 집계 함수. 화면 코드는 이 모듈을 통해서만
TrialRecord/SessionSummaryRecord 원자료를 가공한 값을 얻는다.
"""

from dataclasses import dataclass
from statistics import mean
from typing import Literal, Optional

from activities.dictation.schema import TrialRecord

LengthBucket = Literal["short", "medium", "long"]

# 짧음(3~4단어)/중간(5~7단어)/김(8단어 이상) - 문제 은행 생성 기준과 동일.
_SHORT_MAX_WORDS = 4
_MEDIUM_MAX_WORDS = 7

# VAD가 발화를 아예 못 잡았거나(response_delay_sec is None) 발화 시간이 비정상적으로
# 짧으면(원문을 다 말하기엔 물리적으로 부족한 시간) VAD 이상 가능성으로 본다.
MIN_PLAUSIBLE_TRIAL_DURATION_SEC = 1.5


def length_bucket(word_count: int) -> LengthBucket:
    if word_count <= _SHORT_MAX_WORDS:
        return "short"
    if word_count <= _MEDIUM_MAX_WORDS:
        return "medium"
    return "long"


def accuracy_by_difficulty(trials: list[TrialRecord]) -> dict[int, float]:
    by_level: dict[int, list[float]] = {}
    for trial in trials:
        by_level.setdefault(trial.sentence_difficulty_level, []).append(trial.sentence_meaning_score)
    return {level: mean(scores) for level, scores in sorted(by_level.items())}


def accuracy_by_length_bucket(trials: list[TrialRecord]) -> dict[LengthBucket, float]:
    by_bucket: dict[LengthBucket, list[float]] = {"short": [], "medium": [], "long": []}
    for trial in trials:
        by_bucket[length_bucket(trial.sentence_word_count)].append(trial.sentence_meaning_score)
    return {bucket: mean(scores) for bucket, scores in by_bucket.items() if scores}


def word_position_error_distribution(trials: list[TrialRecord]) -> dict[str, int]:
    counts = {"early": 0, "middle": 0, "late": 0}
    for trial in trials:
        for error in trial.word_level_errors:
            if error.word_position_ratio in counts:
                counts[error.word_position_ratio] += 1
    return counts


def word_position_error_rates(trials: list[TrialRecord]) -> dict[str, float]:
    counts = word_position_error_distribution(trials)
    total = sum(counts.values())
    if total == 0:
        return {"early": 0.0, "middle": 0.0, "late": 0.0}
    return {bucket: count / total for bucket, count in counts.items()}


@dataclass
class TranspositionTrialInfo:
    trial_index: int
    sentence_id: str
    transposition_types: list[str]
    order_accuracy_score: float


def transposition_trials(trials: list[TrialRecord]) -> list[TranspositionTrialInfo]:
    results = []
    for trial in trials:
        types = [e.transposition_type for e in trial.word_level_errors if e.error_type == "transposition"]
        if types:
            results.append(
                TranspositionTrialInfo(
                    trial_index=trial.trial_index,
                    sentence_id=trial.sentence_id,
                    transposition_types=sorted(set(types)),
                    order_accuracy_score=trial.order_accuracy_score,
                )
            )
    return results


def low_confidence_trials(trials: list[TrialRecord]) -> list[TrialRecord]:
    return [t for t in trials if any(e.low_confidence for e in t.word_level_errors)]


def blank_response_trials(trials: list[TrialRecord]) -> list[TrialRecord]:
    return [t for t in trials if not t.stt_text.strip()]


def vad_anomaly_trials(trials: list[TrialRecord]) -> list[TrialRecord]:
    """VAD가 발화 시작을 못 잡았거나(response_delay_sec is None), 문항 발화 시간이
    원문을 물리적으로 다 말하기엔 너무 짧아서 VAD가 일찍 끊었을 가능성이 있는 문항."""
    return [
        t
        for t in trials
        if t.response_delay_sec is None or t.trial_duration_sec < MIN_PLAUSIBLE_TRIAL_DURATION_SEC
    ]


@dataclass
class ResponseDelayOutlier:
    trial_index: int
    response_delay_sec: float


def response_delay_outliers(
    trials: list[TrialRecord], mean_delay: float, sd_delay: float, threshold_multiplier: float = 1.5
) -> list[ResponseDelayOutlier]:
    if sd_delay <= 0:
        return []
    return [
        ResponseDelayOutlier(t.trial_index, t.response_delay_sec)
        for t in trials
        if t.response_delay_sec is not None and t.response_delay_sec > mean_delay + threshold_multiplier * sd_delay
    ]


def confidence_available(trials: list[TrialRecord]) -> bool:
    return any(e.stt_confidence is not None for t in trials for e in t.word_level_errors)


@dataclass
class BlockStats:
    block_index: int
    trial_index_range: tuple[int, int]
    accuracy_mean: float
    trial_count: int
    avg_response_delay_sec: Optional[float]


def block_stats(trials: list[TrialRecord]) -> list[BlockStats]:
    by_block: dict[int, list[TrialRecord]] = {}
    for trial in trials:
        by_block.setdefault(trial.block_index, []).append(trial)

    results = []
    for block_index, block_trials in sorted(by_block.items()):
        indices = [t.trial_index for t in block_trials]
        delays = [t.response_delay_sec for t in block_trials if t.response_delay_sec is not None]
        results.append(
            BlockStats(
                block_index=block_index,
                trial_index_range=(min(indices), max(indices)),
                accuracy_mean=mean(t.sentence_meaning_score for t in block_trials),
                trial_count=len(block_trials),
                avg_response_delay_sec=mean(delays) if delays else None,
            )
        )
    return results


@dataclass
class DataQualityCounts:
    completed_trials: int
    stt_processed_normally: int
    low_confidence_count: int
    vad_anomaly_count: int
    analysis_failed_count: int
    blank_response_count: int


def data_quality_counts(trials: list[TrialRecord]) -> DataQualityCounts:
    blanks = blank_response_trials(trials)
    return DataQualityCounts(
        completed_trials=len(trials),
        stt_processed_normally=len(trials) - len(blanks),
        low_confidence_count=len(low_confidence_trials(trials)),
        vad_anomaly_count=len(vad_anomaly_trials(trials)),
        analysis_failed_count=0,  # 파이프라인이 예외 없이 완주하면 항상 0 (현재 구조상 분석 자체가 실패하는 경로 없음)
        blank_response_count=len(blanks),
    )
