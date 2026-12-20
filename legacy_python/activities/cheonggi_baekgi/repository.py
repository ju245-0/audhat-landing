import csv
import json
import os
import re
import tempfile
from pathlib import Path

from activities.cheonggi_baekgi.config import SESSIONS_DIR
from activities.cheonggi_baekgi.schema import SessionRecord, TrialRecord, trial_field_names

_SESSION_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]+$")


def session_paths(session_id: str, base_dir: Path = SESSIONS_DIR) -> tuple[Path, Path, Path]:
    """(<session_id>.json, <session_id>.jsonl, <session_id>.csv)"""
    if not _SESSION_ID_PATTERN.fullmatch(session_id):
        raise ValueError("sessionid must contain only letters, digits, underscores, or hyphens")
    root = base_dir.resolve()
    paths = tuple((root / f"{session_id}{suffix}").resolve() for suffix in (".json", ".jsonl", ".csv"))
    if any(path.parent != root for path in paths):
        raise ValueError("sessionid resolves outside the sessions directory")
    return paths


def append_trial(trial: TrialRecord, base_dir: Path = SESSIONS_DIR) -> None:
    """trial 1건을 JSONL에 즉시 flush+fsync로 추가한다(강제 종료돼도 직전 trial까지 남는다)."""
    _, jsonl_path, _ = session_paths(trial.sessionid, base_dir)
    jsonl_path.parent.mkdir(parents=True, exist_ok=True)
    line = json.dumps(trial.to_dict(), ensure_ascii=False) + "\n"
    with jsonl_path.open("a", encoding="utf-8") as jsonl_file:
        jsonl_file.write(line)
        jsonl_file.flush()
        os.fsync(jsonl_file.fileno())


def load_trials(session_id: str, base_dir: Path = SESSIONS_DIR) -> list[TrialRecord]:
    _, jsonl_path, _ = session_paths(session_id, base_dir)
    if not jsonl_path.exists():
        return []
    lines = jsonl_path.read_text(encoding="utf-8").splitlines()
    trials = []
    for number, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        try:
            trials.append(TrialRecord.from_dict(json.loads(line)))
        except json.JSONDecodeError:
            if number == len(lines):
                break  # 강제 종료로 마지막 줄이 잘린 경우: 그 줄만 무시
            raise
    return trials


def finalize_session(session: SessionRecord, base_dir: Path = SESSIONS_DIR) -> None:
    """세션 종료 시 <session_id>.json(세션 정보)과 <session_id>.csv(trial 표)를 만든다."""
    json_path, _, csv_path = session_paths(session.sessionid, base_dir)
    json_path.parent.mkdir(parents=True, exist_ok=True)
    _write_atomically(json_path, json.dumps(session.to_dict(), ensure_ascii=False, indent=2))
    _write_atomically(csv_path, _csv_text(load_trials(session.sessionid, base_dir)), encoding="utf-8-sig")


def load_session(session_id: str, base_dir: Path = SESSIONS_DIR) -> SessionRecord | None:
    json_path, _, _ = session_paths(session_id, base_dir)
    if not json_path.exists():
        return None
    return SessionRecord.from_dict(json.loads(json_path.read_text(encoding="utf-8")))


def _csv_text(trials: list[TrialRecord]) -> str:
    import io

    buffer = io.StringIO(newline="")
    writer = csv.DictWriter(buffer, fieldnames=trial_field_names(), lineterminator="\n")
    writer.writeheader()
    for trial in trials:
        row = {}
        for name, value in trial.to_dict().items():
            if isinstance(value, (list, dict)):
                row[name] = json.dumps(value, ensure_ascii=False)
            else:
                row[name] = "" if value is None else value
        writer.writerow(row)
    return buffer.getvalue()


def _write_atomically(path: Path, text: str, encoding: str = "utf-8") -> None:
    temporary_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding=encoding, newline="", dir=path.parent, prefix=f".{path.stem}.", suffix=".tmp", delete=False
        ) as temporary_file:
            temporary_path = Path(temporary_file.name)
            temporary_file.write(text)
            temporary_file.flush()
            os.fsync(temporary_file.fileno())
        os.replace(temporary_path, path)
    finally:
        if temporary_path is not None and temporary_path.exists():
            temporary_path.unlink()
