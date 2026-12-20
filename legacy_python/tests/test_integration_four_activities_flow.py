"""8~9단계 마무리 확인: 4개 활동을 하루 3개씩 돌리는 DailyFlow와, 상담가 화면에서 새 탭 두 개가 열리는지.

test_..._with_stub_runners: 지시키 누르기·목소리 반응하기만 실제 어댑터(가짜 재생기·시계), 나머지는 가짜 러너.
test_..._with_all_real_adapters: 네 활동 모두 실제 어댑터(가짜 STT·TTS·재생기·시계).
"""
from datetime import date, datetime

import pytest
from PyQt5.QtWidgets import QApplication, QTableWidget, QWidget

from cheonggi_baekgi_helpers import FakePlayback, FakeTime, make_manifest, run_full_session
from core.integration.adapters.cheonggi_baekgi import CheonggiBaekgiRunner
from core.integration.bootstrap import build_registry, build_report_service
from core.integration.contracts import ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.services import build_services
from core.integration.storage import IntegrationStore
from ui.counselor.main_window import CounselorMainWindow
from ui.daily_flow import daily_flow_controller as dfc
from ui.daily_flow.daily_flow_controller import DailyFlowController
from integration_helpers import install_fake_dictation
from test_integration_recall_adapter import _correct, _wire_responder
from voice_response_helpers import drive, make_runner
from flow_helpers import login_and_start, FakeSpeech, finish_flow, start_host, wait_until

_APP = QApplication.instance() or QApplication([])


class FakeTTS:
    def __init__(self):
        self.spoken = []

    def speak(self, text):
        self.spoken.append(text)


class StubRunner(ActivityRunner):
    def __init__(self, plan):
        super().__init__(plan)
        self._widget = QWidget()
        self.result = None

    def widget(self):
        return self._widget

    def _do_start(self):
        pass

    def complete(self):
        plan = self.plan
        self.result = ActivitySessionResult(
            plan.activity_id, f"S_{plan.activity_id}", plan.day_session_id, plan.user_id, "completed", plan.block_count,
            plan.block_count, "2026-10-08T10:00:00", "2026-10-08T10:05:00", 300.0, 70.0, "test", QualitySummary(),
            None, None, {}, "t-1")
        self.emit_finished(self.result)


@pytest.fixture(autouse=True)
def stub_persistence(monkeypatch):
    monkeypatch.setattr(dfc, "save_daily_summary", lambda *a, **k: None)
    monkeypatch.setattr("core.daily.daily_aggregates.list_daily_summaries_for_user", lambda user_id: [])


def _drive_current(controller, hardware, kind):
    runner = controller._runner
    activity_id = runner.plan.activity_id
    if kind != "stub" or activity_id in ("cheonggi_baekgi", "voice_response"):
        start_host(controller)  # 시작하기 -> 안내문(시스템 음성) -> 활동 시작
    if activity_id == "cheonggi_baekgi":
        window, ft, pb = hardware[runner]
        run_full_session(window, ft, pb)
    elif activity_id == "voice_response":
        drive(runner, runner.widget())
    elif kind == "real" and activity_id == "dictation":
        runner.widget().flow_begin()  # 가짜 run_trial이 호출 스레드에서 동기 실행된다(이미 시작됐으면 그대로)
    elif kind == "real" and activity_id == "recall_answer":
        wait_until(lambda: runner.result is not None, 20)  # 시작하기로 켜진 진짜 스레드가 factory에서 연결해 둔 가짜 입력으로 끝까지 간다
    else:
        runner.complete()
    QApplication.processEvents()
    assert runner.result is not None and runner.result.status == "completed", activity_id
    assert controller.stack.currentWidget() is controller.participation_screen  # 활동 직후에는 흥미도 평가(점수 화면 없음)
    controller.participation_screen.submitted.emit(4)
    return activity_id


SIM = {"day": 8}


def sim_now():
    """시뮬레이션 중인 날짜(2026-10-SIM[day])에 현재 시각을 붙인다. 어댑터가 저장하는 날짜를 계획 날짜와 맞추기 위한 것."""
    return datetime.combine(date(2026, 10, SIM["day"]), datetime.now().time())


def _hardware_factories(tmp_path, monkeypatch, store, hardware):
    def cheonggi_factory(plan, services):
        ft, pb = FakeTime(), FakePlayback()
        runner = CheonggiBaekgiRunner(
            plan, services, store=store, now=sim_now,
            window_kwargs=dict(manifest=make_manifest(), playback=pb, scheduler=ft, clock=ft, seed=7,
                               sessions_dir=tmp_path / f"cb_{plan.day_session_id}",
                               output_device_info={"name": "Test Speaker", "bluetooth_guess": False}))
        hardware[runner] = (runner.widget(), ft, pb)
        return runner

    def voice_factory(plan, services):
        runner, *_ = make_runner(tmp_path / f"vr_{plan.day_session_id}", monkeypatch, plan=plan, store=store, now=sim_now,
                                 services=services)
        return runner

    return cheonggi_factory, voice_factory


