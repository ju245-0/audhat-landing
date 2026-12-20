from __future__ import annotations

import json
import random
from pathlib import Path

from core.integration.korean import with_object_particle

MESSAGES_PATH = Path(__file__).with_name("messages.json")
KINDS = ("start", "end", "block_feedback", "invalid_notice")


class MessageCatalog:
    """messages_key로 시작·종료·블록 피드백·무효 안내 문구를 조회한다(없으면 default)."""

    def __init__(self, path: Path = MESSAGES_PATH, rng: random.Random | None = None):
        self._data = json.loads(path.read_text(encoding="utf-8"))
        if "default" not in self._data:
            raise ValueError("messages file must contain a 'default' entry")
        for kind in KINDS:
            if kind not in self._data["default"]:
                raise ValueError(f"default messages are missing {kind!r}")
        self._rng = rng or random.Random()

    def raw(self, messages_key: str, kind: str):
        if kind not in KINDS:
            raise KeyError(f"unknown message kind: {kind}")
        specific = self._data.get(messages_key, {})
        return specific[kind] if kind in specific else self._data["default"][kind]

    def start(self, messages_key: str, display_name: str) -> str:
        return self.raw(messages_key, "start").format(
            display_name=display_name, display_name_obj=with_object_particle(display_name))

    def end(self, messages_key: str, display_name: str) -> str:
        return self.raw(messages_key, "end").format(
            display_name=display_name, display_name_obj=with_object_particle(display_name))

    def block_feedback(self, messages_key: str, count: int) -> str:
        return self._rng.choice(self.raw(messages_key, "block_feedback")).format(count=count)

    def invalid_notice(self, messages_key: str) -> str:
        return self.raw(messages_key, "invalid_notice")
