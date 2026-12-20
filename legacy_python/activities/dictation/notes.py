# 청각 정보 처리 영역은 점수화하지 않고 규칙 기반 서술형 메모만 생성한다 (스펙 8번).
#
# 포지셔닝 원칙(스펙 0번): 이 도구는 진단이 아니라 수행 특성 관찰 도구이므로, 생성되는
# 문구는 "이 사용자는 ~가 나쁘다" 같은 단정형이 아니라 "~가 상대적으로 높게/낮게
# 관찰됨" 같은 관찰형으로 작성한다.
HIGH_PHONETIC_RATIO_THRESHOLD = 0.7
LOW_PHONETIC_RATIO_THRESHOLD = 0.3


def generate_info_processing_note(phonetic_similar_count: int, semantic_similar_count: int) -> str:
    total = phonetic_similar_count + semantic_similar_count
    if total == 0:
        return "발음 유사 및 의미 유사로 분류된 변형 오류가 없어 관찰할 근거가 부족함."

    phonetic_ratio = phonetic_similar_count / total

    if phonetic_ratio >= HIGH_PHONETIC_RATIO_THRESHOLD:
        return "발음 유사 대체 오류 비중이 상대적으로 높게 관찰됨 (청각 지각/음운 처리 단계와 관련될 수 있음)."
    if phonetic_ratio <= LOW_PHONETIC_RATIO_THRESHOLD:
        return "의미 유사 대체 오류 비중이 상대적으로 높게 관찰됨 (의미 처리/어휘 접근 단계와 관련될 수 있음)."
    return "발음 유사 오류와 의미 유사 오류의 비중이 비슷하게 관찰됨 (특정 처리 단계로 치우친 패턴은 뚜렷하지 않음)."