def _run_two_days(tmp_path, monkeypatch, store, registry, hardware, kind, stt):
    performed = []
    for day in (8, 9):
        SIM["day"] = day
        tts = FakeTTS()
        speech = FakeSpeech()
        controller = DailyFlowController(tts, stt, registry=registry, services=build_services(tts=tts, stt=stt, speech=speech),
                                         integration_store=store, today=lambda d=day: date(2026, 10, d), speech=speech)
        login_and_start(controller, "u1")
        ids = [e[0] for e in controller.entries]
        assert len(ids) == 3 and len(set(ids)) == 3  # 하루 3개, 중복 없음
        done = []
        for _ in ids:
            done.append(_drive_current(controller, hardware, kind))
        assert done == ids
        controller.evaluation_screen.submitted.emit("총평")
        assert controller.stack.currentWidget() is controller.results_ready_screen  # 결과 확인하기를 누르기 전에는 결과가 없다
        controller.results_ready_screen.confirmed.emit()
        assert controller.stack.currentWidget() is controller.result_screen
        screen = controller.result_screen
        assert len(screen.cards) == 3 and [n for n, _t in screen.cards] == [controller._display_names()[a] for a in ids]
        for step, activity_id in enumerate(ids):  # result_panel이 있는 활동(기억하고 답변하기, 지시키 누르기, 목소리 반응하기)은 자기 결과 표가 카드와 함께 나온다
            has_table = bool(screen.findChildren(QTableWidget))
            assert has_table == (activity_id in ("cheonggi_baekgi", "voice_response") or (kind == "real" and activity_id == "recall_answer")), (activity_id, has_table)
            if step < 2:
                screen.next_button.click()
        performed.append(done)
        controller.close()
    assert {a for day in performed for a in day} == {"dictation", "recall_answer", "cheonggi_baekgi", "voice_response"}
    return performed


def _open_tabs(store, names):
    service = build_report_service(build_registry(store=store), store)
    for activity_id, tab_name in names:
        win = CounselorMainWindow("u1", None, service=service, activity_id=activity_id)
        try:
            assert win.tab_buttons[activity_id].text() == tab_name and win.tab_buttons[activity_id].isEnabled()
            assert win.activity_id == activity_id and win.ctx.trials  # 탭이 열리고 저장된 세션이 보인다
            for index in range(win.stack.count()):
                win.stack.setCurrentIndex(index)
                _APP.processEvents()
        finally:
            win.close()


def test_four_activities_run_three_per_day_and_both_new_counselor_tabs_open(tmp_path, monkeypatch):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    hardware = {}
    cheonggi_factory, voice_factory = _hardware_factories(tmp_path, monkeypatch, store, hardware)
    registry = ActivityRegistry()
    full = build_registry(store=store)
    for activity_id in ("dictation", "recall_answer"):
        registry.register(build_manifest(activity_id), lambda plan, services: StubRunner(plan))
    registry.register(full.get("cheonggi_baekgi").manifest, cheonggi_factory, full.get("cheonggi_baekgi").report_adapter)
    registry.register(full.get("voice_response").manifest, voice_factory, full.get("voice_response").report_adapter)
    registry.register(build_manifest("song_word"))

    _run_two_days(tmp_path, monkeypatch, store, registry, hardware, "stub", None)
    _open_tabs(store, (("cheonggi_baekgi", "지시키 누르기"), ("voice_response", "목소리 반응하기")))


def real_environment(tmp_path, monkeypatch):
    """네 활동 모두 실제 어댑터(가짜 STT·TTS·재생기·시계). (store, registry, hardware, calls)."""
    monkeypatch.setattr("winsound.Beep", lambda frequency, duration: None)
    calls, sessions = install_fake_dictation(monkeypatch, tmp_path)
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    hardware = {}
    cheonggi_factory, voice_factory = _hardware_factories(tmp_path, monkeypatch, store, hardware)
    full = build_registry(store=store, dictation={"sessions_dir": sessions, "now": sim_now},
                          recall_answer={"sessions_dir": tmp_path / "recall_sessions", "now": sim_now})

    def recall_factory(plan, services):
        runner = full.get("recall_answer").runner_factory(plan, services)
        _wire_responder(runner, lambda i, q: _correct(q))
        return runner

    registry = ActivityRegistry()
    registry.register(full.get("dictation").manifest, full.get("dictation").runner_factory, full.get("dictation").report_adapter)
    registry.register(full.get("recall_answer").manifest, recall_factory, full.get("recall_answer").report_adapter)
    registry.register(full.get("cheonggi_baekgi").manifest, cheonggi_factory, full.get("cheonggi_baekgi").report_adapter)
    registry.register(full.get("voice_response").manifest, voice_factory, full.get("voice_response").report_adapter)
    registry.register(build_manifest("song_word"))
    return store, registry, hardware, calls


def test_four_activities_run_three_per_day_with_all_real_adapters(tmp_path, monkeypatch):
    store, registry, hardware, calls = real_environment(tmp_path, monkeypatch)
    performed = _run_two_days(tmp_path, monkeypatch, store, registry, hardware, "real", object())

    # 네 활동의 실제 결과가 활동별 폴더에 저장됐다
    saved = {p.parent.parent.name for p in (tmp_path / "data").rglob("result.json")} | {
        p.parent.name.split("-")[0] for p in (tmp_path / "data").rglob("result.json")}
    assert {"dictation", "recall_answer", "cheonggi_baekgi", "voice_response"} <= saved
    assert len(calls["run_trial"]) >= 6 and sum(len(day) for day in performed) == 6
    _open_tabs(store, (("dictation", "받아 말하기"), ("recall_answer", "기억하고 답변하기"),
                       ("cheonggi_baekgi", "지시키 누르기"), ("voice_response", "목소리 반응하기")))
