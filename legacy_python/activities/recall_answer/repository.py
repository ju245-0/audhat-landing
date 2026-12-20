import csv
import dataclasses
import json
import os
import re
import tempfile
from pathlib import Path

from activities.recall_answer.config import SESSIONS_DIR
from activities.recall_answer.schema import TrialRecord

_SESSION_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]+$")


def _session_path(session_id: str, base_dir: Path = SESSIONS_DIR) -> Path:
    if not _SESSION_ID_PATTERN.fullmatch(session_id):
        raise ValueError("sessionid must contain only letters, digits, underscores, or hyphens")
    resolved_base = base_dir.resolve()
    path = (resolved_base / f"{session_id}.json").resolve()
    if path.parent != resolved_base:
        raise ValueError("sessionid resolves outside the sessions directory")
    return path


def save_trial(trial: TrialRecord, base_dir: Path = SESSIONS_DIR) -> None:
    path = _session_path(trial.sessionid, base_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    _append_jsonl(path.with_suffix(".jsonl"), trial)
    trials = load_session_trials(trial.sessionid, base_dir)
    if any(existing.sessionid != trial.sessionid for existing in trials):
        raise ValueError("stored trial sessionid does not match the session file")
    trials.append(trial)
    _write_trials_atomically(path, trials)
    _write_csv(path.with_suffix(".csv"), trials)


def _append_jsonl(path: Path, trial: TrialRecord) -> None:
    with path.open("a", encoding="utf-8") as jsonl_file:
        jsonl_file.write(json.dumps(trial.to_dict(), ensure_ascii=False) + "\n")
        jsonl_file.flush()
        os.fsync(jsonl_file.fileno())


def _write_csv(path: Path, trials: list[TrialRecord]) -> None:
    columns = [field.name for field in dataclasses.fields(TrialRecord)]
    with path.open("w", encoding="utf-8-sig", newline="") as csv_file:
        writer = csv.DictWriter(csv_file, fieldnames=columns)
        writer.writeheader()
        for trial in trials:
            row = trial.to_dict()
            writer.writerow({k: json.dumps(v, ensure_ascii=False) if isinstance(v, list) else v for k, v in row.items()})


def load_session_trials(session_id: str, base_dir: Path = SESSIONS_DIR) -> list[TrialRecord]:
    path = _session_path(session_id, base_dir)
    if not path.exists():
        return []
    with path.open(encoding="utf-8") as session_file:
        raw = json.load(session_file)
    if not isinstance(raw, list):
        raise ValueError("session file must contain a JSON list")
    return [TrialRecord.from_dict(item) for item in raw]


def _write_trials_atomically(path: Path, trials: list[TrialRecord]) -> None:
    temporary_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=path.parent,
            prefix=f".{path.stem}.",
            suffix=".tmp",
            delete=False,
        ) as temporary_file:
            temporary_path = Path(temporary_file.name)
            json.dump([trial.to_dict() for trial in trials], temporary_file, ensure_ascii=False, indent=2)
            temporary_file.flush()
            os.fsync(temporary_file.fileno())
        os.replace(temporary_path, path)
    finally:
        if temporary_path is not None and temporary_path.exists():
            temporary_path.unlink()
