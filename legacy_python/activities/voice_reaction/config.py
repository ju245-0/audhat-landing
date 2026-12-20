from core.data_root import DATA_ROOT as _DATA_ROOT

from core.scoring.engine import load_config as _load_scoring_config
from core.scoring.engine import window_params as _window_params

# 반응 창의 단일 출처는 docs/audhat_scoring/audhat_config.yaml(voice_react)이다. 여기서는 읽기만 한다:
#   NORMAL_MS = late_hit_start_ms(정반응 끝), WINDOW_MS = response_window_ms(늦은 구간 끝), NEXT_TARGET_MARGIN_MS = next_target_margin_ms.
_WINDOW = _window_params(_load_scoring_config(), "voice_react")

GAP_MS = 500
NORMAL_MS = _WINDOW["windowMs"]
WINDOW_MS = _WINDOW["lateEndMs"]
NEXT_TARGET_MARGIN_MS = _WINDOW["marginMs"]
MIN_UTT_MS = 1000
BETWEEN_PROBLEMS_S = 5
PROBLEMS_PER_BLOCK = 2
BLOCKS_PER_SESSION = 1
IMPLAUSIBLE_MS = 150
CONFIRM_RAMP_UP_MS = 100
CONFIRM_HOLD_MS = 100
CONFIRM_FADE_MS = 200

MODE = "3p"
VOICE_POOL = ["ko-KR-SunHiNeural", "ko-KR-InJoonNeural", "ko-KR-HyunsuMultilingualNeural"]
SCRIPT_IDS = ["proto_001", "proto_002"]

# 활동 안내문(화면 글자 + 시스템 음성). 이 문장 하나만 고치면 된다.
GUIDE_TEXT = ("먼저 목표 목소리를 들려드려요. 대화를 듣다가 목소리가 바뀔 때, 목표 목소리로 바뀌면 O, 다른 목소리로 바뀌면 X를 누르세요. "
              "목소리가 바뀌지 않으면 아무것도 누르지 마세요.")
CUE_TEXT = "이번엔 내 목소리를 맞추면 돼"

SCRIPTS_PATH = "data/voice_scripts.json"
AUDIO_DIR = "data/voice_reaction/audio"
MANIFEST_PATH = "data/voice_reaction/manifest.json"
SESSIONS_DIR = str(_DATA_ROOT / "voice_reaction" / "sessions")  # 기록 위치(AUDHAT_DATA_DIR을 따른다). 절대 경로라 저장소 루트 기준 결합에서도 그대로 쓰인다
