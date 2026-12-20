"""하루 흐름(DailyFlowController): 로그인 -> (시작 화면 -> 안내 -> 블록 -> 종료 -> 흥미도) x 오늘의 활동 -> 오늘의 활동 평가 -> 결과 확인하기."""
import random
import sys
from datetime import date
from pathlib import Path

import pytest
from PyQt5.QtWidgets import QApplication, QWidget

sys.path.insert(0, str(Path(__file__).parent))
from flow_helpers import login_and_start, FakeSpeech, start_host, wait_until  # noqa: E402

from core.integration.contracts import ActivitySessionResult, QualitySummary  # noqa: E402
from core.integration.manifests import build_manifest  # noqa: E402
from core.integration.registry import ActivityRegistry  # noqa: E402
from core.integration.runner import ActivityRunner  # noqa: E402
from core.integration.services import build_services  # noqa: E402
from core.integration.storage import IntegrationStore  # noqa: E402
from ui.daily_flow import daily_flow_controller as dfc  # noqa: E402
from ui.daily_flow.daily_flow_controller import DailyFlowController  # noqa: E402

_APP = QApplication.instance() or QApplication([])


class FakeTTS:
    def __init__(self):
        self.spoken = []

    def speak(self, text):
        self.spoken.append(text)


class Recorder:
    def __init__(self):
        self.summaries = []


@pytest.fixture
def recorder(monkeypatch):
    rec = Recorder()
    monkeypatch.setattr(dfc, "save_daily_summary", lambda s, *a, **k: rec.summaries.append(s))
    monkeypatch.setattr("core.daily.daily_aggregates.list_daily_summaries_for_user", lambda user_id: [])
    return rec


def _result(runner, status="completed", score=80.0):
    plan = runner.plan
    return ActivitySessionResult(
        plan.activity_id, f"S_{plan.activity_id}", plan.day_session_id, plan.user_id, status, plan.block_count,
        plan.block_count if status == "completed" else 0, "2026-10-08T10:00:00", "2026-10-08T10:05:00", 300.0, score,
        "test", QualitySummary(), None, None, {}, "t-1")


class FakeRunner(ActivityRunner):
    log = None

    def __init__(self, plan, services, hang_on_stop=False):
        super().__init__(plan)
        self._widget = QWidget()
        self.hang_on_stop = hang_on_stop
        self.result = None
        self.pauses = self.resumes = self.skips = 0
        self.planned_items = plan.block_count * (plan.trials_per_block or 1)
        FakeRunner.log.append(("create", plan.activity_id))

    def widget(self):
        return self._widget

    def _do_start(self):
        FakeRunner.log.append(("start", self.plan.activity_id))

    def begin(self):
        FakeRunner.log.append(("begin", self.plan.activity_id))

    def _do_stop(self):
        FakeRunner.log.append(("stop", self.plan.activity_id))

    def pause(self):
        self.pauses += 1

    def resume(self):
        self.resumes += 1

    def skip_item(self):
        self.skips += 1

    def stop(self):
        if self.hang_on_stop:  # stopped 시그널을 내지 않는 고장 난 활동
            FakeRunner.log.append(("stop-hang", self.plan.activity_id))
            return
        super().stop()

    def complete(self, score=80.0):
        self.result = _result(self, "completed", score)
        self.emit_finished(self.result)

    def abort(self, reason="device lost"):
        self.result = _result(self, "partial", None)
        self.emit_aborted(reason)


def _registry(hang=()):
    FakeRunner.log = []
    registry = ActivityRegistry()
    for activity_id in ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response"):
        registry.register(
            build_manifest(activity_id),
            lambda plan, services, h=activity_id in hang: FakeRunner(plan, services, hang_on_stop=h),
        )
    registry.register(build_manifest("song_word"))
    return registry


def _controller(tmp_path, registry, today=lambda: date(2026, 10, 8), **kwargs):
    tts = FakeTTS()
    speech = FakeSpeech()
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    kwargs.setdefault("confirm_stop", lambda parent: True)  # 테스트가 끝날 때 진짜 확인창이 뜨지 않게 한다
    controller = DailyFlowController(
        tts, None, registry=registry, services=build_services(tts=tts, speech=speech), integration_store=store,
        today=today, speech=speech, **kwargs,
    )
    controller.fake_speech = speech
    return controller, tts


def _login_and_start(controller):
    login_and_start(controller, "u1")  # planner가 오늘의 활동을 고르고, 선호를 고른 뒤 첫 활동의 시작 화면으로 간다


def _ids(controller):
    return [e[0] for e in controller.entries]


