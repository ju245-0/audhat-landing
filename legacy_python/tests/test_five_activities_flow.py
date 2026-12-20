"""다섯 활동을 오늘의 활동 · 상담가 화면 · 결과 확인 · 채점 시스템에 모두 연결해 하루 흐름으로 돌린다(실제 어댑터, 가짜 재생기·시계)."""
import time
from datetime import date

import pytest
from PyQt5.QtWidgets import QApplication

from flow_helpers import login_and_start, FakeSpeech, start_host
from core.integration.bootstrap import build_registry, build_report_service
from core.integration.services import build_services
from core.integration.storage import IntegrationStore, ReportRepository
from core.scoring import records
from core.scoring.engine import load_config
from core.scoring.weekly import load_session_evaluations, summarize, week_range
from integration_helpers import install_fake_dictation
from test_integration_four_activities_flow import FakeTTS, SIM, _drive_current, _hardware_factories, sim_now
from test_integration_recall_adapter import _correct, _wire_responder
from test_integration_song_word import FakePlayer, ON_TIME, finish, make_pack_root, run_to_report
from ui.counselor.main_window import CounselorMainWindow
from ui.daily_flow.daily_flow_controller import DailyFlowController

import pytest as _pytest_v1w  # noqa: E402

pytestmark = _pytest_v1w.mark.usefixtures("v1_like_weights")  # v2: 실제 가중치는 전부 0이라, 요소 계산을 검증하는 이 파일은 테스트 전용 0이 아닌 fixture를 쓴다

_APP = QApplication.instance() or QApplication([])
ACTIVITIES = ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word")
CFG = load_config()


def _five_registry(tmp_path, monkeypatch, store):
    from core.integration.adapters.song_word import SongWordRunner

    monkeypatch.setattr("winsound.Beep", lambda frequency, duration: None)
    calls, sessions = install_fake_dictation(monkeypatch, tmp_path)
    hardware = {}
    cheonggi_factory, voice_factory = _hardware_factories(tmp_path, monkeypatch, store, hardware)
    full = build_registry(store=store, dictation={"sessions_dir": sessions, "now": sim_now},
                          recall_answer={"sessions_dir": tmp_path / "recall_sessions", "now": sim_now})
    pack_root = make_pack_root(tmp_path)
    players = {}

    def song_factory(plan, services):
        player = FakePlayer(ON_TIME)
        runner = SongWordRunner(plan, services, store=store, now=sim_now, pack_id="t_pack", pack_root=pack_root,
                                window_kwargs={"grace_ms": 20, "audio_player": player})
        player.window = runner.widget()
        return runner

    def recall_factory(plan, services):
        runner = full.get("recall_answer").runner_factory(plan, services)
        _wire_responder(runner, lambda i, q: _correct(q))
        return runner

    from core.integration.registry import ActivityRegistry

    registry = ActivityRegistry()
    registry.register(full.get("dictation").manifest, full.get("dictation").runner_factory, full.get("dictation").report_adapter)
    registry.register(full.get("recall_answer").manifest, recall_factory, full.get("recall_answer").report_adapter)
    registry.register(full.get("cheonggi_baekgi").manifest, cheonggi_factory, full.get("cheonggi_baekgi").report_adapter)
    registry.register(full.get("voice_response").manifest, voice_factory, full.get("voice_response").report_adapter)
    registry.register(full.get("song_word").manifest, song_factory, full.get("song_word").report_adapter)
    return registry, hardware


def _drive(controller, hardware):
    runner = controller._runner
    if runner.plan.activity_id == "song_word":
        start_host(controller)  # 시작하기 -> 안내문 -> 활동 시작(재생)
        window = runner.widget()
        end = time.time() + 5
        while time.time() < end and window.stack.currentWidget() is not window.report_screen:
            QApplication.processEvents()
            time.sleep(0.005)
        finish(runner, window, "5")
        assert controller.stack.currentWidget() is controller.participation_screen
        controller.participation_screen.submitted.emit(4)
        return "song_word"
    return _drive_current(controller, hardware, "real")


