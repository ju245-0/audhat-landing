from activities.dictation.error_classification import (
    categorize_word_position,
    classify_substitution,
    classify_trial_errors,
)
from activities.dictation.notes import generate_info_processing_note
from activities.dictation.phonetic import is_phonetically_similar, levenshtein_distance, to_standard_pronunciation
from activities.dictation.semantic import NullSemanticSimilarityJudge
from activities.dictation.pos_tagging import estimate_pos_role
from activities.dictation.scoring import (
    TrialAttentionPoint,
    TrialMemoryInput,
    compute_memory_score,
    compute_order_accuracy_score,
    compute_sentence_meaning_score,
    compute_sustained_attention_score,
    compute_variability_stats,
)
from activities.dictation.schema import Sentence, Word
from activities.dictation.session_ordering import build_balanced_session_order
from activities.dictation.vad import StreamingVAD


def _spec_example_sentence() -> Sentence:
    """스펙 4번의 예시 문장: 노란 모자를 쓴 아이가 뛰어간다."""
    return Sentence(
        sentence_id="S001",
        text="노란 모자를 쓴 아이가 뛰어간다.",
        word_count=5,
        difficulty_level=2,
        words=[
            Word("w1", "노란", "modifier"),
            Word("w2", "모자를", "head_noun"),
            Word("w3", "쓴", "modifier"),
            Word("w4", "아이가", "head_noun"),
            Word("w5", "뛰어간다", "head_verb"),
        ],
    )


def test_pos_tagging_matches_spec_example():
    assert estimate_pos_role("노란") == "modifier"
    assert estimate_pos_role("모자를") == "head_noun"
    assert estimate_pos_role("쓴") == "modifier"
    assert estimate_pos_role("아이가") == "head_noun"
    assert estimate_pos_role("뛰어간다") == "head_verb"
    assert estimate_pos_role("크게") == "modifier"  # 부사어
    assert estimate_pos_role("그리고") == "function"


def test_levenshtein_distance_basic():
    assert levenshtein_distance("가나다", "가나다") == 0
    assert levenshtein_distance("", "가나") == 2


def test_phonetic_similarity():
    assert is_phonetically_similar("아이가", "아이") is True  # 조사 하나 차이
    assert is_phonetically_similar("아이가", "자동차") is False


def test_to_standard_pronunciation_liaison():
    assert to_standard_pronunciation("일은") == "이른"
    assert to_standard_pronunciation("옷이") == "오시"
    assert to_standard_pronunciation("곧아") == "고다"
    assert to_standard_pronunciation("먹었다") == "머겄다"


def test_to_standard_pronunciation_palatalization_takes_priority_over_plain_liaison():
    # ㄷ/ㅌ받침 + "이"는 단순 연음("구디")이 아니라 구개음화("구지")가 맞다.
    assert to_standard_pronunciation("굳이") == "구지"
    assert to_standard_pronunciation("밭이") == "바치"


def test_to_standard_pronunciation_skips_cluster_batchim():
    # 겹받침(ㅄ 등)은 이번 범위에서 다루지 않으므로 원문 그대로 유지되어야 한다.
    assert to_standard_pronunciation("값이") == "값이"


def test_classify_substitution_falls_back_to_pronunciation_when_orthography_differs():
    """표기 비교로는 임계값을 못 넘지만, 표준발음으로 정규화하면 일치하는 합성 케이스.
    (실제 단어 조합은 아니고, 우선순위 로직(표기 -> 정규화발음 -> 의미) 자체를 검증하기 위한 것)."""
    original, response = "먹은것은", "거것은"
    assert is_phonetically_similar(original, response) is False  # 표기 기준으로는 무관 판정 나와야 함
    assert is_phonetically_similar(to_standard_pronunciation(original), to_standard_pronunciation(response)) is True

    sub_type, grade = classify_substitution(original, response, NullSemanticSimilarityJudge())
    assert sub_type == "pronunciation_based_correct"
    assert grade is None


def test_classify_substitution_prefers_orthographic_match_when_both_qualify():
    # 표기 기준으로 이미 유사하면(예: 아이가->아이) 기존과 동일하게 phonetic_similar를 유지한다.
    sub_type, _ = classify_substitution("아이가", "아이", NullSemanticSimilarityJudge())
    assert sub_type == "phonetic_similar"