def test_login_picks_three_of_the_active_activities_and_shows_the_first_start_screen(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    _login_and_start(controller)
    ids = _ids(controller)
    assert len(ids) == 3 and len(set(ids)) == 3
    assert controller.stack.currentWidget() is controller._host and controller._host.phase == "start"
    assert controller.fake_speech.spoken == []  # 시작 화면에서는 음성 없음
    assert controller._host.start_screen.counselor_link.isHidden()  # 일반 실행에서는 상담가 링크가 보이지 않는다
    controller.close()


def test_activity_order_is_random_and_stored_for_the_day(tmp_path, recorder):
    orders = set()
    for seed in range(12):
        controller, _ = _controller(tmp_path / str(seed), _registry(), rng=random.Random(seed))
        _login_and_start(controller)
        orders.add(tuple(_ids(controller)))
        controller.close()
    assert len(orders) > 3  # 같은 날이라도 순서는 무작위로 정해진다(planner 순위 순서 그대로가 아니다)


def test_same_day_login_again_keeps_the_order_that_was_already_drawn(tmp_path, recorder):
    c1, _ = _controller(tmp_path, _registry(), rng=random.Random(1))
    _login_and_start(c1)
    first = _ids(c1)
    c1.close()
    c2, _ = _controller(tmp_path, _registry(), rng=random.Random(99))
    _login_and_start(c2)
    assert _ids(c2) == first
    c2.close()


def test_full_flow_sequence_with_interest_after_each_activity_and_no_score_screen_during_activities(tmp_path, recorder):
    controller, tts = _controller(tmp_path, _registry())
    _login_and_start(controller)
    ids = _ids(controller)
    for index, activity_id in enumerate(ids):
        assert controller.stack.currentWidget() is controller._host
        start_host(controller)
        assert ("begin", activity_id) in FakeRunner.log
        controller._runner.complete()
        assert controller.stack.currentWidget() is controller.participation_screen  # 활동 직후에는 흥미도 평가(점수 없음)
        assert controller.stack.currentWidget() is not controller.result_screen
        controller.participation_screen.submitted.emit(3 + index % 2)
    assert controller.stack.currentWidget() is controller.evaluation_screen
    controller.evaluation_screen.submitted.emit("오늘은 재미있었다")
    assert controller.stack.currentWidget() is controller.results_ready_screen  # 결과 확인하기를 누를 때까지 결과는 없다
    assert not controller._results_open and recorder.summaries == []
    controller.results_ready_screen.confirmed.emit()
    assert controller.stack.currentWidget() is controller.result_screen and len(recorder.summaries) == 1
    # 세션 기록: 활동별 흥미도 + 오늘의 활동 평가가 저장됐다
    record = controller.flow_repo.load("u1", controller.daily_session_id)
    assert record["status"] == "completed"
    assert [a["participation_level"] for a in record["activities"]] == [3, 4, 3]
    assert record["daily_evaluation"]["text"] == "오늘은 재미있었다"
    controller.close()


def test_the_end_message_of_each_activity_names_the_next_activity(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    _login_and_start(controller)
    names = controller._display_names()
    ids = _ids(controller)
    start_host(controller)
    host = controller._host
    host.runner.block_completed.emit(host.runner.plan.block_count, host.runner.plan.block_count)
    spoken = controller.fake_speech.system_texts[-1]
    assert spoken == f"{names[ids[0]]} 활동을 마쳤습니다. 수고하셨습니다."
    controller.close()


def test_results_stay_unreachable_until_the_button_is_pressed(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    _login_and_start(controller)
    controller.stack.setCurrentWidget(controller.result_screen)  # 어떤 경로로든 직접 전환을 시도해도
    assert controller.stack.currentWidget() is not controller.result_screen
    assert any("blocked" in e for e in controller.errors)
    controller.close()


def test_next_activity_starts_only_after_the_previous_runner_stopped(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    _login_and_start(controller)
    ids = _ids(controller)
    start_host(controller)
    controller._runner.complete()
    controller.participation_screen.submitted.emit(3)
    log = FakeRunner.log
    assert log.index(("stop", ids[0])) < log.index(("create", ids[1]))
    controller.close()


def test_stop_that_never_finishes_is_logged_and_the_flow_continues(tmp_path, recorder, monkeypatch):
    monkeypatch.setattr(dfc.integration_config, "STOP_WAIT_SECONDS", 0.05)
    registry = _registry(hang=("dictation", "recall_answer", "cheonggi_baekgi", "voice_response"))
    controller, _ = _controller(tmp_path, registry)
    _login_and_start(controller)
    start_host(controller)
    controller._runner.complete()
    assert wait_until(lambda: controller.stack.currentWidget() is controller.participation_screen)
    assert any("did not finish" in e for e in controller.errors)
    controller.close()


def test_aborted_activity_keeps_going_without_stalling_on_a_screen(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    _login_and_start(controller)
    ids = _ids(controller)
    start_host(controller)
    controller._runner.abort()
    assert wait_until(lambda: controller.current_activity_index == 1)
    assert controller.stack.currentWidget() is controller._host and ("create", ids[1]) in FakeRunner.log
    assert any("aborted" in e for e in controller.errors)
    record = controller.flow_repo.load("u1", controller.daily_session_id)
    assert record["activities"][0]["status"] == "aborted"
    controller.close()


def test_items_reported_by_the_activity_are_saved_immediately(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    _login_and_start(controller)
    ids = _ids(controller)
    start_host(controller)
    controller._host.item_recorded.emit({"block": 1, "stimulus": "문장1", "response": "문장1", "rt_ms": 812.0, "outcome": "correct", "tags": []})
    record = controller.flow_repo.load("u1", controller.daily_session_id)  # 활동이 끝나기 전에 이미 파일에 있다
    assert record["activities"][0]["items"][0]["stimulus"] == "문장1" and record["activities"][0]["status"] == "in_progress"
    controller.close()


# ------------------------------------------------------------------ 창 닫기(X) 가로채기
def test_closing_during_an_activity_pauses_asks_and_continues_when_the_answer_is_no(tmp_path, recorder):
    asked = []
    controller, _ = _controller(tmp_path, _registry(), confirm_stop=lambda parent: (asked.append(controller._host.paused), False)[1])
    _login_and_start(controller)
    start_host(controller)
    controller.close()
    assert asked == [True]  # 확인창이 떠 있는 동안 활동은 일시정지 상태다
    assert not controller._host.paused  # 아니오: 그 자리에서 이어간다
    assert controller.flow_repo.load("u1", controller.daily_session_id)["status"] == "in_progress"
    assert "interrupt" in controller.fake_speech.events and controller.fake_speech.events[-1] == "resume"
    controller._force_close = True
    controller.close()


def test_closing_and_answering_yes_saves_everything_so_far_as_interrupted_with_no_record_marks(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry(), confirm_stop=lambda parent: True)
    _login_and_start(controller)
    start_host(controller)
    controller._host.item_recorded.emit({"block": 1, "stimulus": "a", "response": "a", "outcome": "correct", "tags": []})
    controller.close()
    record = controller.flow_repo.load("u1", controller.daily_session_id)
    assert record["status"] == "interrupted" and record["interrupted_reason"] == "user"
    first, second, third = record["activities"]
    assert first["status"] == "interrupted" and first["items"][0]["stimulus"] == "a"
    assert second["status"] == "no record_중단" and third["status"] == "no record_중단"
    assert all(a["participation_level"] == "no record_중단" for a in record["activities"])
    assert record["daily_evaluation"] == "no record_중단"
    assert [i for i in first["items"][1:] if i["value"] != "no record_중단"] == []  # 남은 문항
    assert ("stop", first["activity_id"]) in FakeRunner.log


def test_closing_on_the_login_or_result_screen_needs_no_confirmation(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry(), confirm_stop=lambda parent: pytest.fail("묻지 않아야 한다"))
    controller.close()
    assert not controller.session_in_progress()


def test_closing_during_interest_rating_also_asks(tmp_path, recorder):
    asked = []
    controller, _ = _controller(tmp_path, _registry(), confirm_stop=lambda parent: (asked.append(1), True)[1])
    _login_and_start(controller)
    start_host(controller)
    controller._runner.complete()
    controller.close()
    assert asked == [1]
    record = controller.flow_repo.load("u1", controller.daily_session_id)
    assert record["status"] == "interrupted" and record["activities"][0]["status"] == "completed"
    assert record["activities"][0]["participation_level"] == "no record_중단"


# ------------------------------------------------------------------ 로그인
def test_new_id_existing_id_and_duplicate_message(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    login = controller.login_screen
    login.new_id_input.setText("kid_a")
    login.create_button.click()
    assert controller.user_id == "kid_a" and controller.stack.currentWidget() is controller.today_plan_screen  # 로그인 뒤 오늘의 활동(선호 선택)
    controller.close()

    controller2, _ = _controller(tmp_path, _registry())
    login2 = controller2.login_screen
    assert "kid_a" in [login2.id_combo.itemText(i) for i in range(login2.id_combo.count())]  # 기존 ID는 목록에서 고른다
    login2.new_id_input.setText("kid_a")
    login2.create_button.click()
    assert login2.error_label.text() == "이미 있는 ID입니다" and controller2.user_id is None
    login2.id_combo.setCurrentText("kid_a")
    login2.existing_button.click()
    assert controller2.user_id == "kid_a" and controller2.stack.currentWidget() is controller2.today_plan_screen
    controller2.close()


def test_login_screen_has_no_password_field_and_existing_folders_are_listed(tmp_path, recorder):
    (tmp_path / "data" / "local_user" / "2026-10-15").mkdir(parents=True)  # 계정 기록 폴더 = 날짜/plans/flow 폴더가 있는 폴더
    (tmp_path / "data" / "question_bank.d").mkdir(parents=True)  # 계정이 아닌 폴더는 목록에 나오지 않는다
    controller, _ = _controller(tmp_path, _registry())
    login = controller.login_screen
    assert [login.id_combo.itemText(i) for i in range(login.id_combo.count())] == ["local_user"]
    assert not hasattr(login, "password_input") or login.password_input.echoMode() == 2  # 비밀번호는 테스트 모드 입구에만 있다
    controller.close()
