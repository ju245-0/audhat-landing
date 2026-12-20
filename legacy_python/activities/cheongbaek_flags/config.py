"""청기백기(새 활동) 설정. 지시키 누르기(기존 활동)와 식별자·파일·기록 유형·음원 폴더를 공유하지 않는다.

값이 [TBD]/[가정]이면 확정 전이다. 모든 숫자는 여기(또는 config/difficulty.json)에만 둔다.
"""
from core import keypad

ACTIVITY_ID = "cheongbaek_flags"
DISPLAY_NAME = "청기백기"
RECORD_TYPE = "cheongbaek_flags_trial"
AUDIO_DIR_NAME = "cheongbaek_flags"  # data/<이 이름>/audio (지시키 누르기의 음원 폴더와 다르다)
SCORING_VERSION = "cbf-0.1"

# 4개 키(논리 키 -> 패드 숫자). 기록에는 논리 키(bu, bd, wu, wd)를 저장한다. 패드: 4 청기 올려 / 1 청기 내려 / 6 백기 올려 / 3 백기 내려
CHEONGBAEK_KEYS = {
    "bu": keypad.DIGIT_OF_LOGICAL["bu"],
    "bd": keypad.DIGIT_OF_LOGICAL["bd"],
    "wu": keypad.DIGIT_OF_LOGICAL["wu"],
    "wd": keypad.DIGIT_OF_LOGICAL["wd"],
}

# 지시 종류
KINDS = ("single", "compound", "neg_action", "pure_neg")

# 연습(본 활동 전). 정답을 보여 주고, 연습 표시를 달아 기록하며, 모든 점수에서 제외한다.
PRACTICE_ENABLED = True
PRACTICE_TRIALS = 4  # [가정]
PRACTICE_SHOW_CORRECT_ANSWER = True

TRIALS_PER_BLOCK = 20  # [가정] 한 블록의 지시 수
# 자극 간격·부정/복합 비율의 기본값은 config/difficulty.json(활동 cheongbaek_flags)의 레벨표가 정한다.
DEFAULT_LEVEL = 1
LEAD_IN_MS = 1500  # [가정] 첫 지시 전 대기

# 채터링: 같은 키가 이 시간(ms) 안에 다시 들어오면 버튼 신호 문제로 보고 판정 전에 뺀다. 0이면 끈다.
CHATTER_MS = 30  # [가정] 실제 패드로 측정해야 한다

# 결정점(동사 어미가 갈리는 지점) 파일. 사용자의 단어 시작 시각 도구 결과를 그대로 받는다. docs/v2_phase2_cheongbaek_decision_point.md
DECISION_POINTS_FILE = "decision_points.json"
# 결정점 파일에 없는 지시는 음절 비례로 추정한다(추정값은 기록에 source="estimate"로 남는다).
ESTIMATE_WHEN_MISSING = True

# 한국어 표기
FLAG_WORD = {"blue": "청기", "white": "백기"}
VERB_STEM = {"up": "올리", "down": "내리"}  # 올리-/내리-
FINAL_GO = {"up": "올려", "down": "내려"}

# 지시 음성(미리 만든 클립). 같은 지시는 같은 클립을 쓴다. 클립은 data/<AUDIO_DIR_NAME>/audio 에 처음 돌릴 때 만들어진다.
INSTRUCTION_VOICE = "ko-KR-InJoonNeural"