def test_word_position_bucket():
    assert categorize_word_position(0, 5) == "early"
    assert categorize_word_position(3, 5) == "middle"  # 스펙 9번 예시(아이가, idx3/5)와 일치
    assert categorize_word_position(4, 5) == "late"


def test_classify_trial_errors_reproduces_spec_transposition_example():
    """스펙 9번 예시: STT 결과가 '모자를 쓴 아이 노란 뛰어간다'일 때
    w1(노란)은 원거리 어순도치(response_position=4, paired=w2), w4(아이가)는 발음유사 변형."""
    sentence = _spec_example_sentence()
    errors = classify_trial_errors(sentence, "모자를 쓴 아이 노란 뛰어간다")
    by_word_id = {e.word_id: e for e in errors}

    transposition = by_word_id["w1"]
    assert transposition.error_type == "transposition"
    assert transposition.transposition_type == "non_adjacent"
    assert transposition.original_position == 1
    assert transposition.response_position == 4
    assert transposition.paired_word_id == "w2"

    substitution = by_word_id["w4"]
    assert substitution.error_type == "substitution"
    assert substitution.response_form == "아이"
    assert substitution.sub_type == "phonetic_similar"
    assert substitution.word_position_ratio == "middle"

    # 정반응(모자를/쓴/뛰어간다)은 word_level_errors 에 포함되지 않는다.
    assert "w2" not in by_word_id
    assert "w3" not in by_word_id
    assert "w5" not in by_word_id


def test_classify_trial_errors_adjacent_transposition():
    sentence = Sentence(
        sentence_id="S099",
        text="빨간 사과를 먹었다.",
        word_count=3,
        difficulty_level=1,
        words=[
            Word("w1", "빨간", "modifier"),
            Word("w2", "사과를", "head_noun"),
            Word("w3", "먹었다", "head_verb"),
        ],
    )
    errors = classify_trial_errors(sentence, "사과를 빨간 먹었다")
    by_word_id = {e.word_id: e for e in errors}

    assert by_word_id["w1"].error_type == "transposition"
    assert by_word_id["w1"].transposition_type == "adjacent"
    assert by_word_id["w1"].paired_word_id == "w2"
    assert by_word_id["w2"].paired_word_id == "w1"


def test_sentence_meaning_score_all_correct():
    sentence = _spec_example_sentence()
    errors = classify_trial_errors(sentence, sentence.text.rstrip("."))
    assert compute_sentence_meaning_score(sentence.word_count, errors) == 1.0


def test_sentence_meaning_score_equal_weight_formula():
    sentence = _spec_example_sentence()
    # w1 도치(0점 취급) + w4 발음유사 변형(1.0점) + 나머지 3개 정반응(각 1.0점)
    errors = classify_trial_errors(sentence, "모자를 쓴 아이 노란 뛰어간다")
    score = compute_sentence_meaning_score(sentence.word_count, errors)
    # correct=3(모자를,쓴,뛰어간다) + phonetic=1 = 4, 도치(노란)는 0 / 5 = 0.8
    assert score == 0.8


def test_sentence_meaning_score_semantic_grade_partial_credit():
    sentence = _spec_example_sentence()
    errors = classify_trial_errors(sentence, "모자를 쓴 아이 노란 뛰어간다")
    substitution = next(e for e in errors if e.word_id == "w4")
    substitution.sub_type = "unrelated"  # 발음유사가 아니라고 가정하고 의미유사 등급을 매겨봄
    substitution.is_semantic_similar = 2
    score = compute_sentence_meaning_score(sentence.word_count, errors)
    # correct=3 + semantic(2/3) = 3.667 / 5 = 0.7333...
    assert abs(score - (3 + 2 / 3) / 5) < 1e-9


def test_sentence_meaning_score_pronunciation_based_correct_gets_full_credit():
    sentence = _spec_example_sentence()
    errors = classify_trial_errors(sentence, "모자를 쓴 아이 노란 뛰어간다")
    substitution = next(e for e in errors if e.word_id == "w4")
    substitution.sub_type = "pronunciation_based_correct"  # 표기는 다르지만 표준발음이 같다고 가정
    score = compute_sentence_meaning_score(sentence.word_count, errors)
    # correct=3 + pronunciation_based_correct=1(만점) = 4 / 5 = 0.8, phonetic_similar와 동일하게 만점 취급
    assert score == 0.8


