from collections import defaultdict
from dataclasses import dataclass, field

from activities.dictation.notes import generate_info_processing_note
from activities.dictation.question_bank import load_lookup_sentences
from activities.dictation.repository import load_session_trials
from activities.dictation.schema import BlockSummary, ResponseDelayStats, SessionSummaryRecord, TrialRecord
from activities.dictation.scoring import (
    TrialAttentionPoint,
    TrialMemoryInput,
    compute_memory_score,
    compute_sustained_attention_score,
    compute_variability_stats,
)

_ERROR_TYPE_PROFILE_KEYS = [
    "omission",
    "insertion",
    "substitution_phonetic",
    "substitution_pronunciation_based_correct",
    "substitution_semantic",
    "substitution_unrelated",
    "transposition_adjacent",
    "transposition_non_adjacent",
]


def build_session_summary(session_id: str, user_id: str, trials: list[TrialRecord]) -> SessionSummaryRecord:
    """세션 종료 시 저장하는 요약 레코드를 만든다 (스펙 9번, 문항 데이터와 분리 저장)."""
    total_words = sum(t.sentence_word_count for t in trials) or 1
    counts: dict[str, int] = defaultdict(int)

    for trial in trials:
        for error in trial.word_level_errors:
            if error.error_type == "omission":
                counts["omission"] += 1
            elif error.error_type == "insertion":
                counts["insertion"] += 1
            elif error.error_type == "substitution":
                if error.sub_type == "phonetic_similar":
                    counts["substitution_phonetic"] += 1
                elif error.sub_type == "pronunciation_based_correct":
                    counts["substitution_pronunciation_based_correct"] += 1
                elif error.is_semantic_similar not in (None, 0):
                    counts["substitution_semantic"] += 1
                else:
                    counts["substitution_unrelated"] += 1
            elif error.error_type == "transposition":
                if error.transposition_type == "adjacent":
                    counts["transposition_adjacent"] += 1
                else:
                    counts["transposition_non_adjacent"] += 1

    error_type_profile = {key: counts.get(key, 0) / total_words for key in _ERROR_TYPE_PROFILE_KEYS}

    meaning_scores = [t.sentence_meaning_score for t in trials]
    durations = [t.trial_duration_sec for t in trials]
    delays = [t.response_delay_sec for t in trials]
    accuracy_sd, duration_sd, delay_stats = compute_variability_stats(meaning_scores, durations, delays)
    blocks = _build_block_summaries(trials)

    return SessionSummaryRecord(
        session_id=session_id,
        user_id=user_id,
        blocks=blocks,
        accuracy_trend=meaning_scores,
        accuracy_variability_sd=accuracy_sd,
        trial_duration_variability_sd=duration_sd,
        response_delay_stats=delay_stats,
        error_type_profile=error_type_profile,
    )


def _build_block_summaries(trials: list[TrialRecord]) -> list[BlockSummary]:
    by_block: dict[int, list[TrialRecord]] = defaultdict(list)
    for trial in trials:
        by_block[trial.block_index].append(trial)

    return [
        BlockSummary(
            block_index=block_index,
            accuracy_mean=sum(t.sentence_meaning_score for t in block_trials) / len(block_trials),
            trial_count=len(block_trials),
        )
        for block_index, block_trials in sorted(by_block.items())
    ]


@dataclass
class DictationSessionReport:
    """상담가 모드 세션 요약 화면에 필요한 값 (스펙 10)."""

    session_id: str
    total_trials: int
    total_words: int
    correct_rate: float
    omission_rate: float
    insertion_rate: float
    substitution_rate: float
    substitution_phonetic_rate: float
    substitution_pronunciation_based_correct_rate: float
    substitution_semantic_rate: float
    substitution_unrelated_rate: float
    transposition_rate: float
    transposition_adjacent_rate: float
    transposition_non_adjacent_rate: float
    order_accuracy_avg: float
    memory_score: float
    sustained_attention_score: float
    info_processing_note: str
    response_delay_stats: ResponseDelayStats  # 참고용 원자료 (점수 아님)
    response_delay_raw_sec: list[float] = field(default_factory=list)
    accuracy_trend: list[float] = field(default_factory=list)  # 수행 변동성 그래프용
    accuracy_variability_sd: float = 0.0
    trial_duration_variability_sd: float = 0.0
    session_elapsed_vs_error_rate: list[tuple[float, float]] = field(default_factory=list)
    trial_duration_by_index: list[tuple[int, float]] = field(default_factory=list)
    confidence_available: bool = False  # STT 엔진이 confidence를 전혀 주지 않으면 False
    low_confidence_trial_count: int = 0


