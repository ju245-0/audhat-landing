"""요소 정의(config/constructs.json) 읽기. 이름·범주·작업기억 라벨은 모두 config가 단일 출처다."""
from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
CONFIG_DIR = Path(os.environ.get("AUDHAT_CONFIG_DIR") or REPO_ROOT / "config")
CONSTRUCTS_ENV = "AUDHAT_CONSTRUCTS"


def constructs_path() -> Path:
    return Path(os.environ.get(CONSTRUCTS_ENV) or CONFIG_DIR / "constructs.json")


@lru_cache(maxsize=8)
def _load(path: str, mtime: float) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_constructs(path: str | Path | None = None) -> dict:
    p = Path(path) if path else constructs_path()
    return _load(str(p), p.stat().st_mtime)


def element_ids(data: dict | None = None) -> list[str]:
    return [e["id"] for e in (data or load_constructs())["elements"]]


def element(element_id: str, data: dict | None = None) -> dict:
    for e in (data or load_constructs())["elements"]:
        if e["id"] == element_id:
            return e
    raise KeyError(element_id)


def main_ids(data: dict | None = None) -> list[str]:
    return [e["id"] for e in (data or load_constructs())["elements"] if e["tier"] == "main"]


def supporting_ids(data: dict | None = None) -> list[str]:
    return [e["id"] for e in (data or load_constructs())["elements"] if e["tier"] == "supporting"]


def name(element_id: str) -> str:
    return element(element_id)["name"]


def category(element_id: str) -> str | None:
    return element(element_id).get("category")


def unset_label() -> str:
    return load_constructs().get("unset_label", "가중치 미설정")


def wm_labels(data: dict | None = None) -> list[dict]:
    return list((data or load_constructs())["wm_labels"])