def test_order_accuracy_score():
    sentence = _spec_example_sentence()
    errors = classify_trial_errors(sentence, "모자를 쓴 아이 노란 뛰어간다")
    # 도치된 단어 1개(w1) / 전체 5개
    assert compute_order_accuracy_score(sentence.word_count, errors) == 0.8


def test_info_processing_note_thresholds():
    assert "음운 처리" in generate_info_processing_note(phonetic_similar_count=8, semantic_similar_count=2)
    assert "의미 처리" in generate_info_processing_note(phonetic_similar_count=1, semantic_similar_count=9)
    assert "나쁘다" not in generate_info_processing_note(8, 2)  # 단정형 문구 금지 (스펙 0번)


def test_memory_score_penalizes_late_position_errors():
    early = [
        TrialMemoryInput(0.8, 1.0, 5, ["early", "early"]),
        TrialMemoryInput(0.8, 1.0, 5, ["early", "early"]),
    ]
    late = [
        TrialMemoryInput(0.8, 1.0, 5, ["late", "late"]),
        TrialMemoryInput(0.8, 1.0, 5, ["late", "late"]),
    ]
    assert compute_memory_score(late) < compute_memory_score(early)


def test_memory_score_penalizes_length_effect():
    stable = [TrialMemoryInput(0.9, 1.0, n, []) for n in (3, 5, 8, 10)]
    degrading = [
        TrialMemoryInput(score, 1.0, n, [])
        for score, n in zip((0.95, 0.85, 0.6, 0.3), (3, 5, 8, 10))
    ]
    assert compute_memory_score(degrading) < compute_memory_score(stable)


def test_sustained_attention_score_penalizes_increasing_error_trend():
    stable_points = [TrialAttentionPoint(t, 0.2, 5.0) for t in (0, 10, 20, 30)]
    worsening_points = [
        TrialAttentionPoint(t, rate, 5.0) for t, rate in zip((0, 10, 20, 30), (0.0, 0.2, 0.5, 0.9))
    ]
    stable_score = compute_sustained_attention_score(stable_points, accuracy_variability_sd=0.0, trial_duration_variability_sd=0.0)
    worsening_score = compute_sustained_attention_score(worsening_points, accuracy_variability_sd=0.0, trial_duration_variability_sd=0.0)
    assert worsening_score < stable_score


def test_sustained_attention_score_penalizes_variability():
    points = [TrialAttentionPoint(t, 0.2, 5.0) for t in (0, 10, 20, 30)]
    low_variability = compute_sustained_attention_score(points, accuracy_variability_sd=0.0, trial_duration_variability_sd=0.0)
    high_variability = compute_sustained_attention_score(points, accuracy_variability_sd=0.3, trial_duration_variability_sd=3.0)
    assert high_variability < low_variability


def test_compute_variability_stats():
    accuracy_sd, duration_sd, delay_stats = compute_variability_stats(
        meaning_scores=[0.9, 0.8, 0.7],
        trial_durations=[5.0, 6.0, 7.0],
        response_delays=[1.0, 1.5, None],
    )
    assert accuracy_sd > 0
    assert duration_sd > 0
    assert delay_stats.mean == 1.25
    assert delay_stats.median == 1.25


def test_build_balanced_session_order_spreads_difficulty():
    import random

    sentences = []
    for level in (1, 2, 3):
        for i in range(4):
            sentences.append(
                Sentence(f"L{level}-{i}", f"문장{level}-{i}", word_count=3, difficulty_level=level, words=[])
            )

    ordered = build_balanced_session_order(sentences, rng=random.Random(42))
    levels = [s.difficulty_level for s in ordered]

    # 라운드로빈 구조라면 앞의 3개(1라운드) 안에 서로 다른 난이도가 최소 2개는 섞여야 하고,
    # 같은 난이도가 4번 연속으로 몰리는 일은 없어야 한다(원래 순서라면 1,1,1,1,2,2,2,2,3,3,3,3).
    assert len(set(levels[:3])) >= 2
    for i in range(len(levels) - 3):
        assert len(set(levels[i : i + 4])) > 1


