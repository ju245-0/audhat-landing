"""통합 계층 설정(분량 포함, 단일 출처). 활동 내부 상수는 어댑터가 활동을 만들기 전에 이 값으로 덮어쓴다.

[가정] 값은 이 파일 맨 아래 ASSUMED_VALUES에 이름을 모아 두었다. 파일럿에서 실측하면 여기 한 곳만 바꾼다.
문구 카탈로그(core/integration/messages.json)의 문장도 전부 [가정]이며 MESSAGES_ARE_ASSUMED로 표시한다.
"""

# 활동별 분량. 문항(item)의 단위는 활동 명세를 따른다:
#   dictation=문장 1개, voice_response=문제 1개(기록 trial은 화자 전환 사건), cheonggi_baekgi=본 trial 1개,
#   recall_answer=이야기 1개(질문 2개 포함; 사용자 확정: 이야기 1 x 블록 2, 질문 총 4개).
ACTIVITY_VOLUME = {
    "dictation": {"items_per_block": 2, "blocks": 3},
    "voice_response": {"items_per_block": 2, "blocks": 1},
    "recall_answer": {"items_per_block": 1, "blocks": 2},  # 문제 1개 = 지문 1개 + 질문 2개
    "cheonggi_baekgi": {"items_per_block": 4, "blocks": 2, "practice_items": 2},
    "song_word": {"items_per_block": 1, "blocks": 1},  # 문제 1개 = 노래 1곡(반응 + 사후 보고). 곡은 audio_packs/song_word/ 의 검증된 팩에서 가져온다
    # [v2] 새 활동(테스트·시연 모드에서만 나온다)
    "cheongbaek_flags": {"items_per_block": 20, "blocks": 2},  # 문제 1개 = 지시 1개. 지시 간격은 난이도 레벨표(L1 4.0초)
    "shape_direction_switch": {"items_per_block": 26, "blocks": 2},  # 문제 1개 = 시행 1개. 2블록 = 52시행 = 약 5분(L1 시간표)
    "listening_in_noise": {"items_per_block": 1, "blocks": 2},  # 문제 1개 = 소음 속 지문 1개 + 질문 2개(기억하고 답변하기와 같다)
}

# [v2] 모드별 활동 목록(설정으로 바꾼다). 일반 모드는 v1 배분(원래 5개 활동)을 그대로 쓴다. 새 활동 3개(청기백기, 모양 방향 바꾸기, 소음 속 듣기)는
# Phase 2에서 만든 뒤 test, demo 목록에만 넣는다(개인화·배분은 보류라 daily에는 넣지 않는다). 목록에 없는 활동은 그 모드에서 나오지 않는다.
ACTIVITY_LISTS = {
    "daily": ("dictation", "voice_response", "recall_answer", "cheonggi_baekgi", "song_word"),
    "test": ("dictation", "voice_response", "recall_answer", "cheonggi_baekgi", "song_word",
             "cheongbaek_flags", "shape_direction_switch", "listening_in_noise"),
    "demo": ("dictation", "voice_response", "recall_answer", "cheonggi_baekgi", "song_word",
             "cheongbaek_flags", "shape_direction_switch", "listening_in_noise"),
}

# 오늘의 활동 선정에 노래 속 단어 찾기를 넣을지. 실제 음원 팩(verified: true)이 준비되기 전에는 False.
SONG_WORD_IN_DAILY_PLAN = True  # 5개 활동 모두 오늘의 활동·상담가·결과에 연결
# 각 항목은 선택적으로 blocks_min / blocks_max(기본 = blocks)를 가질 수 있다.

# [가정] 문항 1개당 예상 시간(초). 파일럿에서 실측해 교체한다.
# recall_answer는 이야기 재생 시간을 포함해 "블록 단위"로 정의한다(est_block_seconds_override).
EST_ITEM_SECONDS = {
    "dictation": 12,  # 받아 말하기 창의 기존 추정치(AVG_SECONDS_PER_TRIAL_ESTIMATE)
    "voice_response": 35,  # cue + 발화 재생 + 문제 사이 대기 5초
    "recall_answer": None,
    "cheonggi_baekgi": 13,  # ITI 1초 + 음성 약 6초 + 응답 5~6초
    "cheongbaek_flags": 4,  # [가정] 지시 간격 4.0초(L1)
    "shape_direction_switch": 6,  # [가정] 반응 창 2초 + 시행 간격 3초 + 단서·준비 시간 분담
    "listening_in_noise": None,
    "song_word": 60,  # 노래 1곡(개발용 음원 약 41초) + 마지막 반응 대기 + 사후 보고 [가정]
}
EST_BLOCK_SECONDS_OVERRIDE = {
    "recall_answer": 60,  # 이야기(약 25초) + 질문 2개 + 입력(10초 x 2)
    "listening_in_noise": 70,  # [가정] 소음 속 지문(약 30초) + 질문 2개 + 입력(10초 x 2)
}