def summarize_session(session_id: str) -> DictationSessionReport:
    trials = load_session_trials(session_id)
    sentences_by_id = {s.sentence_id: s for s in load_lookup_sentences()}

    total_words = 0
    correct = omission = insertion = substitution = 0
    phonetic = pronunciation_based_correct = semantic = unrelated = 0
    transposition_adjacent = transposition_non_adjacent = 0
    order_scores: list[float] = []
    memory_inputs: list[TrialMemoryInput] = []
    attention_points: list[TrialAttentionPoint] = []
    response_delays: list[float] = []
    elapsed_vs_error: list[tuple[float, float]] = []
    duration_by_index: list[tuple[int, float]] = []
    confidence_available = False
    low_confidence_trial_count = 0

    for trial in trials:
        sentence = sentences_by_id[trial.sentence_id]
        n_words = trial.sentence_word_count
        total_words += n_words

        consumed = 0
        trial_position_buckets = []
        trial_has_low_confidence = False

        for error in trial.word_level_errors:
            if error.stt_confidence is not None:
                confidence_available = True
            if error.low_confidence:
                trial_has_low_confidence = True

            if error.error_type == "omission":
                omission += 1
                consumed += 1
                if error.word_position_ratio:
                    trial_position_buckets.append(error.word_position_ratio)
            elif error.error_type == "insertion":
                insertion += 1
            elif error.error_type == "substitution":
                substitution += 1
                consumed += 1
                if error.word_position_ratio:
                    trial_position_buckets.append(error.word_position_ratio)
                if error.sub_type == "phonetic_similar":
                    phonetic += 1
                elif error.sub_type == "pronunciation_based_correct":
                    pronunciation_based_correct += 1
                elif error.is_semantic_similar not in (None, 0):
                    semantic += 1
                else:
                    unrelated += 1
            elif error.error_type == "transposition":
                consumed += 1
                if error.transposition_type == "adjacent":
                    transposition_adjacent += 1
                else:
                    transposition_non_adjacent += 1

        if trial_has_low_confidence:
            low_confidence_trial_count += 1

        correct += n_words - consumed
        order_scores.append(trial.order_accuracy_score)
        memory_inputs.append(
            TrialMemoryInput(
                sentence_meaning_score=trial.sentence_meaning_score,
                order_accuracy_score=trial.order_accuracy_score,
                sentence_word_count=n_words,
                error_position_buckets=trial_position_buckets,
            )
        )

        trial_error_rate = consumed / n_words if n_words else 0.0
        attention_points.append(
            TrialAttentionPoint(
                session_elapsed_time_sec=trial.session_elapsed_time_sec,
                error_rate=trial_error_rate,
                trial_duration_sec=trial.trial_duration_sec,
            )
        )
        if trial.response_delay_sec is not None:
            response_delays.append(trial.response_delay_sec)
        elapsed_vs_error.append((trial.session_elapsed_time_sec, trial_error_rate))
        duration_by_index.append((trial.trial_index, trial.trial_duration_sec))

    substitution_denominator = substitution or 1
    transposition_total = transposition_adjacent + transposition_non_adjacent
    transposition_denominator = transposition_total or 1

    meaning_scores = [t.sentence_meaning_score for t in trials]
    durations = [t.trial_duration_sec for t in trials]
    delays_for_stats = [t.response_delay_sec for t in trials]
    accuracy_sd, duration_sd, delay_stats = compute_variability_stats(meaning_scores, durations, delays_for_stats)

    return DictationSessionReport(
        session_id=session_id,
        total_trials=len(trials),
        total_words=total_words,
        correct_rate=(correct / total_words) if total_words else 0.0,
        omission_rate=(omission / total_words) if total_words else 0.0,
        insertion_rate=(insertion / total_words) if total_words else 0.0,
        substitution_rate=(substitution / total_words) if total_words else 0.0,
        substitution_phonetic_rate=phonetic / substitution_denominator,
        substitution_pronunciation_based_correct_rate=pronunciation_based_correct / substitution_denominator,
        substitution_semantic_rate=semantic / substitution_denominator,
        substitution_unrelated_rate=unrelated / substitution_denominator,
        transposition_rate=(transposition_total / total_words) if total_words else 0.0,
        transposition_adjacent_rate=transposition_adjacent / transposition_denominator,
        transposition_non_adjacent_rate=transposition_non_adjacent / transposition_denominator,
        order_accuracy_avg=(sum(order_scores) / len(order_scores)) if order_scores else 0.0,
        memory_score=compute_memory_score(memory_inputs),
        sustained_attention_score=compute_sustained_attention_score(attention_points, accuracy_sd, duration_sd),
        info_processing_note=generate_info_processing_note(phonetic + pronunciation_based_correct, semantic),
        response_delay_stats=delay_stats,
        response_delay_raw_sec=response_delays,
        accuracy_trend=meaning_scores,
        accuracy_variability_sd=accuracy_sd,
        trial_duration_variability_sd=duration_sd,
        session_elapsed_vs_error_rate=elapsed_vs_error,
        trial_duration_by_index=duration_by_index,
        confidence_available=confidence_available,
        low_confidence_trial_count=low_confidence_trial_count,
    )
