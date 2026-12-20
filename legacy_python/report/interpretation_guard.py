"""자동 생성 서술 문구에 대한 절대 원칙(0번 규칙) 가드.

이 모듈은 다른 어떤 화면 코드에도 종속되지 않는다. 상담가 모드의 모든 화면은
서술형 문구를 렌더링할 때 반드시 이 모듈의 함수를 거쳐야 하고, 자유 생성형
텍스트(LLM 등)로 문구를 만들지 않는다 - 오직 사전 정의된 템플릿 + 수치 삽입만
허용한다. 나중에 다른 활동(목소리 반응하기 등) 리포트 화면에서도 그대로
재사용한다.
"""

import logging
from typing import Optional

logger = logging.getLogger("audhat.interpretation_guard")

# 진단명/결핍을 단정하는 표현 블랙리스트. 하나라도 매치되면 문구를 화면에 노출하지 않는다.
BLACKLIST_TERMS = [
    "주의력 부족",
    "주의력 결핍",
    "ADHD",
    "장애",
    "질환",
    "진단",
    "판정",
    "의심됩니다",
    "확실합니다",
]

FIXED_DISCLAIMER = (
    "이 요약은 프로그램에서 수집된 수행 데이터를 규칙 기반으로 요약한 것이며, "
    "임상적 진단이나 의학적 판단을 대신하지 않습니다."
)

VOICE_DATA_POLICY_SHORT = "음성원본 정책상 미저장"
VOICE_DATA_POLICY_NOTICE = (
    "음성 원본은 저장하지 않습니다. STT로 변환된 텍스트와 신뢰도 점수만 보관되며, "
    "재생 가능한 녹음 파일은 세션 종료 즉시 삭제됩니다."
)

_ERROR_TYPE_LABELS = {
    "omission": "누락",
    "insertion": "추가",
    "substitution_phonetic": "발음 유사 대체",
    "substitution_semantic": "의미 유사 대체",
    "substitution_unrelated": "무관 대체",
    "transposition_adjacent": "인접 어순 도치",
    "transposition_non_adjacent": "원거리 어순 도치",
}


def find_blacklisted_term(text: str) -> Optional[str]:
    for term in BLACKLIST_TERMS:
        if term in text:
            return term
    return None


def render_observation(text: str) -> Optional[str]:
    """블랙리스트 검사를 통과한 문구만 반환한다.

    실패하면 화면에 노출하지 않고(None 반환) 로그만 남긴다 - 진단/판정처럼
    읽히는 문구가 상담가 모드에 나타나는 걸 막는 마지막 방어선이다.
    """
    hit = find_blacklisted_term(text)
    if hit:
        logger.warning("차단된 관찰 문구: %r (금지어: %r)", text, hit)
        return None
    return text


# --- 조건 -> 템플릿 매핑 함수들 (스펙 3-10) ---
# 임계값은 예시 수치이며 실제 데이터 분포를 보고 조정 가능하도록 상수로 뺀다.
LATE_BLOCK_DECLINE_THRESHOLD_PP = 10.0
LENGTH_EFFECT_THRESHOLD_PP = -15.0
RESPONSE_DELAY_OUTLIER_SD_MULTIPLIER = 1.5


def template_late_block_decline(first_block_accuracy: float, last_block_accuracy: float) -> Optional[str]:
    drop_pp = (first_block_accuracy - last_block_accuracy) * 100
    if drop_pp > LATE_BLOCK_DECLINE_THRESHOLD_PP:
        return render_observation("후반 블록에서 평균 정확도가 감소하는 양상이 관찰됨")
    return None


def template_dominant_error_type(error_type_profile: dict[str, float]) -> Optional[str]:
    # substitution_pronunciation_based_correct는 표기만 다를 뿐 정답으로 채점되는 항목이라
    # "오류 유형" 경쟁에서 제외한다 (포함하면 "정답이 주요 오류로 나타남" 같은 말이 안 되는
    # 문구가 나올 수 있음).
    candidates = {k: v for k, v in error_type_profile.items() if k != "substitution_pronunciation_based_correct"}
    if not candidates or max(candidates.values(), default=0.0) <= 0:
        return None
    dominant_key = max(candidates, key=candidates.get)
    label = _ERROR_TYPE_LABELS.get(dominant_key, dominant_key)
    return render_observation(f"{label} 오류가 주요 오류 유형으로 나타남")


def template_length_effect(short_group_accuracy: float, long_group_accuracy: float) -> Optional[str]:
    diff_pp = (long_group_accuracy - short_group_accuracy) * 100
    if diff_pp < LENGTH_EFFECT_THRESHOLD_PP:
        return render_observation("문장 길이가 길어질수록 정확도가 낮아지는 경향이 관찰됨")
    return None


def template_late_position_error(early_rate: float, late_rate: float) -> Optional[str]:
    if late_rate > early_rate:
        return render_observation("문장 뒤쪽 위치에서 오류가 상대적으로 많이 관찰됨")
    return None


def template_low_confidence_present(has_low_confidence: bool) -> Optional[str]:
    if has_low_confidence:
        return render_observation("일부 문항에서 STT 신뢰도가 낮아 결과 해석에 주의가 필요함")
    return None


def template_response_delay_outlier(
    trial_index: int,
    delay: float,
    mean_delay: float,
    sd_delay: float,
    threshold_multiplier: float = RESPONSE_DELAY_OUTLIER_SD_MULTIPLIER,
) -> Optional[str]:
    if sd_delay <= 0:
        return None
    if delay > mean_delay + threshold_multiplier * sd_delay:
        return render_observation(f"{trial_index}번 문항에서 상대적으로 긴 발화 시작 지연이 관찰됨")
    return None


# --- 데이터 품질 화면(3-8)의 "해석 권장사항" 문구 ---
def recommendation_recheck_low_confidence() -> Optional[str]:
    return render_observation("사용자 오류 단정 대신 재확인 권장")


def recommendation_recheck_vad_anomaly() -> Optional[str]:
    return render_observation("발화 구간 인식이 불안정했을 수 있어 재확인 권장")


def recommendation_recheck_blank_response() -> Optional[str]:
    return render_observation("무응답 여부를 재확인 권장")


# --- 청각 기억 세부 화면(3-7)의 고정 해설 문구 ---
def word_accuracy_vs_meaning_score_note() -> Optional[str]:
    return render_observation(
        "단어 정확도는 개별 단어가 그대로 재현됐는지만 보고, 문장 의미 보존율은 발음유사·"
        "의미유사 대체에 부분 점수를 반영한 값이라 두 수치가 다르게 나타날 수 있음"
    )
