"""v2 난이도 시스템(config/difficulty.json이 단일 출처).

- 모든 활동은 레벨 1~5와 `v1_default` 프리셋을 가진다. 한 단계 오르면 정확히 한 축만 바뀐다(steps).
- 활동 도중에는 난이도가 바뀌지 않는다. 레벨은 개인화 시점에만 바뀐다. 개인화는 보류라 next_level()은 만들어 두기만 하고 아무 데서도 부르지 않는다.
- 기본값은 v1 동작을 그대로 재현하는 `v1_default` 프리셋이다. 기록(settings_snapshot, scoring 기록)에는 snapshot()이 만든 dict를 넣는다.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from core.constructs.elements import CONFIG_DIR

DIFFICULTY_ENV = "AUDHAT_DIFFICULTY"


def difficulty_path() -> Path:
    return Path(os.environ.get(DIFFICULTY_ENV) or CONFIG_DIR / "difficulty.json")


def load(path: str | Path | None = None) -> dict:
    return json.loads(Path(path or difficulty_path()).read_text(encoding="utf-8"))


def activity_ids(cfg: dict | None = None) -> list[str]:
    return list((cfg or load())["activities"])


def level_params(activity_id: str, level: int, cfg: dict | None = None) -> dict[str, Any]:
    """레벨 level(1~5)의 전체 매개변수: base에 2..level 단계의 변경을 차례로 적용한 값."""
    cfg = cfg or load()
    act = cfg["activities"][activity_id]
    if level not in cfg["levels"]:
        raise ValueError(f"unknown level: {level}")
    params = dict(act["base"])
    for step in range(2, level + 1):
        params.update(act["steps"][str(step)])
    return params


def changed_axes(activity_id: str, level: int, cfg: dict | None = None) -> list[str]:
    """level-1 -> level 에서 실제로 값이 바뀐 축. 정확히 1개여야 한다(validate가 검사)."""
    if level <= 1:
        return []
    before, after = level_params(activity_id, level - 1, cfg), level_params(activity_id, level, cfg)
    return [axis for axis in after if after[axis] != before.get(axis)]


def validate(cfg: dict | None = None) -> list[str]:
    """레벨표 검사: 모든 레벨 존재, 한 단계에 정확히 한 축만 변경, 축마다 요소 연결, v1_default 프리셋 존재."""
    cfg = cfg or load()
    from core.constructs.elements import element_ids

    errors: list[str] = []
    for aid, act in cfg["activities"].items():
        axes = {a["id"] for a in act["axes"]}
        for a in act["axes"]:
            if a.get("element") not in element_ids():
                errors.append(f"{aid}.{a['id']}: 요소 연결이 없거나 알 수 없음")
        if not act.get("new_activity") and "v1_default" not in act["presets"]:  # v2 새 활동은 v1이 없으므로 레벨표만 둔다
            errors.append(f"{aid}: v1_default 프리셋 없음")
        if set(act["base"]) != axes:
            errors.append(f"{aid}: base의 축이 axes와 다름")
        for level in cfg["levels"][1:]:
            if str(level) not in act["steps"]:
                errors.append(f"{aid}: 레벨 {level} 단계 없음")
                continue
            if not set(act["steps"][str(level)]) <= axes:
                errors.append(f"{aid}: 레벨 {level}이 알 수 없는 축을 바꿈")
            if len(changed_axes(aid, level, cfg)) != 1:
                errors.append(f"{aid}: 레벨 {level - 1}->{level}에서 바뀐 축이 {changed_axes(aid, level, cfg)} (정확히 1개여야 함)")
    return errors


def active_selection(activity_id: str, cfg: dict | None = None) -> dict:
    """지금 쓰는 설정: {"preset": "v1_default"} 또는 {"level": 3}. 설정이 없으면 default_preset."""
    cfg = cfg or load()
    return dict(cfg.get("active", {}).get(activity_id) or {"preset": cfg["default_preset"]})


def snapshot(activity_id: str, cfg: dict | None = None) -> dict:
    """기록에 남길 난이도: 플레이한 프리셋/레벨과 매개변수. 모든 활동의 settings_snapshot, scoring 기록에 들어간다."""
    cfg = cfg or load()
    if activity_id not in cfg["activities"]:
        return {"preset": None, "level": None, "params": None}
    sel = active_selection(activity_id, cfg)
    if "level" in sel:
        level = int(sel["level"])
        return {"preset": None, "level": level, "params": level_params(activity_id, level, cfg)}
    preset = cfg["activities"][activity_id]["presets"][sel["preset"]]
    return {"preset": sel["preset"], "level": None, "params": dict(preset["params"])}


def next_level(level: int, median_accuracy: float | None, cfg: dict | None = None) -> int:
    """레벨 변경 규칙[TBD]: 직전 기간 활동 정확도 중앙값 >= up -> +1, <= down -> -1, 그 외 유지. 정확도가 없으면 유지.
    개인화 시점에서만 쓴다. 활동 중에는 부르지 않는다(지금은 어디서도 부르지 않는다)."""
    rule = (cfg or load())["level_change_rule"]
    if median_accuracy is None:
        return level
    if median_accuracy >= rule["up_at_or_above"]:
        level += 1
    elif median_accuracy <= rule["down_at_or_below"]:
        level -= 1
    return max(rule["min_level"], min(rule["max_level"], level))
