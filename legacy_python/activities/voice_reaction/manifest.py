import hashlib
import json
from pathlib import Path

from activities.voice_reaction.config import MANIFEST_PATH
from activities.voice_reaction.schema import ManifestEntry, VoiceLineEntry

_REPO_ROOT = Path(__file__).resolve().parents[2]


class Manifest:
    def __init__(self, utterances: list[ManifestEntry], voice_lines: list[VoiceLineEntry]):
        self.utterances = utterances
        self.voice_lines = voice_lines
        self._u_index = {(e.script_id, e.index, e.voice): e for e in utterances}
        self._v_index = {(e.kind, e.voice): e for e in voice_lines}

    def utterance(self, script_id: str, index: int, voice: str) -> ManifestEntry:
        return self._u_index[(script_id, index, voice)]

    def voice_line(self, kind: str, voice: str) -> VoiceLineEntry:
        return self._v_index[(kind, voice)]

    def to_dict(self) -> dict:
        return {
            "utterances": [e.to_dict() for e in self.utterances],
            "voice_lines": [e.to_dict() for e in self.voice_lines],
        }

    def hash(self) -> str:
        return hashlib.sha256(json.dumps(self.to_dict(), ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()[:16]


def save_manifest(manifest: Manifest, path: str = MANIFEST_PATH) -> None:
    full_path = _REPO_ROOT / path
    full_path.parent.mkdir(parents=True, exist_ok=True)
    with open(full_path, "w", encoding="utf-8") as f:
        json.dump(manifest.to_dict(), f, ensure_ascii=False, indent=2)


def load_manifest(path: str | None = None) -> Manifest:
    """음원 목록을 읽는다. path가 없으면 지금 문제 세트의 목록(일반 = data/voice_reaction/manifest.json, 시연 = demo_content/)."""
    if path is None:
        from core.integration import question_sets

        path = question_sets.DEMO_VOICE_MANIFEST if question_sets.is_demo() else MANIFEST_PATH
    with open(_REPO_ROOT / path, encoding="utf-8") as f:
        raw = json.load(f)
    return Manifest(
        utterances=[ManifestEntry.from_dict(e) for e in raw["utterances"]],
        voice_lines=[VoiceLineEntry.from_dict(e) for e in raw["voice_lines"]],
    )