DAILY_BLOCK_WEIGHT_TOTAL = 10  # [가정] 하루 분량. 1블록 가중치 = 이 값 / 활동 블록 수

# [v2] 패드 활동(6키 패드 또는 숫자 키패드로 입력): 활동 id -> 화면 기호 종류(core/keypad.py SYMBOLS). 패드 키 처리는 이 활동이 실행되는 동안 그 활동 창에서만 한다.
PAD_ACTIVITY_KIND = {"cheongbaek_flags": "flags", "shape_direction_switch": "shape", "cheonggi_baekgi": "tri_sq", "voice_response": "ox"}
# 시작 화면에 보이는 입력 장치(패드 활동은 현재 활동의 기호로 키 안내가 덧붙는다)
INPUT_DEVICE_TEXT = {
    "dictation": "입력 장치: 마이크(말하기)와 키보드(Enter)",
    "recall_answer": "입력 장치: 키보드(글자 입력)",
    "listening_in_noise": "입력 장치: 키보드(글자 입력)",
    "song_word": "입력 장치: 키보드(Space)",
    "cheonggi_baekgi": "입력 장치: 6키 패드(또는 키보드 숫자 키패드) + 키보드(Space, Enter)",
    "voice_response": "입력 장치: 6키 패드(또는 키보드 숫자 키패드)",
    "cheongbaek_flags": "입력 장치: 6키 패드(또는 키보드 숫자 키패드)",
    "shape_direction_switch": "입력 장치: 6키 패드(또는 키보드 숫자 키패드)",
}

# 테스트 모드 설정 화면에서 블록당 문제 수 입력의 상한(새 활동 모양 방향 바꾸기가 블록당 26시행이라 20에서 늘렸다)
TEST_MODE_MAX_ITEMS_PER_BLOCK = 60

# 분량 가산(선호 선택) 기능은 만들되 프로토타입에서는 기록만 한다.
PREFERENCE_ADJUSTS_VOLUME = False

# planner (D8)
DAILY_ACTIVITY_COUNT = 3
CYCLE_DAYS = 7
RANK_RATIOS = [4, 4, 3, 2]  # [가정] 5개 활동용 4:4:3:2:2에서 마지막 2를 뺀 자체 설계
SPARE_SHARE = 2  # [가정]
PERSONALIZATION_ENABLED = False
EVEN_RATIO = 3  # [가정] 첫 주기 균등 배분 비율(3:3:3:3 + 여유분 2)
RANK_CHANGE_THRESHOLD = 3.0  # [가정] 개인화 순위 변경 문턱(점수 차)

# 상담가 화면
SMALL_N_NOTICE_THRESHOLD = 10  # 이 값 미만의 trial이면 "문항 수가 적어 참고용" 안내

# 상담가 화면 경고 임계값 [가정]
RECALL_AUTO_CUT_WARN_RATIO = 0.5  # 10초 자동 제출 비율이 이 값 이상이면 경고
RECALL_TIMEOUT_WARN_RATIO = 0.5  # 키 입력 없는 timeout 비율이 이 값 이상이면 경고

# 지시키 누르기 상담가 경고 임계값 [가정]
CHEONGGI_LOW_RESPONSE_WARN_RATIO = 0.5  # 응답률이 이 값 미만이면 경고
CHEONGGI_EARLY_RESPONSE_RATIO = 0.5  # 음성 종료 전 입력 비율이 이 값 이상이면 요약 문구
CHEONGGI_KEY_NOISE_WARN_RATIO = 0.5  # 시작 전 입력/그 외 키/자동 반복이 있는 trial 비율이 이 값 이상이면 경고

# allocation_score
CHEONGGI_ALIGNMENT_FAILURE_NULL_THRESHOLD = 0.3  # 정렬 실패율이 이 값을 넘으면 allocation_score = null

# voice_response
VOICE_DUPLICATE_INPUT_MS = 1.0  # 같은 발화에서 같은 키가 이 시간(ms) 이내에 두 번 기록되면 입력 중복 기록으로 본다
VOICE_MISS_WARN_RATIO = 0.5  # 전환 사건 중 무반응(Miss) 비율이 이 값 이상이면 경고

# 활동 stop() 완료 대기(초)
STOP_WAIT_SECONDS = 3

