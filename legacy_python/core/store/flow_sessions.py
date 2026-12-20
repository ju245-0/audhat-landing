"""하루 세션 기록(JSON). 문항 하나가 끝날 때마다 바로 저장해서, 중간에 멈춰도 거기까지의 기록이 남는다.

파일: {data_dir}/{user_id}/flow/{session_id}.json  (원자적 교체로 쓰므로 쓰는 도중 꺼져도 직전 상태가 남는다)

{
  "schema": "audhat.flow_session/1", "session_id", "user_id", "mode": "daily" | "test",
  "status": "in_progress" | "completed" | "interrupted",
  "date", "started_at", "ended_at", "last_update", "pid", "interrupted_reason": null | "user" | "abnormal_exit",
  "activities": [{
      "activity_id", "display_name", "order", "status": "pending" | "in_progress" | "completed" | "interrupted" | "no record_중단",
      "planned_blocks", "planned_items", "started_at", "ended_at",
      "items": [{"index", "block", "stimulus", "response", "rt_ms", "outcome", "value", "tags", "recorded_at", ...}],
      "participation_level": null | 1..5 | "no record_중단", "participation_level_at"  (참여도 평가; 옛 기록은 "interest"/"interest_at" = 흥미도 평가)
  }],
  "daily_evaluation": null | {"text", "at"} | "no record_중단"
}

중단되면 그때까지 쓰지 못한 모든 칸(남은 문항, 남은 활동, 참여도 평가, 오늘의 활동 평가)에 "no record_중단"을 채운다.
앱이 비정상 종료돼 in_progress로 남은 세션은 recover_abandoned()가 같은 방식으로 채워 "중단"으로 바꾼다.
테스트 모드에서 건너뛴 문항의 value는 "skip", 일시정지 뒤 다시 재생한 문항에는 tags에 "재시작"이 들어간다.
"""
from __future__ import annotations

import json
import os
import sys
from datetime import date, datetime
from pathlib import Path
from typing import Any, Optional

from core.integration.storage import DATA_DIR, _SAFE, _write_json, safe_user_id

NO_RECORD_INTERRUPTED = "no record_중단"
SKIPPED = "skip"
RESTART_TAG = "재시작"
SCHEMA = "audhat.flow_session/1"
FLOW_DIR = "flow"


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def pid_alive(pid: Optional[int]) -> bool:
    if not pid:
        return False
    if sys.platform == "win32":
        import ctypes

        process = ctypes.windll.kernel32.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
        if not process:
            return False
        ctypes.windll.kernel32.CloseHandle(process)
        return True
    try:
        os.kill(int(pid), 0)
    except OSError:
        return False
    return True


