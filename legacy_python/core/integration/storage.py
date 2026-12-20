"""통합 저장소(9절) + ReportRepository.

  data/{user_id}/{session_date}/{activity_id}/result.json|trials.json|summary.json   (어댑터가 저장하는 공통 사본)
  data/{user_id}/plans/        planner 상태, 선호 선택
  data/{user_id}/selfreport/   자기보고 사본(경로 헬퍼)
  notes/{user_id}/{session_id}.json, reviews/{user_id}/{session_id}.json

각 활동이 기존 위치에 쓰는 원본(data/sessions, data/recall_answer/sessions 등)은 옮기거나 지우지 않는다.
상담가 화면은 ReportRepository의 list_sessions/load만 쓰고 경로를 직접 다루지 않는다.
"""
from __future__ import annotations

import json
import os
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path

from core.data_root import DATA_ROOT
from core.integration.contracts import ActivitySessionResult, canonical_activity_id
from core.integration.schema import CommonSessionSummary, CommonTrial

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = DATA_ROOT  # 사용자 기록 위치(AUDHAT_DATA_DIR 환경변수로 바꿀 수 있다. core/data_root.py)
NOTES_DIR = REPO_ROOT / "notes"
REVIEWS_DIR = REPO_ROOT / "reviews"

# data/ 바로 아래에 이미 있는 이름과 user_id가 충돌하지 않게 막는다.
RESERVED_USER_IDS = frozenset(
    {"daily", "sessions", "recall_answer", "cheonggi_baekgi", "voice_reaction", "voice_response", "dictation",
     "cheongbaek_flags", "shape_direction_switch", "listening_in_noise",
     "accounts.json", "question_bank.json", "voice_scripts.json", "repository.py"}
)
_SAFE = re.compile(r"^[A-Za-z0-9가-힣_.-]+$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class StorageError(ValueError):
    pass


def _safe(name: str, what: str) -> str:
    if not isinstance(name, str) or not _SAFE.fullmatch(name) or name in (".", ".."):
        raise StorageError(f"{what} contains unsafe characters: {name!r}")
    return name


def safe_user_id(user_id: str) -> str:
    _safe(user_id, "user_id")
    if user_id in RESERVED_USER_IDS:
        raise StorageError(f"user_id {user_id!r} collides with an existing data folder")
    return user_id


def _write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, prefix=f".{path.stem}.", suffix=".tmp", delete=False
        ) as handle:
            temporary = Path(handle.name)
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


class IntegrationStore:
    def __init__(self, data_dir: Path = DATA_DIR, notes_dir: Path = NOTES_DIR, reviews_dir: Path = REVIEWS_DIR):
        self.data_dir, self.notes_dir, self.reviews_dir = data_dir, notes_dir, reviews_dir

    # ---------------------------------------------------------- 활동 결과 사본
    def session_dir(self, user_id: str, session_date: str, activity_id: str, session_id: str | None = None) -> Path:
        """data/{user}/{date}/{activity}/. 같은 날 같은 활동의 다른 세션이 이미 그 폴더를 쓰고 있으면(덮어쓰기 방지)
        data/{user}/{date}/{activity}-{session_id}/ 로 비켜 간다. session_id를 주지 않으면 기본 폴더를 돌려준다."""
        if not _DATE.fullmatch(session_date):
            raise StorageError(f"session_date must be YYYY-MM-DD (got {session_date!r})")
        activity = _safe(canonical_activity_id(activity_id), "activity_id")
        base = self.data_dir / safe_user_id(user_id) / session_date
        canonical = base / activity
        if session_id is None:
            return canonical
        existing = canonical / "result.json"
        if existing.exists() and _read_json(existing).get("session_id") != session_id:
            return base / f"{activity}-{_safe(session_id, 'session_id')}"
        return canonical

    def save_activity_result(
        self, session_date: str, result: ActivitySessionResult, trials: list[CommonTrial],
        summary: CommonSessionSummary | None,
    ) -> Path:
        if result.settings_snapshot.get("test_mode") or result.test_mode:
            # 테스트 모드 기록: 끝난 시행까지만 집계한 부분 기록으로 aborted로 저장하고 표지를 남긴다
            result.test_mode = True
            result.completed_trials = sum(1 for t in trials if not t.invalid)
            result.partial = result.status != "completed"
            if result.partial:
                result.status = "aborted"
            result.settings_snapshot = {**result.settings_snapshot, "test_mode": True}
        folder = self.session_dir(result.user_id, session_date, result.activity_id, result.session_id)
        _write_json(folder / "trials.json", [t.to_dict() for t in trials])
        _write_json(folder / "summary.json", summary.to_dict() if summary else None)
        # result.json은 마지막에 쓴다(있으면 사본이 모두 저장된 것으로 본다).
        payload = result.to_dict()
        if result.settings_snapshot.get("demo_mode"):
            payload["demo_mode"] = True  # 시연 모드 기록 표시(일반·테스트 기록과 구분한다. core/integration/demo_mode.py)
        payload["session_date"] = session_date
        _write_json(folder / "result.json", payload)
        return folder

    # ---------------------------------------------------------- 계획/자기보고/메모/정정
    def plans_dir(self, user_id: str) -> Path:
        return self.data_dir / safe_user_id(user_id) / "plans"

    def selfreport_dir(self, user_id: str) -> Path:
        return self.data_dir / safe_user_id(user_id) / "selfreport"

    def save_plan_file(self, user_id: str, name: str, payload) -> Path:
        path = self.plans_dir(user_id) / f"{_safe(name, 'plan name')}.json"
        _write_json(path, payload)
        return path

    def load_plan_file(self, user_id: str, name: str, default=None):
        path = self.plans_dir(user_id) / f"{_safe(name, 'plan name')}.json"
        return _read_json(path) if path.exists() else default

    def note_path(self, user_id: str, session_id: str) -> Path:
        return self.notes_dir / safe_user_id(user_id) / f"{_safe(session_id, 'session_id')}.json"

    def review_path(self, user_id: str, session_id: str) -> Path:
        """상담가 정정(원 채점은 보존, D15). recall_answer 등에서 사용."""
        return self.reviews_dir / safe_user_id(user_id) / f"{_safe(session_id, 'session_id')}.json"