def test_five_activities_are_planned_run_scored_and_shown_end_to_end(tmp_path, monkeypatch):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    registry, hardware = _five_registry(tmp_path, monkeypatch, store)
    assert [m.activity_id for m in registry.list()] == list(ACTIVITIES)  # 다섯 활동이 모두 오늘의 활동 선정 대상
    performed = []
    for day in (8, 9, 10):
        SIM["day"] = day
        tts = FakeTTS()
        speech = FakeSpeech()
        controller = DailyFlowController(tts, object(), registry=registry, services=build_services(tts=tts, stt=object(), speech=speech),
                                         integration_store=store, today=lambda d=day: date(2026, 10, d), speech=speech,
                                         confirm_stop=lambda parent: True)
        login_and_start(controller, "u1")
        ids = [e[0] for e in controller.entries]
        assert len(ids) == 3 and set(ids) <= set(ACTIVITIES)
        done = []
        for _ in ids:
            done.append(_drive(controller, hardware))
            assert controller.stack.currentWidget() is not controller.result_screen  # 활동 사이에는 결과 화면이 나오지 않는다
        controller.evaluation_screen.submitted.emit("오늘 총평")
        controller.results_ready_screen.confirmed.emit()
        screen = controller.result_screen
        assert controller.stack.currentWidget() is screen and len(screen.cards) == 3
        for step in range(3):  # 활동별 카드: 새 채점 체계의 참고 점수(%)와 맞은 횟수
            name, text = screen.cards[step]
            assert text.endswith("%"), (name, text)
            assert screen.detail_label.text() and "참고용 초안" in screen.detail_label.text()
            if step < 2:
                screen.next_button.click()
        performed.append(done)
        controller.close()
    assert {a for day in performed for a in day} == set(ACTIVITIES)  # 사흘 동안 다섯 활동이 모두 나왔다

    repository = ReportRepository(store)
    for activity in ACTIVITIES:  # 채점 기록(원자료 + 자동 분류)이 활동마다 자동으로 저장됐다
        sessions = repository.list_sessions("u1", activity)
        assert sessions, activity
        folder = repository.session_folder("u1", activity, sessions[-1].session_id)
        record = records.load_record(folder)
        assert record and record["config"]["version"] and record["auto"]["results"], activity

    service = build_report_service(build_registry(store=store), store)
    win = CounselorMainWindow("u1", None, service=service, today="2026-10-10", daily_dir=tmp_path / "daily")
    try:
        for activity in ACTIVITIES:  # 상담가 화면에 다섯 탭이 모두 열리고 "채점 결과" 화면이 보인다
            assert win.tab_buttons[activity].isEnabled(), activity
            win.select_activity(activity)
            win.stack.setCurrentIndex(win.stack.count() - 1)
            _APP.processEvents()
            assert win.ctx.activity_id == activity and hasattr(win.stack.currentWidget(), "evaluation")
            assert win.stack.currentWidget().evaluation is not None, activity
        win.tab_buttons["__overall__"].click()
        overall = win.overall_summary
        assert [r.activity_id for r in overall.planner_rows] == list(ACTIVITIES)
        assert sum(q.sessions for q in overall.quality_rows) == 9
        assert overall.scoring["this_week"]["sessions"] == 9 and set(overall.scoring["this_week"]["raw_counts"]) == set(ACTIVITIES)
    finally:
        win.close()
    start, end = week_range(date(2026, 10, 10))
    weekly = summarize(CFG, load_session_evaluations(repository, "u1", start, end, CFG), start, end)
    assert weekly["valid_total"] > 0 and all(isinstance(weekly["elements"][k], dict) for k in ("selective", "sustained", "processing_speed", "working_memory"))


def test_all_five_activity_tabs_open_without_errors_in_normal_and_test_mode_counselor(tmp_path):
    """기록이 없는 활동도 탭이 열리고 "기록 없음"이 보인다. 기록이 있으면 일반/테스트 화면 모두 오류 없이 열린다."""
    from core.integration.bootstrap import build_report_service
    from core.integration.test_mode import build_test_registry

    ids = ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word")
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    for service, test_mode in ((build_report_service(build_registry(store=store), store), False),
                               (build_report_service(build_test_registry(store), store, include_test=True), True)):
        win = CounselorMainWindow("nobody", None, service=service, test_mode=test_mode, daily_dir=tmp_path / "d")
        try:
            for activity in ids:
                assert win.tab_buttons[activity].isEnabled(), activity
                win.tab_buttons[activity].click()
                assert win.activity_id == activity and "기록 없음" in win.stack.currentWidget().text(), activity
        finally:
            win.close()
