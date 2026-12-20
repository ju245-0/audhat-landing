"""소음 속 듣기: 소음 합성(SNR 정확도, 매번 새 소음, 목소리 분리), 답변 채점(번호 정규화, 변경 전/다른 정보 오류), 샘플 지문."""
import json
from pathlib import Path

import numpy as np
import pytest

from activities.listening_in_noise import config, mixer, scoring

HERE = Path(__file__).resolve().parents[1] / "activities" / "listening_in_noise"
SR = config.SAMPLE_RATE


def tone(freq, seconds, amp=0.3):
    t = np.arange(int(SR * seconds)) / SR
    return (amp * np.sin(2 * np.pi * freq * t)).astype(np.float32)


def clips():
    out = []
    for v, base in zip(config.BABBLE["voices"], (200, 330)):
        for n in range(6):
            out.append(mixer.Clip(f"{v[-12:]}-{n}", v, tone(base + 37 * n, 1.2 + 0.2 * n, amp=0.1 + 0.05 * n)))
    return out


def test_babble_voices_must_not_include_the_passage_voice():
    mixer.validate_babble()
    with pytest.raises(ValueError):
        mixer.validate_babble({**config.BABBLE, "voices": [config.PASSAGE_VOICE]})
    assert config.PASSAGE_VOICE not in config.BABBLE["voices"]


@pytest.mark.parametrize("snr", [10, 5, 0])
@pytest.mark.parametrize("talkers", [2, 4, 6])
def test_measured_snr_matches_the_target(talkers, snr):
    passage = tone(180, 4.0, amp=0.4)
    out, meta = mixer.mix(passage, clips(), talkers, snr, seed=3)
    assert meta["snr_db_measured"] == pytest.approx(snr, abs=0.05)
    assert len(out) == len(passage) + int(SR * (config.BABBLE_LEAD_IN_MS + config.BABBLE_TAIL_MS) / 1000)
    assert np.max(np.abs(out)) <= config.PEAK_LIMIT + 1e-6 and len(meta["talkers"]) == talkers


def test_each_mix_is_new_unless_a_seed_is_fixed():
    passage = tone(180, 3.0)
    a, ma = mixer.mix(passage, clips(), 4, 5)
    b, mb = mixer.mix(passage, clips(), 4, 5)
    assert not np.array_equal(a, b)  # seed=None → 호출마다 다른 소음
    c, _ = mixer.mix(passage, clips(), 4, 5, seed=11)
    d, _ = mixer.mix(passage, clips(), 4, 5, seed=11)
    assert np.array_equal(c, d)
    assert all(t["voice"] != config.PASSAGE_VOICE for t in ma["talkers"] + mb["talkers"])


def test_loudness_is_normalized_before_mixing_so_quiet_and_loud_passages_give_the_same_snr():
    quiet, loud = tone(180, 3.0, 0.02), tone(180, 3.0, 0.5)
    _, m1 = mixer.mix(quiet, clips(), 2, 5, seed=1)
    _, m2 = mixer.mix(loud, clips(), 2, 5, seed=1)
    assert m1["snr_db_measured"] == pytest.approx(m2["snr_db_measured"], abs=0.05)


def test_babble_sentences_are_unrelated_everyday_sentences():
    doc = json.loads((HERE / config.BABBLE_SENTENCES_FILE).read_text(encoding="utf-8"))
    sents = doc["sentences"]
    assert len(sents) >= 20 and len({s["id"] for s in sents}) == len(sents)
    assert not any(ch.isdigit() for s in sents for ch in s["text"])  # 지문의 숫자·시간 정보와 겹칠 거리를 만들지 않는다


def test_sample_passages_are_spoken_style_with_a_stored_pre_change_value():
    stories, questions = scoring.load_samples()
    assert len(stories) == 3 and len(questions) == 11
    for s in stories:
        assert s.difficulty_metadata["style"] == "spoken_2nd_person" and s.difficulty_metadata["scenario"]
    changed = [q for q in questions if q.difficulty_metadata["has_change"]]
    assert len(changed) == 3 and all(q.difficulty_metadata["pre_change_accepted"] for q in changed)
    # 변경 전/후 값이 서로 다르게 들린다: 같은 허용 답을 공유하지 않는다
    for q in changed:
        assert not set(q.units[0].accepted) & set(q.difficulty_metadata["pre_change_accepted"])


def find(qid):
    stories, questions = scoring.load_samples()
    q = next(x for x in questions if x.question_id == qid)
    return q, next(s for s in stories if s.story_id == q.story_id)


def test_scoring_correct_pre_change_and_cross_info():
    q, s = find("LIN_S01Q3")  # 물건은 몇 시쯤 도착하나요? 정답 4시, 변경 전 2시
    assert scoring.score_answer(q, s, "네 시")["status"] == "correct"
    pre = scoring.score_answer(q, s, "2시")
    assert pre["status"] == "incorrect" and pre["error_type"] == "pre_change"
    cross = scoring.score_answer(q, s, "경비실")  # 같은 지문의 다른 정보
    assert cross["error_type"] == "cross_info"
    assert scoring.score_answer(q, s, "7시")["error_type"] == "not_mentioned"
    assert scoring.score_answer(q, s, "", auto_submitted=True)["status"] == "timeout"
    assert scoring.score_answer(q, s, "모름")["status"] == "dont_know"


@pytest.mark.parametrize("spoken", ["7-4", "7다시4", "7 다시 4", "칠다시사", "칠 다시 사", "7의 4", "7의4"])
def test_car_number_spoken_variants_are_accepted(spoken):
    q, s = find("LIN_S03Q2")
    assert scoring.score_answer(q, s, spoken)["status"] == "correct", spoken


def test_car_number_before_change_and_hyphen_normalization():
    q, s = find("LIN_S03Q2")
    assert scoring.score_answer(q, s, "3다시2")["error_type"] == "pre_change"
    assert scoring.score_answer(q, s, "3의 2")["error_type"] == "pre_change"
    assert scoring.normalize_number_answer("3 다시 2") == "3-2" and scoring.normalize_number_answer("3의 2") == "3-2"
    assert scoring.normalize_number_answer("2호선") == "2호선"  # 숫자 사이가 아니면 건드리지 않는다


def test_noise_levels_follow_the_requested_table_and_passage_difficulty_is_fixed():
    from core import difficulty as d

    got = [(d.level_params("listening_in_noise", n)["talkers"], d.level_params("listening_in_noise", n)["snr_db"]) for n in (1, 2, 3, 4, 5)]
    assert got == [(2, 10), (4, 10), (4, 5), (4, 0), (6, 0)]
    fixed = d.load()["activities"]["listening_in_noise"]["fixed_params"]
    assert (fixed["info_items"], fixed["mid_passage_changes"], fixed["sentence_length"]) == (4, 1, "short")
