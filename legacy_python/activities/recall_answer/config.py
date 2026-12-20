from pathlib import Path

from core.data_root import DATA_ROOT as _DATA_ROOT

# 블록 수와 블록당 문제 수는 core/integration/config.py ACTIVITY_VOLUME["recall_answer"]가 정한다(단독 실행 기본값만 여기).
# 이 활동에서 문제 1개 = 지문 1개 + 질문 2개(QUESTIONS_PER_BLOCK).
BLOCKS_PER_SESSION = 2
STORIES_PER_BLOCK = 1
QUESTIONS_PER_BLOCK = 2  # 지문 1개당 질문 수(문제은행 구조에 고정)
ANSWER_WINDOW_S = 10
AUTO_CUT = True
LATE_WINDOW_ENABLED = False
SHOW_PLAYBAR = True
GAP_STORY_TO_QUESTION_MS = 1000

CORRECT_SCORE = 1.0
PARTIAL_SCORE = 0.5
ERROR_SCORE = 0.0
SCORING_VERSION = "rc-0.1"

SPELLING_SIMILAR_MAX_DIST = 2
SPELLING_SIMILAR_MAX_RATIO = 0.34
INPUT_ERROR_MAX_DIST = 1

CONTAINS_MATCH_ENABLED = True
CONTAINS_MATCH_MIN_LEN = 2
CONTAINS_MATCH_FLAG = "contains_accepted"

DONT_KNOW_ANSWERS = frozenset(
    {
        "모름",
        "모르겠어요",
        "모르겠습니다",
        "기억안나요",
        "기억이안나요",
        "기억나지않아요",
        "생각안나요",
        "잘모르겠어요",
    }
)

REPO_ROOT = Path(__file__).resolve().parents[2]
# [v2] 지문 은행 선택: "v1"(지금 쓰는 문제은행) 또는 "content_v2"(content/recall_answer_v2/passages.json, 사용자 검토 뒤에 바꾼다)
BANK_SOURCE = "v1"
CONTENT_V2_BANK_PATH = REPO_ROOT / "content" / "recall_answer_v2" / "passages.json"
QUESTION_BANK_PATH = REPO_ROOT / "data" / "recall_answer" / "question_bank.json"
QUESTION_BANK_DIR = REPO_ROOT / "data" / "recall_answer" / "question_bank.d"  # 여기에 같은 형식의 *.json을 넣으면 자동으로 합쳐진다
AUDIO_DIR = REPO_ROOT / "data" / "recall_answer" / "audio"
AUDIO_EXTENSION = ".mp3"
STORY_START_SIGNAL_HZ = 880
QUESTION_START_SIGNAL_HZ = 1320
CONTENT_START_SIGNAL_DURATION_MS = 160
SESSIONS_DIR = _DATA_ROOT / "recall_answer" / "sessions"  # 기록 위치(AUDHAT_DATA_DIR을 따른다)

def config_snapshot_id() -> str:
    """Deterministic id of the scoring/timing configuration (same config -> same id)."""
    import hashlib
    import json

    snapshot = {
        name: sorted(value) if isinstance(value, frozenset) else value
        for name, value in sorted(globals().items())
        if name.isupper() and isinstance(value, (bool, int, float, str, frozenset))
        and name not in {"REPO_ROOT"}
    }
    payload = json.dumps(snapshot, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]