class _FakeVadEngine:
    """webrtcvad.Vad 대체용 스텁: 미리 정해진 True/False 시퀀스를 순서대로 반환."""

    def __init__(self, decisions: list[bool]):
        self._decisions = decisions
        self._index = 0

    def is_speech(self, _frame: bytes, _sample_rate: int) -> bool:
        decision = self._decisions[self._index]
        self._index += 1
        return decision


def test_streaming_vad_detects_speech_start_and_end():
    frame_bytes = b"\x00\x00" * 320  # 20ms @16kHz, 내용은 fake engine이 대체하므로 무의미
    # 무음 1프레임 -> 발화 20프레임(400ms, 최소 발화시간 300ms 이상) -> 무음으로 종료 판정(1.3초/20ms=65프레임)
    decisions = [False] + [True] * 20 + [False] * 65
    vad = StreamingVAD(sample_rate=16000, vad_engine=_FakeVadEngine(decisions))

    events = {"start": None, "end": None}
    vad.on_speech_start = lambda t: events.__setitem__("start", t)
    vad.on_speech_end = lambda t: events.__setitem__("end", t)

    for i, _ in enumerate(decisions):
        vad.feed(frame_bytes, chunk_start_time=i * 0.02)  # 실사용에서는 각 청크가 실제 캡처 시각을 가짐
        if vad.ended:
            break

    assert events["start"] is not None
    assert events["end"] is not None
    assert events["end"] > events["start"]


def test_streaming_vad_does_not_start_on_brief_noise():
    frame_bytes = b"\x00\x00" * 320
    decisions = [True] + [False] * 10  # 디바운스(2프레임) 미달 -> 발화 시작으로 인정되면 안 됨
    vad = StreamingVAD(sample_rate=16000, vad_engine=_FakeVadEngine(decisions))

    for _ in decisions:
        vad.feed(frame_bytes, chunk_start_time=0.0)

    assert vad.speech_started is False


def test_streaming_vad_ignores_brief_blip_and_keeps_waiting():
    """숨소리 등으로 짧게(디바운스는 넘지만 최소 발화시간 미만) 튀는 소리는
    발화 종료로 오판하지 않고 새 발화 시작을 계속 기다려야 한다."""
    frame_bytes = b"\x00\x00" * 320
    # 2프레임(40ms) 짜리 짧은 blip -> 무음 66프레임(1.32초, 종료 임계 초과) -> 진짜 발화 20프레임 -> 무음 66프레임
    decisions = [True, True] + [False] * 66 + [True] * 20 + [False] * 66
    vad = StreamingVAD(sample_rate=16000, vad_engine=_FakeVadEngine(decisions))

    start_events = []
    vad.on_speech_start = lambda t: start_events.append(t)
    end_events = []
    vad.on_speech_end = lambda t: end_events.append(t)

    for i, _ in enumerate(decisions):
        vad.feed(frame_bytes, chunk_start_time=i * 0.02)
        if vad.ended:
            break

    assert len(end_events) == 1  # 짧은 blip에서는 종료 이벤트가 발생하지 않아야 함
    assert len(start_events) == 2  # blip 1회(오탐) + 진짜 발화 1회


def test_extra_sentence_files_in_the_bank_folder_are_merged_and_duplicate_ids_are_refused(tmp_path):
    import json

    from activities.dictation.question_bank import load_question_bank

    base = load_question_bank()
    one = base[0].to_dict()
    other = dict(one, sentence_id="NEW001", text="새로 넣은 문장이다.")
    folder = tmp_path / "bank.d"
    folder.mkdir()
    (folder / "more.json").write_text(json.dumps([other], ensure_ascii=False), encoding="utf-8")
    merged = load_question_bank(extra_dir=folder)
    assert len(merged) == len(base) + 1 and merged[-1].sentence_id == "NEW001"
    (folder / "dup.json").write_text(json.dumps([one], ensure_ascii=False), encoding="utf-8")
    with __import__("pytest").raises(ValueError, match="겹칩니다"):
        load_question_bank(extra_dir=folder)
