"""legacy_python의 채점 설정을 웹 앱용 JSON으로 옮긴다 (src/config/).

- audhat_config.yaml -> scoring.json (YAML을 JSON으로 변환)
- constructs / activity_indicators / normalization / construct_weights는 JSON 그대로 복사
- 실제 가중치(construct_weights.json)는 전부 0이어야 한다. 0이 아닌 값이 있으면 멈춘다.

실행: .venv-v2\\Scripts\\python.exe tools\\py\\export_config.py   (읽기 전용: legacy_python은 수정하지 않는다)
"""
import json
import shutil
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
LEGACY = ROOT / "legacy_python"
sys.path.insert(0, str(LEGACY))

from core.scoring import yaml_compat  # noqa: E402
from core.scoring.engine import config_path  # noqa: E402

OUT = ROOT / "src" / "config"
OUT.mkdir(parents=True, exist_ok=True)

raw = yaml_compat.load_file(config_path())
(OUT / "scoring.json").write_text(json.dumps(raw, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

for name in ("constructs.json", "activity_indicators.json", "normalization.json", "construct_weights.json"):
    shutil.copyfile(LEGACY / "config" / name, OUT / name)


# 새 활동 3개와 기억하고 답변하기 채점이 쓰는 상수(파이썬 config에서 그대로 읽는다)
from activities.cheongbaek_flags import config as _cb, items as _cb_items  # noqa: E402
from activities.listening_in_noise import config as _lin  # noqa: E402
from activities.recall_answer import config as _ra  # noqa: E402
from activities.shape_direction_switch import config as _sds  # noqa: E402

activity_scoring = {
    "_comment": "활동별 채점 상수. tools/py/export_config.py가 파이썬 config에서 옮긴 값이다(직접 고치지 않는다). 값의 원래 위치는 각 키의 source.",
    "cheongbaek_flags": {"source": "activities/cheongbaek_flags/config.py, items.py", "scoring_version": _cb.SCORING_VERSION, "kinds": list(_cb.KINDS),
                         "chatter_ms": _cb.CHATTER_MS, "action_parts": {k: list(v) for k, v in _cb_items._PARTS.items()}},
    "shape_direction_switch": {"source": "activities/shape_direction_switch/config.py", "scoring_version": _sds.SCORING_VERSION, "rules": list(_sds.RULES),
                               "response_window_ms": list(_sds.RESPONSE_WINDOW_MS), "rule_of_key": _sds.RULE_OF_KEY, "key_of_shape": _sds.KEY_OF_SHAPE,
                               "key_of_direction": _sds.KEY_OF_DIRECTION, "shape_word": _sds.SHAPE_WORD, "direction_word": _sds.DIRECTION_WORD},
    "recall_answer": {"source": "activities/recall_answer/config.py", "scoring_version": _ra.SCORING_VERSION, "correct_score": _ra.CORRECT_SCORE,
                      "partial_score": _ra.PARTIAL_SCORE, "error_score": _ra.ERROR_SCORE, "contains_match_enabled": _ra.CONTAINS_MATCH_ENABLED,
                      "contains_match_flag": _ra.CONTAINS_MATCH_FLAG, "contains_match_min_len": _ra.CONTAINS_MATCH_MIN_LEN,
                      "dont_know_answers": sorted(_ra.DONT_KNOW_ANSWERS), "input_error_max_dist": _ra.INPUT_ERROR_MAX_DIST,
                      "spelling_similar_max_dist": _ra.SPELLING_SIMILAR_MAX_DIST, "spelling_similar_max_ratio": _ra.SPELLING_SIMILAR_MAX_RATIO},
    "listening_in_noise": {"source": "activities/listening_in_noise/config.py", "scoring_version": _lin.SCORING_VERSION},
}
(OUT / "activity_scoring.json").write_text(json.dumps(activity_scoring, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

weights = json.loads((OUT / "construct_weights.json").read_text(encoding="utf-8"))["weights"]
nonzero = [(a, k, e, v) for a, cells in weights.items() for k, row in cells.items() for e, v in row.items() if v]
if nonzero:
    sys.exit(f"실제 가중치에 0이 아닌 값이 {len(nonzero)}개 있다. 확정 전에는 전부 0이어야 한다: {nonzero[:3]}")
print("옮김:", sorted(p.name for p in OUT.iterdir()), "| 실제 가중치 값 모두 0 확인")
