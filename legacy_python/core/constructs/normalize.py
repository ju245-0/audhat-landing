"""지표 정규화: 서로 다른 단위(%, ms, 횟수)의 지표를 활동 안에서 0~100으로 바꾸고 '높을수록 좋게' 방향을 맞춘다. 설정은 config/normalization.json."""
from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

from core.constructs import elements as _elements

NORMALIZATION_ENV = "AUDHAT_NORMALIZATION"


def normalization_path() -> Path:
    return Path(os.environ.get(NORMALIZATION_ENV) or _elements.CONFIG_DIR / "normalization.json")


@lru_cache(maxsize=8)
def _load(path: str, mtime: float) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_normalization(path: str | Path | None = None) -> dict:
    p = Path(path) if path else normalization_path()
    return _load(str(p), p.stat().st_mtime)


def rule_for(activity_id: str, indicator_id: str, unit: str, cfg: dict | None = None) -> dict | None:
    cfg = cfg or load_normalization()
    return (cfg.get("by_activity_indicator", {}).get(f"{activity_id}/{indicator_id}") or cfg.get("by_indicator", {}).get(indicator_id)
            or cfg.get("by_unit", {}).get(unit))


def normalize(activity_id: str, indicator: dict, value, cfg: dict | None = None) -> float | None:
    """한 지표값을 0~100으로(높을수록 좋음). 값이 없거나 방향이 neutral이거나 규칙이 없으면 None(요소 점수에 넣지 않는다)."""
    if value is None or isinstance(value, bool):
        return None
    direction = indicator.get("direction")
    if direction not in ("higher_better", "lower_better"):
        return None
    rule = rule_for(activity_id, indicator["id"], indicator.get("unit", ""), cfg)
    if not rule or rule.get("method") != "linear":
        return None
    lo, hi = float(rule["min"]), float(rule["max"])
    if hi <= lo:
        return None
    scaled = 100.0 * (float(value) - lo) / (hi - lo)
    scaled = max(0.0, min(100.0, scaled))
    return scaled if direction == "higher_better" else 100.0 - scaled
