from report.interpretation_guard import (
    BLACKLIST_TERMS,
    render_observation,
    template_dominant_error_type,
    template_late_block_decline,
    template_late_position_error,
    template_length_effect,
    template_low_confidence_present,
    template_response_delay_outlier,
)


def test_render_observation_passes_clean_text():
    assert render_observation("후반 블록에서 평균 정확도가 감소하는 양상이 관찰됨") is not None


def test_render_observation_blocks_every_blacklisted_term():
    """금지어 강제 주입 테스트 (스펙 10번): 블랙리스트 단어가 하나라도 섞이면 무조건 차단되어야 한다."""
    for term in BLACKLIST_TERMS:
        injected = f"이 사용자는 {term} 상태로 보입니다"
        assert render_observation(injected) is None, f"'{term}' 이 차단되지 않음"


def test_template_late_block_decline_fires_above_threshold():
    assert template_late_block_decline(first_block_accuracy=0.9, last_block_accuracy=0.75) is not None
    assert template_late_block_decline(first_block_accuracy=0.9, last_block_accuracy=0.85) is None


def test_template_dominant_error_type_uses_korean_label_not_raw_key():
    text = template_dominant_error_type({"omission": 0.1, "substitution_unrelated": 0.3, "insertion": 0.05})
    assert text is not None
    assert "무관 대체" in text
    assert "substitution_unrelated" not in text


def test_template_length_effect_threshold():
    assert template_length_effect(short_group_accuracy=0.9, long_group_accuracy=0.7) is not None
    assert template_length_effect(short_group_accuracy=0.9, long_group_accuracy=0.8) is None


def test_template_late_position_error():
    assert template_late_position_error(early_rate=0.1, late_rate=0.4) is not None
    assert template_late_position_error(early_rate=0.4, late_rate=0.1) is None


def test_template_low_confidence_present():
    assert template_low_confidence_present(True) is not None
    assert template_low_confidence_present(False) is None


def test_template_response_delay_outlier():
    assert template_response_delay_outlier(trial_index=7, delay=3.0, mean_delay=0.4, sd_delay=0.3) is not None
    assert template_response_delay_outlier(trial_index=7, delay=0.5, mean_delay=0.4, sd_delay=0.3) is None
    assert template_response_delay_outlier(trial_index=7, delay=3.0, mean_delay=0.4, sd_delay=0.0) is None