# ---------------------------------------------------------------- 음성(TTS): 모든 음성 설정은 이 한 곳에서 바꾼다
# 시스템 음성(활동 안내문, 블록 보상, 활동 종료 안내, 그 밖의 시스템 안내)은 TTS_VOICES["system"]이다.
# 활동 자극 음성은 활동별 키로 따로 둔다: 받아 말하기 문장(dictation_sentence), 기억하고 답변하기 지문·질문(recall_story).
# 지시키 누르기 wav와 목소리 반응하기 화자(VOICE_POOL)는 미리 만든 자극이라 여기서 바꾸지 않는다.
# 지시키 누르기 예제 지시 음성도 기존 문항과 같은 InJoon 음성을 사용한다.
TTS_VOICES = {
    "system": "ko-KR-SunHiNeural",
    "cheonggi_example": "ko-KR-InJoonNeural",
    "dictation_sentence": "ko-KR-InJoonNeural",
    "recall_story": "ko-KR-InJoonNeural",
}
TTS_RATE = "+0%"
# Edge TTS가 실패했을 때 쓰는 오프라인 대체 음성(Windows SAPI). 이름에 이 문자열이 들어간 음성을 고른다.
TTS_FALLBACK = {"enabled": True, "voice_name_contains": "Korean", "rate": 170}

# ---------------------------------------------------------------- 활동 흐름
# 하루 흐름의 활동 순서는 planner가 고른 활동을 무작위로 섞어 정한다(전날 마지막 활동이 첫 활동이 되지 않게 한다).
# 시작 화면의 예상 시간 = 블록 수 x 블록당 예상 시간(EST_*)을 분으로 올림해서 보여 준다.
BLOCK_REWARD_MESSAGES = (
    "{M}번째 블록을 마쳤습니다. 수고하셨어요. 다음 블록으로 넘어가겠습니다.",
    "{M}번째 블록 완료! 잘하고 있어요. 다음 블록으로 가볼게요.",
    "좋아요, {M}번째 블록을 끝냈어요. 이어서 다음 블록을 시작할게요.",
    "{M}번째 블록까지 마쳤어요. 정말 잘하셨어요. 다음 블록으로 넘어갈게요.",
    "수고하셨습니다. {M}번째 블록이 끝났어요. 다음 블록도 힘내봐요.",
)
SONG_CUE_TEXT = "제시어는 {word}입니다."  # 노래 속 단어 찾기: 곡이 시작되기 전(안내문 음성 뒤)에 시스템 음성으로 읽는다. {word} = 음원 팩의 목표 단어
ACTIVITY_END_MESSAGE = "{A} 활동을 마쳤습니다. 수고하셨습니다."
INPUT_DOT_MS = 200  # 키·버튼 입력이 들어갔음을 보여 주는 회색 동그라미 표시 시간

# ---------------------------------------------------------------- 글씨 크기
# 모든 화면의 글자 크기는 역할별로 여기 한 곳에서만 정한다(단위: px). 같은 역할은 모든 화면에서 같은 크기다.
# 실제 크기 = UI_FONT 값 x UI_FONT_SCALE(전체 배율, 반올림). 코드에는 역할 이름(ui/typography.py)만 쓴다.
UI_FONT_SCALE = 1.0
# 윈도우 화면 배율(예: 150%, 200%)을 앱에 반영한다. 꺼져 있으면 글씨·창이 배율만큼 작게 보인다. 켜면 모든 크기(px)가 배율만큼 커진다
# (200% 화면이면 정확히 2배). 배율이 100%인 화면에서는 아무것도 달라지지 않는다. 반드시 QApplication을 만들기 전에 적용된다(ui/typography.enable_high_dpi).
HIGH_DPI_SCALING = True
# 화면별 크기 비율: 그 화면의 글씨·아이콘·버튼·카드·여백·간격을 모두 같은 비율로 줄이거나 늘린다(ui/screen_scale.py). 목록에 없는 화면은 1.0(그대로).
# 화면 이름: login(로그인), today_plan(오늘의 활동·선호 선택), activity_start(활동 시작), block_end(블록 종료)
SCREEN_SCALE = {
    "login": 0.5,
    "today_plan": 0.5,
    "activity_start": 0.5,
    "block_end": 0.5,
    "counselor": 0.5,        # 상담가 모드 전체(ID 목록, 세션 기록, 활동별 결과, 추이 그래프, 테스트·시연 기록 탭): 창째로 같은 비율(ui/scaled_window.py)
}
SPEAKER_ICON_SCALE = 2.0  # 스피커 모양 아이콘(제시문 재생 표시)의 크기 배율. 다른 아이콘은 그대로
UI_FONT = {
    "key_card": 37,      # 목소리 반응하기 F/J 키 카드(다른 글씨와 따로: 크기를 키우지 않음)
    "big_number": 56,    # 큰 숫자: 블록 종료 "M / N"
    "activity_name": 58,  # 활동 이름: 활동 시작 화면의 활동명
    "title": 36,         # 화면 제목: 로그인, 오늘의 활동, 안내문 제목, 오늘의 활동 평가, 홈, 내 기록, 결과 확인 대기, 테스트 설정, 노래 보고 질문
    "heading": 32,       # 소제목·질문: 참여도 평가 제목, 결과 요약, 노래 진행 제목, 상담가 섹션 제목
    "input": 36,         # 입력칸 글자: 기억하고 답변하기 답 입력
    "body": 24,          # 일반 본문: 안내 질문, 블록 종료 문구, 홈 본문, 결과 점수, 입력칸·체크박스 등 일반 위젯
    "instruction": 21,   # 안내문/지시문(활동 시작 때 글자로 보여 주는 안내 문장)
    "button": 24,        # 모든 버튼(둥근 주요 버튼 + 입력/설정 화면의 일반 버튼)
    "detail": 18,        # 보조 본문: 표·목록(상담가 포함), 칩, 결과 상세 줄
    "caption": 17,       # 보조 문구(캡션): 개요 줄, 오류·경고, 링크, 로고
    "small": 15,         # 아주 작은 글자: 얼굴 이름, 요일, 힌트, 표시 칩
}

