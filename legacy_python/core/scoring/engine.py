"""채점 설정과 점수 계산 접근점.

채점 규칙(오류 분류 방식, 오류 유형, 가중치)은 `docs/audhat_scoring/`의 파일이 단일 출처다. 이 모듈은 그 파일을 읽기만 한다:
- config: `audhat_config.yaml` (환경변수 AUDHAT_SCORING_CONFIG로 다른 경로를 지정할 수 있다)
- 점수 계산·검증: `audhat_score.py`를 경로로 불러와 그대로 쓴다(복사하지 않는다)
- JS 엔진: `audhat_engine.js`는 테스트에서 파이썬 결과와 비교할 때만 쓴다
"""
from __future__ import annotations

import hashlib
import importlib.util
import os
from functools import lru_cache
from pathlib import Path
from types import ModuleType

from core.constructs import elements as construct_elements
from core.constructs import matrix as construct_matrix
from core.scoring import yaml_compat

REPO_ROOT = Path(__file__).resolve().parents[2]
SCORING_DIR = REPO_ROOT / "docs" / "audhat_scoring"
CONFIG_ENV = "AUDHAT_SCORING_CONFIG"

# 앱의 활동 id -> config의 활동 id
APP_TO_CONFIG = {
    "voice_response": "voice_react",
    "cheonggi_baekgi": "flag_game",
    "dictation": "repeat_say",
    "recall_answer": "memory_answer",
    "song_word": "song_word",
}
CONFIG_TO_APP = {v: k for k, v in APP_TO_CONFIG.items()}
ELEMENT_KEYS = tuple(construct_elements.element_ids())  # v2 요소 6개(MAIN 5 + 보조 구인 1). 정의: config/constructs.json. 반응시간(RT)은 요소가 아니라 원자료 지표
DRAFT_LABEL = "참고용 초안"


def config_path() -> Path:
    return Path(os.environ.get(CONFIG_ENV) or SCORING_DIR / "audhat_config.yaml")


def load_config(path: str | Path | None = None) -> dict:
    """채점 config. v2: yaml에는 요소·오류 가중치 행이 없고, config/constructs.json과 config/construct_weights.json에서 채운다(전부 0)."""
    return construct_matrix.inject(yaml_compat.load_file(path or config_path()))


@lru_cache(maxsize=1)
def score_module() -> ModuleType:
    """audhat_score.py를 그대로 불러온다(PyYAML이 없으면 yaml_compat이 같은 이름의 대체 모듈을 등록한다)."""
    yaml_compat.ensure_yaml_module()
    spec = importlib.util.spec_from_file_location("audhat_score_reference", SCORING_DIR / "audhat_score.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def validate(cfg: dict) -> tuple[list[str], list[str]]:
    return score_module().validate(cfg)


def config_info(cfg: dict | None = None, path: str | Path | None = None) -> dict:
    """결과와 함께 저장하는 config 식별자: 버전, 상태, 파일 해시."""
    cfg = cfg if cfg is not None else load_config(path)
    file = Path(path) if path else config_path()
    digest = hashlib.sha256(file.read_bytes()).hexdigest()[:16] if file.exists() else None
    return {"version": cfg.get("version"), "status": cfg.get("status"), "sha256_16": digest}


def activity_cfg(cfg: dict, app_activity_id: str) -> dict | None:
    return cfg["activities"].get(APP_TO_CONFIG.get(app_activity_id, app_activity_id))


def song_word_params(cfg: dict) -> dict:
    """노래 속 단어 찾기의 반응 창·늦은 구간 폭·마지막 기회 뒤 대기(graceMs = 둘의 합)를 config에서 읽는다. 값은 여기서 만들지 않는다.
    둘 중 하나라도 null이면 graceMs도 None이며, 점수는 계산하지 않고 "자료 부족"이 된다."""
    act = cfg["activities"]["song_word"]
    window, tolerance = act.get("response_window_ms"), (act.get("late_hit") or {}).get("tolerance_ms")
    return {"windowMs": window, "lateTolMs": tolerance, "marginMs": (act.get("late_hit") or {}).get("next_target_margin_ms"),
            "graceMs": None if window is None or tolerance is None else window + tolerance,
            "response_window_temporary": bool(act.get("response_window_temporary")),
            "late_tolerance_temporary": bool((act.get("late_hit") or {}).get("temporary"))}


def window_params(cfg: dict, config_activity_id: str = "voice_react") -> dict:
    """엔진이 화면 입력값으로 받던 반응 창 길이를 config에서 읽는다(voice_react: late_hit_start_ms, response_window_ms)."""
    act = cfg["activities"][config_activity_id]
    return {"windowMs": act.get("late_hit_start_ms"), "lateEndMs": act.get("response_window_ms"), "marginMs": act.get("next_target_margin_ms")}
