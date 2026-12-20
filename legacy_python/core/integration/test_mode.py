"""테스트 모드의 저장 위치와 표시 라벨. 켜는 방법은 로그인 화면의 "테스트 모드" 버튼 + 비밀번호(core/integration/config.py의
TEST_MODE_PASSWORD, 기본 "0000")뿐이다. 실행 인자나 환경변수, config 파일로는 켜지지 않는다.

테스트 모드의 모든 기록(활동 결과 사본, 활동 원본 세션, planner/선호 상태, 하루 세션 기록)은 data/test_mode/ 아래 별도 위치에 저장된다.
일반 모드 저장소에는 어떤 파일도 만들거나 바꾸지 않는다. 결과 사본에는 test_mode=true, partial, completed_trials가 들어가고,
ReportRepository는 기본적으로 테스트 기록을 조회하지 않는다. 상담가 모드의 "테스트 기록" 탭이 이 위치를 따로 읽는다.
"""
from __future__ import annotations

from pathlib import Path

from core.integration.registry import ActivityRegistry
from core.integration.storage import DATA_DIR, NOTES_DIR, REVIEWS_DIR, IntegrationStore

BANNER_TEXT = "테스트 모드"
RECORD_LABEL = "(테스트·부분)"  # 끝까지 하지 않은 테스트 기록의 표시 라벨
FULL_RECORD_LABEL = "(테스트)"  # 끝까지 한 테스트 기록


def default_test_root() -> Path:
    return DATA_DIR / "test_mode"


def test_store(root: Path | None = None) -> IntegrationStore:
    root = root or default_test_root()
    return IntegrationStore(root / "data", root / "notes", root / "reviews")


def daily_dir(root: Path | None = None) -> Path:
    return (root or default_test_root()) / "daily"


def build_test_registry(store: IntegrationStore, root: Path | None = None) -> ActivityRegistry:
    """활동 원본 세션 파일도 data/test_mode/ 아래로 보내는 레지스트리."""
    from core.integration.bootstrap import build_registry

    root = root or default_test_root()
    return build_registry(
        store=store,
        dictation={"sessions_dir": root / "activity_sessions" / "dictation"},
        recall_answer={"sessions_dir": root / "activity_sessions" / "recall_answer"},
        cheonggi_baekgi={"sessions_dir": root / "activity_sessions" / "cheonggi_baekgi"},
        voice_response={"sessions_dir": root / "activity_sessions" / "voice_reaction"},
    )


def record_label(test_mode: bool, partial: bool) -> str:
    if not test_mode:
        return ""
    return RECORD_LABEL if partial else FULL_RECORD_LABEL