# ---------------------------------------------------------------- 상담가 추이 그래프
# 가로축 세션 이름: "date-order" = 10/29-1(그날의 세션 순서), "date" = 10/29. 하루 한 세션으로 운영하면 "date"로 바꾼다(core/scoring/trend.py).
GRAPH_SESSION_LABEL = "date-order"
# 추이 그래프 안쪽(축 이름, 눈금, 범례, 말풍선, 안내 글씨)의 글씨 배율. 상담가 모드를 SCREEN_SCALE["counselor"]로 줄였을 때 그래프 글씨만 따로 키운다.
TREND_GRAPH_FONT_SCALE = 2.0

# ---------------------------------------------------------------- 지시키 누르기 예제 문제
# 활동 안내문이 끝난 뒤, 본 문제 시작 전에 예제 1개를 먼저 보여 주고 정답 화면으로 규칙을 익히게 한다. 모드별로 켜고 끈다:
# "daily" = 일반 모드, "test" = 테스트 모드(0000), "demo" = 시연 모드(0001). 예제는 점수·블록 수·요소 점수·추이에 넣지 않고 기록에 "예제" 표시만 남긴다.
CHEONGGI_EXAMPLE = {"demo": True, "test": False, "daily": False}
CHEONGGI_EXAMPLE_DSL = "F2,~J1,J1"  # 세모를 2번 누르고, 네모를 누르지 말고, 네모를 1번 눌러 -> 세모 세모 Space (빈칸) Space 네모 Enter (내부 표기 F=세모=패드 5, J=네모=패드 2)

# ---------------------------------------------------------------- 테스트 모드
# 로그인 화면의 "테스트 모드" 버튼을 누르면 이 비밀번호를 묻는다. 코드를 고치지 않고 이 값만 바꾸면 된다.
TEST_MODE_PASSWORD = "0000"
# 시연 모드. 로그인 화면의 같은 비밀번호 칸에 이 값을 넣으면 들어가고(ui/daily_flow/screen_login.py), 시연 전용 문제 세트를 쓰며, 기록은 core/integration/demo_mode.py의 위치·표시를 쓴다.
DEMO_MODE_PASSWORD = "0001"

# ---- [가정] 값 모음: 파일럿에서 실측/확정하면 위 상수만 바꾼다 ----
MESSAGES_ARE_ASSUMED = True
ASSUMED_VALUES = (
    "EST_ITEM_SECONDS", "EST_BLOCK_SECONDS_OVERRIDE", "DAILY_BLOCK_WEIGHT_TOTAL", "RANK_RATIOS", "SPARE_SHARE", "EVEN_RATIO", "RANK_CHANGE_THRESHOLD",
    "SMALL_N_NOTICE_THRESHOLD", "RECALL_AUTO_CUT_WARN_RATIO", "RECALL_TIMEOUT_WARN_RATIO", "CHEONGGI_LOW_RESPONSE_WARN_RATIO", "CHEONGGI_KEY_NOISE_WARN_RATIO", "CHEONGGI_EARLY_RESPONSE_RATIO", "CHEONGGI_ALIGNMENT_FAILURE_NULL_THRESHOLD", "VOICE_DUPLICATE_INPUT_MS", "VOICE_MISS_WARN_RATIO", "STOP_WAIT_SECONDS", "MESSAGES_ARE_ASSUMED",
)
