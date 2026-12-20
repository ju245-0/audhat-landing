"""상담가 모드가 쓰는 조회 창구: 계정 ID 목록, 계정의 세션 목록(날짜순), 세션 한 개.

일반 기록(data/)과 테스트 기록(data/test_mode/)은 각각 다른 Catalog 인스턴스가 읽는다(서로 섞이지 않는다).
"""
from __future__ import annotations

from pathlib import Path

from core.daily.daily_repository import DAILY_DATA_DIR
from core.integration.storage import DATA_DIR
from core.store.accounts import AccountRepository
from core.store.flow_sessions import FlowSessionRepository
from core.store.legacy import list_legacy_sessions

STATUS_LABELS = {"completed": "완료", "interrupted": "중단", "in_progress": "진행 중"}


class SessionCatalog:
    def __init__(self, data_dir: Path = DATA_DIR, daily_dir: Path | None = DAILY_DATA_DIR):
        self.data_dir = Path(data_dir)
        self.daily_dir = daily_dir
        self.accounts = AccountRepository(self.data_dir)
        self.flow = FlowSessionRepository(self.data_dir)

    def user_ids(self) -> list[str]:
        """지금까지 만들어진 모든 계정 ID."""
        return sorted(set(self.accounts.list_ids()) | set(self.flow.list_user_ids()))

    def sessions(self, user_id: str) -> list[dict]:
        """날짜순(시작 시각순). 중단된 세션은 status == "interrupted"."""
        merged = list(self.flow.list_sessions(user_id))
        if self.daily_dir is not None:
            known = {s["session_id"] for s in merged}
            merged += [s for s in list_legacy_sessions(user_id, self.data_dir, Path(self.daily_dir)) if s["session_id"] not in known]
        return sorted(merged, key=lambda s: (s.get("started_at") or "", s.get("session_id", "")))

    def session(self, user_id: str, session_id: str) -> dict | None:
        return next((s for s in self.sessions(user_id) if s["session_id"] == session_id), None)


def session_label(record: dict) -> str:
    """세션 목록에 보이는 한 줄: 날짜/시각 + 상태(중단이면 "중단")."""
    started = str(record.get("started_at") or "")[:16].replace("T", " ")
    status = STATUS_LABELS.get(record.get("status"), record.get("status", ""))
    legacy = " (이전 형식)" if record.get("legacy") else ""
    return f"{started}  [{status}]{legacy}"
