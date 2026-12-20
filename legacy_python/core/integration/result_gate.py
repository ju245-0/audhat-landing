"""결과 게이트: 참여 평가가 저장되기 전에는 오늘 세션의 결과·점수를 볼 수 없다.

하루 세션이 시작되면 begin()으로 "대기 중인 세션"(id, 날짜, 단계)을 파일에 남기고(앱을 껐다 켜도 유지), 모든 활동이 끝나면
mark_ended()로 단계를 "awaiting_rating"으로 바꾸며, 참여 평가 저장이 끝난 뒤에만 release()가 지운다.

- 결과 공개 화면: 대기 중인 세션이 있으면(어느 단계든) 열리지 않는다.
- 과거 날짜 기록(홈, 내 기록, 상담가 "전체" 탭)은 항상 열어 둔다. 대기 세션의 날짜(pending_date) 자료만 가린다.
- 홈은 미평가 세션 안내를 보여 준다(unrated_notice).
테스트 모드는 이 상태 파일을 만들거나 바꾸지 않는다(컨트롤러가 게이트를 호출하지 않는다).
"""
from __future__ import annotations

from core.integration.storage import IntegrationStore

GATE_FILE = "result_gate"
IN_PROGRESS = "in_progress"
AWAITING_RATING = "awaiting_rating"


class ResultGate:
    def __init__(self, store: IntegrationStore | None = None):
        self.store = store or IntegrationStore()
        self.user_id: str | None = None

    def bind(self, user_id: str) -> None:
        self.user_id = user_id

    def _data(self, user_id: str | None = None) -> dict:
        user_id = user_id or self.user_id
        if not user_id:
            return {}
        return self.store.load_plan_file(user_id, GATE_FILE) or {}

    def pending_session(self, user_id: str | None = None) -> str | None:
        return self._data(user_id).get("pending_session_id")

    def pending_date(self, user_id: str | None = None) -> str | None:
        data = self._data(user_id)
        return data.get("pending_date") if data.get("pending_session_id") else None

    def phase(self, user_id: str | None = None) -> str | None:
        data = self._data(user_id)
        return data.get("phase") if data.get("pending_session_id") else None

    def is_locked(self, user_id: str | None = None) -> bool:
        """결과 공개 화면을 열 수 없는 상태(대기 중인 세션이 있다)."""
        return self.pending_session(user_id) is not None

    def begin(self, user_id: str, daily_session_id: str, session_date: str | None = None) -> None:
        """결과를 아직 볼 수 없는 하루 세션이 시작됐다."""
        self.user_id = user_id
        self.store.save_plan_file(user_id, GATE_FILE, {
            "pending_session_id": daily_session_id, "pending_date": session_date, "phase": IN_PROGRESS})

    def mark_ended(self, user_id: str, daily_session_id: str) -> bool:
        """활동이 모두 끝나 참여 평가만 남았다."""
        data = self._data(user_id)
        if data.get("pending_session_id") != daily_session_id:
            return False
        data["phase"] = AWAITING_RATING
        self.store.save_plan_file(user_id, GATE_FILE, data)
        return True

    def release(self, user_id: str, daily_session_id: str) -> bool:
        """참여 평가 저장이 끝난 세션만 풀 수 있다. 다른 세션 id로는 풀리지 않는다."""
        if self.pending_session(user_id) != daily_session_id:
            return False
        self.store.save_plan_file(user_id, GATE_FILE, {"pending_session_id": None, "pending_date": None, "phase": None})
        return True
