import json
from dataclasses import asdict
from pathlib import Path

from activities.voice_reaction.config import SESSIONS_DIR
from activities.voice_reaction.schema import Press, ProblemRecord, SessionConfigSnapshot, UtteranceEvent

_REPO_ROOT = Path(__file__).resolve().parents[2]


def _session_dir(session_id: str, base_dir: str = SESSIONS_DIR) -> Path:
    return _REPO_ROOT / base_dir / session_id


def save_session(
    session_id: str,
    presses: list[Press],
    utterance_events: list[UtteranceEvent],
    problems: list[ProblemRecord],
    snapshot: SessionConfigSnapshot,
    base_dir: str = SESSIONS_DIR,
) -> None:
    d = _session_dir(session_id, base_dir)
    d.mkdir(parents=True, exist_ok=True)

    with open(d / "presses.json", "w", encoding="utf-8") as f:
        json.dump([p.to_dict() for p in presses], f, ensure_ascii=False, indent=2)

    with open(d / "utterance_events.json", "w", encoding="utf-8") as f:
        json.dump([e.to_dict() for e in utterance_events], f, ensure_ascii=False, indent=2)

    with open(d / "problems.json", "w", encoding="utf-8") as f:
        json.dump([p.to_dict() for p in problems], f, ensure_ascii=False, indent=2)

    with open(d / "config_snapshot.json", "w", encoding="utf-8") as f:
        json.dump(snapshot.to_dict(), f, ensure_ascii=False, indent=2)
