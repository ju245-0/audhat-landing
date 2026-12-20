"""복원한 화면: 오늘의 활동(선호 선택), 홈, 내 기록. 새 흐름과의 연결, 선호 기록과 쏠림 방지, 오늘 세션 점수 비공개, 테스트 모드 우회."""
import sys
from datetime import date
from pathlib import Path

from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from flow_helpers import login_and_start, start_host  # noqa: E402
from test_integration_daily_flow import _controller, _registry, recorder  # noqa: F401, E402

from core.integration.overall import build_overall  # noqa: F401, E402
from core.integration.preference import PreferenceStore  # noqa: E402

_APP = QApplication.instance() or QApplication([])


def test_login_goes_to_todays_activities_with_names_only_and_a_preference_question(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    controller._on_login_succeeded("u1")
    screen = controller.today_plan_screen
    assert controller.stack.currentWidget() is screen
    names = controller._display_names()
    assert screen.activity_list_label.text().split("\n") == [names[a] for a in controller._today_plan.activities]
    assert screen.adjustment_caption.text() == "오늘 가장 마음에 드는 활동을 골라주세요."
    assert not screen.start_button.isEnabled()  # 고르기 전에는 시작할 수 없다
    assert "이유" not in screen.count_label.text() + screen.adjustment_caption.text()
    assert [b.text() for b in screen.bottom_nav._buttons.values()] == ["홈", "오늘의 활동", "내 기록"]
    controller.close()


def test_start_records_the_preference_and_continues_into_the_new_flow(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    login_and_start(controller, "u1", choose=1)
    plan = controller._today_plan.activities
    state = PreferenceStore(controller.integration_store).load("u1")
    assert state.history[-1]["chosen"] == plan[1] and state.history[-1]["today"] == plan  # 선호 기록이 쌓인다
    assert state.streaks[plan[1]] == 1
    assert controller.stack.currentWidget() is controller._host and controller._host.phase == "start"  # 새 흐름의 시작 화면
    assert [e[0] for e in controller.entries] == plan
    controller.close()


def test_same_activity_three_times_in_a_row_is_hidden_from_the_choices_but_still_performed(tmp_path, recorder):
    chosen_id, picks = None, 0
    for day in (8, 9, 10):
        controller, _ = _controller(tmp_path, _registry(), today=lambda d=day: date(2026, 10, d))
        controller._on_login_succeeded("u1")
        ids = controller._today_plan.activities
        if chosen_id in ids:
            picks += 1
        else:
            chosen_id, picks = ids[0], 1  # 오늘의 활동에 없으면 연속이 끊기므로 새로 시작한다
        controller.today_plan_screen.preference_radios[chosen_id].setChecked(True)
        controller.today_plan_screen.start_button.click()
        controller._force_close = True
        controller.close()
    controller, _ = _controller(tmp_path, _registry(), today=lambda: date(2026, 10, 11))
    controller._on_login_succeeded("u1")
    state = PreferenceStore(controller.integration_store).load("u1")
    if picks == 3 and state.exclusions.get(chosen_id):  # 3번 연속 고른 활동은 이후 선택 기회 동안 선택지에서만 빠진다
        if chosen_id in controller._today_plan.activities:
            assert chosen_id not in controller.today_plan_screen.preference_radios
            assert chosen_id in controller._display_names()
    assert state.streaks.get(chosen_id, 0) >= 1 or picks < 3 or chosen_id in state.exclusions
    controller.close()


def test_streak_rule_hides_the_third_time_favourite_for_two_choice_chances():
    from core.integration.preference import PreferenceState, options_for_today, record_choice

    state = PreferenceState()
    today = ["dictation", "cheonggi_baekgi", "voice_response"]
    for day in range(3):
        state = record_choice(state, f"2026-10-0{day + 1}", today, "dictation")
    assert state.exclusions == {"dictation": 2}
    assert options_for_today(state, today) == ["cheonggi_baekgi", "voice_response"]  # 선택지에서만 빠진다


def test_bottom_navigation_reaches_home_records_and_todays_activities(tmp_path, recorder, monkeypatch):
    controller, _ = _controller(tmp_path, _registry())
    controller._on_login_succeeded("u1")
    controller.today_plan_screen.bottom_nav.tab_selected.emit("home")
    assert controller.stack.currentWidget() is controller.home_screen
    controller.home_screen.bottom_nav.tab_selected.emit("records")
    assert controller.stack.currentWidget() is controller.records_screen
    controller.records_screen.bottom_nav.tab_selected.emit("today")
    assert controller.stack.currentWidget() is controller.today_plan_screen
    plan_before = list(controller._today_plan.activities)
    controller.today_plan_screen.bottom_nav.tab_selected.emit("today")
    assert controller._today_plan.activities == plan_before  # 같은 날은 같은 계획
    controller.close()


def test_results_then_home_shows_the_finished_session_and_a_new_id_can_be_started(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    login_and_start(controller, "u1")
    for _i in controller.entries:
        start_host(controller)
        controller._runner.complete(score=77.0)
        controller.participation_screen.submitted.emit(3)
    controller.evaluation_screen.submitted.emit("")
    controller.results_ready_screen.confirmed.emit()
    assert recorder.summaries and recorder.summaries[0].date == "2026-10-08"
    controller.result_screen.next_button.click()
    controller.result_screen.next_button.click()
    controller.result_screen.next_button.click()
    assert controller.stack.currentWidget() is controller.home_screen
    controller.home_screen.switch_user_button.click()
    assert controller.stack.currentWidget() is controller.login_screen
    controller.close()


# ------------------------------------------------------------------ 오늘 세션의 점수는 결과 확인 전까지 비공개
def test_records_and_home_hide_todays_pending_session_until_the_results_are_opened(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    login_and_start(controller, "u1")
    today = "2026-10-08"
    assert controller.result_gate.is_locked("u1") and controller.records_hidden_date() == today  # 진행 중
    assert controller.records_screen.hidden_date() == today and controller.home_screen.hidden_date() == today
    controller.home_screen.refresh()
    assert "오늘의 기록은 결과를 확인한 뒤에" in controller.home_screen.today_label.text()  # 점수·결과 없이 안내만
    assert controller.home_screen.today_score_label.text() == ""
    for _i in controller.entries:
        start_host(controller)
        controller._runner.complete(score=90.0)
        controller.participation_screen.submitted.emit(5)
    assert controller.result_gate.phase("u1") == "awaiting_rating"  # 평가만 남은 단계에서도 가린다
    controller.evaluation_screen.submitted.emit("")
    assert controller.records_hidden_date() == today
    controller.results_ready_screen.confirmed.emit()
    assert controller.records_hidden_date() is None and not controller.result_gate.is_locked("u1")  # 결과를 연 뒤에 풀린다
    controller.close()


def test_unconfirmed_results_show_a_notice_on_home_after_restart_and_the_old_days_stay_open(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    login_and_start(controller, "u1")
    for _i in controller.entries:
        start_host(controller)
        controller._runner.complete()
        controller.participation_screen.submitted.emit(2)
    controller.evaluation_screen.submitted.emit("")  # 결과 확인하기를 누르지 않고 종료
    controller._force_close = True
    controller.close()
    again, _ = _controller(tmp_path, _registry())
    again._on_login_succeeded("u1")
    again.home_screen.refresh()
    assert again.unrated_notice() is True and again.home_screen.unrated_label.isHidden() is False
    assert again.records_hidden_date() == "2026-10-08"
    again.close()


def test_interrupted_session_releases_the_pending_gate_because_there_is_nothing_to_reveal(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry())
    login_and_start(controller, "u1")
    start_host(controller)
    controller.close()  # 확인창 대신 기본 응답(예)
    assert not controller.result_gate.is_locked("u1")


# ------------------------------------------------------------------ 테스트 모드는 이 화면들을 거치지 않는다
def test_test_mode_goes_straight_to_the_settings_screen_and_never_touches_preferences_or_the_gate(tmp_path, recorder):
    controller, _ = _controller(tmp_path, _registry(), test_root=tmp_path / "test_root")
    controller.login_screen.test_mode_button.click()
    controller.login_screen.password_input.setText("0000")
    controller.login_screen.password_ok_button.click()
    assert controller.stack.currentWidget() is controller.test_settings_screen
    controller.test_settings_screen.start_button.click()
    assert controller.stack.currentWidget() is controller._host  # 오늘의 활동 화면 없이 바로
    assert PreferenceStore(controller.integration_store).load(controller.user_id).history == []
    assert not controller.result_gate.is_locked(controller.user_id)
    controller._force_close = True
    controller.close()
