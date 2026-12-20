"""모양 방향 바꾸기(전환 주의력) 설정. 값이 [TBD]/[가정]이면 확정 전이다. 숫자는 여기(또는 config/difficulty.json)에만 둔다."""
from core import keypad

ACTIVITY_ID = "shape_direction_switch"
DISPLAY_NAME = "모양 방향 바꾸기"  # [TBD] 이름 미정, 기본값
RECORD_TYPE = "shape_direction_switch_trial"
AUDIO_DIR_NAME = "shape_direction_switch"
SCORING_VERSION = "sds-0.1"

RULES = ("shape", "direction")
RULE_LABEL = {"shape": "모양", "direction": "방향"}  # 단서 음성이 직접 말하는 낱말
SHAPES = ("triangle", "square")
SHAPE_WORD = {"square": "네모", "triangle": "세모"}
DIRECTIONS = ("up", "down")
DIRECTION_WORD = {"up": "위", "down": "아래"}

# 4개 키(논리 키). 모양 규칙: 세모 → t(5), 네모 → s(2). 방향 규칙: 위 → wu(6), 아래 → wd(3). 두 규칙의 응답 집합은 겹치지 않는다. 기록에는 논리 키를 저장한다.
SHAPE_DIRECTION_KEYS = {  # 논리 키 -> 패드 숫자
    "t": keypad.DIGIT_OF_LOGICAL["t"],
    "s": keypad.DIGIT_OF_LOGICAL["s"],
    "wu": keypad.DIGIT_OF_LOGICAL["wu"],
    "wd": keypad.DIGIT_OF_LOGICAL["wd"],
}
RULE_OF_KEY = {"t": "shape", "s": "shape", "wu": "direction", "wd": "direction"}
KEY_OF_SHAPE = {"triangle": "t", "square": "s"}
KEY_OF_DIRECTION = {"up": "wu", "down": "wd"}

# 반응 창: 자극 시작 후 이 구간의 첫 입력을 채점한다. 그보다 이르면 이른 반응, 늦으면 늦은 반응.
RESPONSE_WINDOW_MS = (150, 2000)

# 단서
CUE_VOICE_DIFFERS_FROM_STIMULUS_VOICE = True  # 단서 음성과 자극 음성은 서로 다른 목소리
NO_BEEP = True  # 신호음 없음. 단서 음성이 "모양"/"방향"을 직접 말한다
REPEAT_CUE_RATIO = 0.3  # [가정] 규칙이 그대로여도 단서를 다시 주는 비율(모양 → 모양)
MIN_SWITCHES = 2  # 세션당 규칙이 실제로 바뀌는 횟수 최소
BETWEEN_CUES_RANGE = (2, 5)  # 단서와 단서 사이 문항 수(예측 불가 조건)
BETWEEN_CUES_FIXED = 4  # 예측 가능 조건
TARGET_SESSION_MINUTES = 5  # 한 세션의 목표 길이(L1 시간표 기준)
CUE_DURATION_MS = 800  # [가정] 단서 음성("모양"/"방향") 길이
STIMULUS_DURATION_MS = 800  # [가정] 자극 음성("네모 위" 등) 길이. 반응 창(150~2000ms)은 자극 시작부터 재므로 이 길이를 따로 더하지 않는다
TRIALS_PER_SESSION = 52  # L1 시간표로 약 5분: trials.estimate_session_seconds(52, 'fixed4', 1.5, 3.0) = 291.8초. 바꾸면 tests가 5분 안팎인지 확인한다
PRACTICE_ENABLED = True
PRACTICE_PHASE_TRIALS = {"shape_only": 4, "direction_only": 4, "mixed": 4}
PRACTICE_SHOW_CORRECT_ANSWER = True
GENERATION_MAX_ATTEMPTS = 500

# 목소리: 단서 음성은 자극 음성과 달라야 한다. 조건은 아래 테스트가 지킨다.
STIMULUS_VOICE = "ko-KR-InJoonNeural"
CUE_VOICE = "ko-KR-SunHiNeural"