class FlowSessionRepository:
    def __init__(self, data_dir: Path = DATA_DIR, now=_now):
        self.data_dir = Path(data_dir)
        self._now = now

    # ---------------------------------------------------------------- 경로/읽기/쓰기
    def _dir(self, user_id: str) -> Path:
        return self.data_dir / safe_user_id(user_id) / FLOW_DIR

    def _path(self, user_id: str, session_id: str) -> Path:
        if not _SAFE.fullmatch(session_id):
            raise ValueError(f"unsafe session id: {session_id!r}")
        return self._dir(user_id) / f"{session_id}.json"

    def load(self, user_id: str, session_id: str) -> Optional[dict]:
        path = self._path(user_id, session_id)
        if not path.exists():
            return None
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def _save(self, record: dict) -> None:
        record["last_update"] = self._now()
        _write_json(self._path(record["user_id"], record["session_id"]), record)

    def _require(self, user_id: str, session_id: str) -> dict:
        record = self.load(user_id, session_id)
        if record is None:
            raise KeyError(f"session not found: {user_id}/{session_id}")
        return record

    @staticmethod
    def _activity(record: dict, activity_id: str) -> dict:
        for activity in record["activities"]:
            if activity["activity_id"] == activity_id:
                return activity
        raise KeyError(f"activity not in session: {activity_id}")

    # ---------------------------------------------------------------- 세션 쓰기
    def create_session(self, user_id: str, session_id: str, plan: list[dict], mode: str = "daily",
                       day: Optional[str] = None) -> dict:
        """plan: [{activity_id, display_name, planned_blocks, planned_items}] (실행 순서대로)."""
        activities = [{
            "activity_id": p["activity_id"], "display_name": p.get("display_name", p["activity_id"]), "order": i + 1,
            "status": "pending", "planned_blocks": p.get("planned_blocks"), "planned_items": p.get("planned_items"),
            "started_at": None, "ended_at": None, "items": [], "participation_level": None, "participation_level_at": None,
        } for i, p in enumerate(plan)]
        record = {
            "schema": SCHEMA, "session_id": session_id, "user_id": user_id, "mode": mode, "status": "in_progress",
            "date": day or date.today().isoformat(), "started_at": self._now(), "ended_at": None, "last_update": None,
            "pid": os.getpid(), "interrupted_reason": None, "activities": activities, "daily_evaluation": None,
        }
        self._save(record)
        return record

    def begin_activity(self, user_id: str, session_id: str, activity_id: str) -> None:
        record = self._require(user_id, session_id)
        activity = self._activity(record, activity_id)
        activity["status"] = "in_progress"
        activity["started_at"] = activity["started_at"] or self._now()
        self._save(record)

    def append_item(self, user_id: str, session_id: str, activity_id: str, item: dict) -> dict:
        """문항 1개의 기록을 바로 저장한다. item에는 활동이 아는 값(block, stimulus, response, rt_ms, outcome ...)을 넣는다."""
        record = self._require(user_id, session_id)
        activity = self._activity(record, activity_id)
        entry = dict(item)
        entry.setdefault("tags", [])
        entry["index"] = len(activity["items"]) + 1
        entry["recorded_at"] = self._now()
        activity["items"].append(entry)
        if activity["status"] == "pending":
            activity["status"] = "in_progress"
            activity["started_at"] = activity["started_at"] or self._now()
        self._save(record)
        return entry

    def finish_activity(self, user_id: str, session_id: str, activity_id: str, status: str = "completed") -> None:
        record = self._require(user_id, session_id)
        activity = self._activity(record, activity_id)
        activity["status"] = status
        activity["ended_at"] = self._now()
        self._save(record)

    def set_participation_level(self, user_id: str, session_id: str, activity_id: str, rating: int) -> None:
        """활동 참여도 평가(1~5)를 저장한다. 필드 이름은 participation_level(하루 끝 "참여 평가"의 participation_rating과 다르다)."""
        record = self._require(user_id, session_id)
        activity = self._activity(record, activity_id)
        activity["participation_level"] = int(rating)
        activity["participation_level_at"] = self._now()
        self._save(record)

    def set_daily_evaluation(self, user_id: str, session_id: str, text: str) -> None:
        record = self._require(user_id, session_id)
        record["daily_evaluation"] = {"text": text, "at": self._now()}
        self._save(record)

    def finish_session(self, user_id: str, session_id: str) -> None:
        record = self._require(user_id, session_id)
        record["status"] = "completed"
        record["ended_at"] = self._now()
        self._save(record)

    def mark_interrupted(self, user_id: str, session_id: str, reason: str = "user") -> Optional[dict]:
        """중단: 아직 쓰지 못한 모든 칸을 "no record_중단"으로 채우고 세션을 중단으로 닫는다."""
        record = self.load(user_id, session_id)
        if record is None or record["status"] != "in_progress":
            return record
        self._fill_interrupted(record)
        record["status"] = "interrupted"
        record["interrupted_reason"] = reason
        record["ended_at"] = self._now()
        self._save(record)
        return record

    @staticmethod
    def _fill_interrupted(record: dict) -> None:
        for activity in record["activities"]:
            status = activity["status"]
            if status == "pending":
                activity["status"] = NO_RECORD_INTERRUPTED
            elif status == "in_progress":
                activity["status"] = "interrupted"
                activity["ended_at"] = activity["ended_at"] or record.get("last_update")
            planned = activity.get("planned_items")
            if status in ("pending", "in_progress", "interrupted") and planned:
                for _ in range(max(0, planned - len(activity["items"]))):
                    activity["items"].append({"index": len(activity["items"]) + 1, "value": NO_RECORD_INTERRUPTED, "tags": []})
            if "participation_level" in activity:
                if activity["participation_level"] is None:
                    activity["participation_level"] = NO_RECORD_INTERRUPTED
            elif activity.get("interest") is None:  # 옛 형식(흥미도 평가) 기록
                activity["interest"] = NO_RECORD_INTERRUPTED
        if record["daily_evaluation"] is None:
            record["daily_evaluation"] = NO_RECORD_INTERRUPTED

    # ---------------------------------------------------------------- 조회
    def list_user_ids(self) -> list[str]:
        if not self.data_dir.is_dir():
            return []
        return sorted(p.parent.name for p in self.data_dir.glob(f"*/{FLOW_DIR}") if p.is_dir())

    def list_sessions(self, user_id: str) -> list[dict]:
        """날짜순(시작 시각순) 세션 목록. 비정상 종료로 남은 세션은 먼저 중단으로 정리한다."""
        folder = self._dir(user_id)
        if not folder.is_dir():
            return []
        self.recover_abandoned(user_id)
        records = []
        for path in folder.glob("*.json"):
            try:
                records.append(json.loads(path.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                continue
        return sorted(records, key=lambda r: (r.get("started_at") or "", r.get("session_id", "")))

    def recover_abandoned(self, user_id: Optional[str] = None, *, current_pid: Optional[int] = None) -> list[str]:
        """in_progress로 남았는데 그 앱 프로세스가 이미 없는 세션을 중단으로 닫는다. 닫은 세션 id를 돌려준다."""
        current_pid = os.getpid() if current_pid is None else current_pid
        users = [user_id] if user_id else self.list_user_ids()
        closed = []
        for user in users:
            folder = self._dir(user)
            if not folder.is_dir():
                continue
            for path in folder.glob("*.json"):
                try:
                    record = json.loads(path.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                if record.get("status") != "in_progress":
                    continue
                pid = record.get("pid")
                if pid == current_pid or pid_alive(pid):
                    continue
                self.mark_interrupted(user, record["session_id"], reason="abnormal_exit")
                closed.append(record["session_id"])
        return closed


def is_interrupted(record: dict) -> bool:
    return record.get("status") == "interrupted"
