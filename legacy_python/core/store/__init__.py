"""저장 계층(repository). 계정, 하루 세션(문항 단위 즉시 저장), 참여도 평가, 오늘의 활동 평가는 이 패키지를 통해서만 저장하고 읽는다.

지금은 JSON 파일로 저장한다. 나중에 SQLite로 바꿀 때는 AccountRepository / FlowSessionRepository 두 클래스의 메서드만 새로 구현하면 되고,
활동·어댑터·상담가 화면은 바꾸지 않는다. 활동별 상세 결과 사본(result/trials/summary.json)은 core.integration.storage.IntegrationStore가 맡는다.
"""
from core.store.accounts import AccountRepository
from core.store.flow_sessions import (
    NO_RECORD_INTERRUPTED,
    SKIPPED,
    FlowSessionRepository,
    RESTART_TAG,
)

__all__ = ["AccountRepository", "FlowSessionRepository", "NO_RECORD_INTERRUPTED", "SKIPPED", "RESTART_TAG"]