@dataclass
class SessionRef:
    user_id: str
    activity_id: str
    session_id: str
    session_date: str
    status: str
    started_at: str
    test_mode: bool = False
    partial: bool = False


@dataclass
class LoadedSession:
    result: ActivitySessionResult
    trials: list[CommonTrial]
    summary: CommonSessionSummary | None
    session_date: str


class ReportRepository:
    """상담가 화면이 쓰는 유일한 조회 창구."""

    def __init__(self, store: IntegrationStore | None = None, include_test: bool = False):
        self.store = store or IntegrationStore()
        # 테스트 모드 기록은 기본적으로 어떤 조회에도 나오지 않는다(상담가 리포트, 전체 탭, 추이, 내보내기 공통).
        self.include_test = include_test

    def _activity_folders(self, user_id: str, activity_id: str):
        user_dir = self.store.data_dir / safe_user_id(user_id)
        activity = canonical_activity_id(activity_id)
        if not user_dir.is_dir():
            return
        for date_dir in sorted(p for p in user_dir.iterdir() if p.is_dir() and _DATE.fullmatch(p.name)):
            candidates = [date_dir / activity] + sorted(p for p in date_dir.glob(f"{activity}-*") if p.is_dir())
            for folder in candidates:
                if (folder / "result.json").exists():
                    if not self.include_test and _read_json(folder / "result.json").get("test_mode"):
                        continue
                    yield date_dir.name, folder

    def list_sessions(self, user_id: str, activity_id: str) -> list[SessionRef]:
        refs = []
        for session_date, folder in self._activity_folders(user_id, activity_id):
            result = _read_json(folder / "result.json")
            refs.append(SessionRef(user_id, canonical_activity_id(activity_id), result["session_id"], session_date,
                                   result["status"], result["started_at"], bool(result.get("test_mode")),
                                   bool(result.get("partial"))))
        return sorted(refs, key=lambda ref: ref.started_at)

    def has_data(self, user_id: str, activity_id: str) -> bool:
        return any(True for _ in self._activity_folders(user_id, activity_id))

    def has_hidden_test_data(self, user_id: str, activity_id: str) -> bool:
        """일반 조회에서 빠지는 테스트 세션 기록이 있는가(테스트 기록까지 보는 조회에서는 항상 False)."""
        if self.include_test:
            return False
        visible = {folder for _date, folder in self._activity_folders(user_id, activity_id)}
        user_dir = self.store.data_dir / safe_user_id(user_id)
        if not user_dir.is_dir():
            return False
        activity = canonical_activity_id(activity_id)
        for date_dir in (p for p in user_dir.iterdir() if p.is_dir() and _DATE.fullmatch(p.name)):
            for folder in [date_dir / activity] + list(date_dir.glob(f"{activity}-*")):
                if folder not in visible and (folder / "result.json").exists() and _read_json(folder / "result.json").get("test_mode"):
                    return True
        return False

    def session_folders(self, user_id: str, activity_id: str):
        """(날짜, 세션 폴더, result.json 내용)을 날짜순으로. 테스트 모드 기록은 include_test일 때만 나온다."""
        for session_date, folder in self._activity_folders(user_id, activity_id):
            yield session_date, folder, _read_json(folder / "result.json")

    def session_folder(self, user_id: str, activity_id: str, session_id: str):
        for session_date, folder, payload in self.session_folders(user_id, activity_id):
            if payload["session_id"] == session_id:
                return folder
        return None

    def load(self, user_id: str, activity_id: str, session_id: str) -> LoadedSession:
        for session_date, folder in self._activity_folders(user_id, activity_id):
            payload = _read_json(folder / "result.json")
            if payload["session_id"] != session_id:
                continue
            payload.pop("session_date", None)
            summary_payload = _read_json(folder / "summary.json")
            return LoadedSession(
                result=ActivitySessionResult.from_dict(payload),
                trials=[CommonTrial.from_dict(t) for t in _read_json(folder / "trials.json")],
                summary=CommonSessionSummary.from_dict(summary_payload) if summary_payload else None,
                session_date=session_date,
            )
        raise KeyError(f"session not found: {user_id}/{activity_id}/{session_id}")
