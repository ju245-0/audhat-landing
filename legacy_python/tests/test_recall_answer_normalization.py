import pytest

from activities.recall_answer.normalization import normalize_answer, normalize_response_units


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("  사과  ", "사과"),
        ("사 과\t세 개", "사과세개"),
        ("사과", "사과"),
        ("  HELLO World!!!  ", "helloworld"),
        ("사과,,,", "사과"),
        ("사과,배", "사과,배"),
    ],
)
def test_normalize_answer(raw, expected):
    assert normalize_answer(raw) == expected


def test_single_unit_response_does_not_split_on_comma():
    assert normalize_response_units("사과, 배", required_unit_count=1) == ["사과,배"]


def test_multi_unit_response_splits_original_text_by_comma():
    assert normalize_response_units(" 태오 , 공 원! ", required_unit_count=2) == ["태오", "공원"]


def test_multi_unit_response_preserves_empty_split_parts():
    assert normalize_response_units("태오,", required_unit_count=2) == ["태오", ""]


def test_required_unit_count_must_be_positive():
    with pytest.raises(ValueError, match="must be positive"):
        normalize_response_units("답", required_unit_count=0)
