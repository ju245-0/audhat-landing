"""상담가 화면 이름 상수(한 곳). 통합 프롬프트 D4에 따라 이름을 바꿨다."""

NAV_ITEMS = [
    "세션 개요",
    "원자료 보기",  # 구 "원문 보기"
    "문항 목록",
    "문항 상세",
    "블록별 수행",
    "오류 · 난이도 분석",
    "세부 분석",  # 구 "청각 기억 세부"
    "데이터 품질",
    "기간별 추이",
    "수행 특성 요약",
    "상담가 메모",
    "채점 결과 (참고용 초안)",  # 새 채점 체계(config 기반): 원자료 건수 -> 오류 분포 -> 요소별 -> 점수(참고)
]
DISABLED_ITEM_LABEL = "세션 간 비교 (준비 중)"
COMING_SOON_SUFFIX = " (준비 중)"

# NAV_ITEMS 인덱스
(IDX_OVERVIEW, IDX_RAW, IDX_TRIAL_LIST, IDX_TRIAL_DETAIL, IDX_BLOCKS, IDX_ANALYSIS, IDX_DETAIL, IDX_QUALITY,
 IDX_TREND, IDX_SUMMARY, IDX_NOTES, IDX_SCORING) = range(12)

SMALL_N_NOTICE = "문항 수가 적어 참고용입니다(n={n}). 수치는 경향을 보는 용도로만 참고하세요."
SMALL_N_RECORD_NOTE = "기록 없음"
PRELIMINARY_TAG = "탐색적 지표"
SCORING_VERSION_LABEL = "scoring_version"
PREFERENCE_NOTE = ""
