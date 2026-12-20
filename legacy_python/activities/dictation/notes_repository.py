import json
from dataclasses import asdict, dataclass, field
from pathlib import Path

NOTES_DIR = Path(__file__).resolve().parents[2] / "notes"


@dataclass
class CounselorNote:
    session_id: str
    user_id: str
    timestamp: str  # ISO8601
    text: str
    tags: list[str] = field(default_factory=list)


def _session_notes_path(user_id: str, session_id: str, base_dir: Path = NOTES_DIR) -> Path:
    return base_dir / user_id / f"{session_id}.json"


def save_note(note: CounselorNote, base_dir: Path = NOTES_DIR) -> None:
    """세션ID와 연결해서 저장한다 (스펙 11: notes/{user_id}/{session_id}.json)."""
    path = _session_notes_path(note.user_id, note.session_id, base_dir)
    path.parent.mkdir(parents=True, exist_ok=True)

    notes = load_notes_for_session(note.user_id, note.session_id, base_dir)
    notes.append(note)

    with open(path, "w", encoding="utf-8") as f:
        json.dump([asdict(n) for n in notes], f, ensure_ascii=False, indent=2)


def load_notes_for_session(user_id: str, session_id: str, base_dir: Path = NOTES_DIR) -> list[CounselorNote]:
    path = _session_notes_path(user_id, session_id, base_dir)
    if not path.exists():
        return []
    with open(path, encoding="utf-8") as f:
        return [CounselorNote(**item) for item in json.load(f)]


def load_all_notes_for_user(user_id: str, base_dir: Path = NOTES_DIR) -> list[CounselorNote]:
    """사용자 단위로 여러 세션에 걸친 메모 이력을 최신순으로 조회한다 (스펙 11)."""
    user_dir = base_dir / user_id
    if not user_dir.exists():
        return []

    notes: list[CounselorNote] = []
    for path in user_dir.glob("*.json"):
        with open(path, encoding="utf-8") as f:
            notes.extend(CounselorNote(**item) for item in json.load(f))

    return sorted(notes, key=lambda n: n.timestamp, reverse=True)
