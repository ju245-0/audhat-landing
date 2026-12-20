"""결과 공개: 모든 활동과 오늘의 활동 평가를 마친 뒤 "결과 확인하기"를 눌러야 결과 카드가 활동별로 한 장씩 열린다.
(ResultGate 클래스는 화면 잠금에는 더 이상 쓰이지 않지만, 상태 파일 동작은 그대로 유지돼 있다.)"""
import pytest
from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QLabel

from core.integration.result_gate import AWAITING_RATING, IN_PROGRESS, ResultGate
from core.integration.storage import IntegrationStore
from flow_helpers import login_and_start, start_host
from test_integration_daily_flow import FakeRunner, _controller, _login_and_start, recorder  # noqa: F401


def _store(tmp_path):
    return IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")


def test_gate_is_persisted_with_date_and_phase_and_only_the_matching_session_releases_it(tmp_path):
    gate = ResultGate(_store(tmp_path))
    assert not gate.is_locked("u1") and gate.pending_date("u1") is None and gate.phase("u1") is None
    gate.begin("u1", "S1", "2026-10-08")
    reopened = ResultGate(_store(tmp_path))  # 앱을 다시 켜도 유지
    assert reopened.is_locked("u1") and reopened.pending_date("u1") == "2026-10-08" and reopened.phase("u1") == IN_PROGRESS
    assert not gate.mark_ended("u1", "OTHER") and gate.phase("u1") == IN_PROGRESS
    assert gate.mark_ended("u1", "S1") and ResultGate(_store(tmp_path)).phase("u1") == AWAITING_RATING
    assert not gate.release("u1", "OTHER") and gate.is_locked("u1")
    assert gate.release("u1", "S1") and not gate.is_locked("u1") and not ResultGate(_store(tmp_path)).is_locked("u1")
    assert not gate.release("u1", "S1")  # 이미 풀렸다


class PanelRunner(FakeRunner):
    """result_panel()이 있는 활동(지시키 누르기 trial 표 같은 것)."""

    def result_panel(self):
        return QLabel(f"PANEL:{self.plan.activity_id}")


def _registry_with_panel(panel_activity):
    from core.integration.manifests import build_manifest
    from core.integration.registry import ActivityRegistry

    FakeRunner.log = []
    registry = ActivityRegistry()
    for activity_id in ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response"):
        cls = PanelRunner if activity_id == panel_activity else FakeRunner
        registry.register(build_manifest(activity_id), lambda plan, services, c=cls: c(plan, services))
    registry.register(build_manifest("song_word"))
    return registry


def test_cards_are_revealed_one_by_one_only_after_pressing_show_results(tmp_path, recorder):
    registry = _registry_with_panel("cheonggi_baekgi")
    controller, _tts = _controller(tmp_path, registry)
    login_and_start(controller, "u1")
    ids = [e[0] for e in controller.entries]
    if "cheonggi_baekgi" not in ids:
        controller.close()
        pytest.skip("오늘의 3개에 지시키 누르기가 없는 날짜")
    scores = {ids[0]: 81.6, ids[1]: None, ids[2]: 40.2}
    for activity_id in ids:
        start_host(controller)
        controller._runner.complete(score=scores[activity_id])
        assert controller.stack.currentWidget() is controller.participation_screen  # 활동 사이에는 점수가 보이지 않는다
        controller.participation_screen.submitted.emit(3)
    controller.evaluation_screen.submitted.emit("")
    assert controller.stack.currentWidget() is controller.results_ready_screen
    assert controller.result_screen.cards == []  # 아직 아무 결과도 그려지지 않았다
    controller.results_ready_screen.confirmed.emit()

    screen = controller.result_screen
    names = controller._display_names()
    expected = [(names[ids[0]], "82%"), (names[ids[1]], "완료"), (names[ids[2]], "40%")]
    assert screen.cards == expected  # 정수 %, 점수가 없으면 "완료", 실행 순서
    seen = []
    for step in range(3):
        seen.append(screen.score_label.text())
        panels = screen.findChildren(QLabel, options=Qt.FindChildrenRecursively)
        shown = [p.text() for p in panels if p.text().startswith("PANEL:")]
        assert (shown == ["PANEL:cheonggi_baekgi"]) == ("cheonggi_baekgi" == ids[step]), (step, shown)
        if step < 2:
            screen.next_button.click()
    assert seen == [f"{n}: {t}" for n, t in expected]
    assert not any("종합" in t or "평균" in t or "합계" in t for t in seen)
    screen.next_button.click()  # 마지막 카드의 "확인"
    assert controller.stack.currentWidget() is controller.home_screen  # 결과를 다 본 뒤에는 홈
    controller.close()
