"""테스트 모드: 로그인 화면 버튼 + 비밀번호(config), 설정 화면(활동 선택·반복 횟수·순서), 기록 분리, Skip/기록 버튼, 상담가 "테스트 기록" 탭."""
import sys
from pathlib import Path

import pytest
from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from flow_helpers import login_and_start, start_host  # noqa: E402
from test_integration_daily_flow import FakeRunner, _controller, _registry, recorder  # noqa: F401, E402

from core.integration import config as integration_config  # noqa: E402
from core.integration import test_mode as tm  # noqa: E402
from core.store.catalog import SessionCatalog  # noqa: E402

_APP = QApplication.instance() or QApplication([])
ALL = ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word")


def _test_controller(tmp_path, registry=None, **kwargs):
    """테스트 모드로 들어갈 수 있는 컨트롤러. 테스트 저장소는 tmp_path/test_root에 만든다."""
    registry = registry or _full_registry()
    return _controller(tmp_path, registry, test_root=tmp_path / "test_root", **kwargs)


def _full_registry():
    from core.integration.manifests import build_manifest, song_word_manifest

    FakeRunner.log = []
    registry = __import__("core.integration.registry", fromlist=["ActivityRegistry"]).ActivityRegistry()
    for activity_id in ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response"):
        registry.register(build_manifest(activity_id), lambda plan, services: FakeRunner(plan, services))
    registry.register(song_word_manifest(False))  # 오늘의 활동 선정에서는 빠지는 비활성 자리표시
    return registry


def _enter_test_mode(controller, password=None):
    login = controller.login_screen
    login.test_mode_button.click()
    assert not login.password_row.isHidden()
    login.password_input.setText(password if password is not None else str(integration_config.TEST_MODE_PASSWORD))
    login.password_ok_button.click()


# ------------------------------------------------------------------ 진입
def test_default_password_is_0000_and_lives_in_config():
    assert integration_config.TEST_MODE_PASSWORD == "0000"


def test_wrong_password_shows_the_message_and_stays_on_login(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller, "1234")
    assert controller.login_screen.password_error_label.text() == "비밀번호가 올바르지 않습니다"
    assert controller.stack.currentWidget() is controller.login_screen and not controller.test_mode
    controller.close()


def test_correct_password_opens_the_settings_screen_in_test_mode(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    assert controller.test_mode and controller.stack.currentWidget() is controller.test_settings_screen
    assert controller.test_banner.isHidden() is False
    controller.close()


def test_changing_only_the_config_value_changes_the_password(tmp_path, recorder, monkeypatch):
    monkeypatch.setattr(integration_config, "TEST_MODE_PASSWORD", "7777")
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller, "0000")
    assert not controller.test_mode
    _enter_test_mode(controller, "7777")
    assert controller.test_mode
    controller.close()


def test_there_is_no_command_line_or_environment_switch_any_more(monkeypatch):
    monkeypatch.setenv("AUDHAT_TEST_MODE", "1")
    monkeypatch.setattr(sys, "argv", ["x", "--test-mode"])
    assert not hasattr(tm, "is_test_mode")


# ------------------------------------------------------------------ 설정 화면
def test_settings_screen_lists_all_five_activities_without_the_planner(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    screen = controller.test_settings_screen
    assert screen.order() == list(ALL)  # planner가 고르는 3개가 아니라 5개 전부
    assert len(screen.selection()) == 5
    controller.close()


def test_selection_repeat_count_and_order_drive_what_runs(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    screen = controller.test_settings_screen
    rows = {r.activity_id: r for r in screen.rows}
    for activity_id in ("recall_answer", "song_word", "voice_response"):
        rows[activity_id].check.setChecked(False)
    rows["cheonggi_baekgi"].blocks.setValue(4)
    screen.move(rows["cheonggi_baekgi"], -1)  # 위로 이동
    screen.move(rows["cheonggi_baekgi"], -1)
    assert screen.order()[0] == "cheonggi_baekgi"
    screen.start_button.click()
    assert [e[0] for e in controller.entries] == ["cheonggi_baekgi", "dictation"]
    assert controller.entries[0][1] == 4 and controller._today_plan is None  # planner를 쓰지 않았다
    assert controller._runner.plan.block_count == 4
    controller._force_close = True
    controller.close()


def test_empty_selection_is_refused(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    for row in controller.test_settings_screen.rows:
        row.check.setChecked(False)
    controller.test_settings_screen.start_button.click()
    assert controller.stack.currentWidget() is controller.test_settings_screen
    assert controller.test_settings_screen.error_label.text()
    controller.close()


# ------------------------------------------------------------------ 기록 분리
def test_test_records_go_to_the_separate_store_and_never_touch_the_normal_one(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    normal_data = tmp_path / "data"
    _enter_test_mode(controller)
    controller.test_settings_screen.rows[1].check.setChecked(False)
    controller.test_settings_screen.start_button.click()
    start_host(controller)
    controller._host.item_recorded.emit({"block": 1, "stimulus": "s", "response": "r", "tags": []})
    controller._runner.complete()
    controller.participation_screen.submitted.emit(5)
    test_data = tmp_path / "test_root" / "data" / "TEST"
    assert (test_data / "flow").is_dir()  # 테스트 모드 전용 저장소
    assert not (normal_data / "TEST").exists()  # 일반 저장소에는 아무 것도 만들지 않는다
    record = next((test_data / "flow").glob("*.json"))
    assert '"mode": "test"' in record.read_text(encoding="utf-8")
    controller._force_close = True
    controller.close()


def test_counselor_home_has_separate_normal_and_test_tabs_reading_different_stores(tmp_path):
    from ui.counselor.account_browser import CounselorHome
    from core.store.flow_sessions import FlowSessionRepository

    plan = [{"activity_id": "dictation", "display_name": "받아 말하기", "planned_blocks": 1, "planned_items": 1}]
    FlowSessionRepository(tmp_path / "data").create_session("normal_kid", "SESSION_N1", plan, mode="daily")
    FlowSessionRepository(tmp_path / "test_root" / "data").create_session("TEST", "SESSION_T1", plan, mode="test")
    window = CounselorHome(initial_tab="test", data_dir=tmp_path / "data", test_root=tmp_path / "test_root", demo_root=tmp_path / "demo_root")
    try:
        assert [window.tabText(i) for i in range(window.count())] == ["일반 기록", "테스트 기록", "시연 기록"]
        assert window.currentWidget() is window.test_browser
        assert [window.test_browser.id_list.item(i).text() for i in range(window.test_browser.id_list.count())] == ["TEST"]
        assert "normal_kid" in [window.normal_browser.id_list.item(i).text() for i in range(window.normal_browser.id_list.count())]
        assert "TEST" not in [window.normal_browser.id_list.item(i).text() for i in range(window.normal_browser.id_list.count())]
    finally:
        window.close()


# ------------------------------------------------------------------ Skip / 기록 버튼
def test_skip_and_records_buttons_exist_only_in_test_mode_during_an_activity(tmp_path, recorder):
    normal, _ = _controller(tmp_path / "n", _registry())
    login_and_start(normal, "u1")
    start_host(normal)
    assert normal.test_panel.isHidden()  # 일반 모드에서는 보이지 않는다
    normal.close()

    controller, _ = _test_controller(tmp_path / "t")
    assert controller.test_panel.isHidden()
    _enter_test_mode(controller)
    assert controller.test_panel.isHidden()  # 설정 화면에서도 보이지 않는다
    controller.test_settings_screen.start_button.click()
    assert controller.test_panel.isHidden()  # 시작 화면에서는 아직
    start_host(controller)
    assert not controller.test_panel.isHidden()
    assert controller.skip_button.text() == "Skip" and controller.records_button.text() == "기록"
    controller.close()


def test_skip_button_tells_the_activity_to_skip_the_current_item(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    controller.test_settings_screen.start_button.click()
    start_host(controller)
    controller.skip_button.click()
    assert controller._runner.skips == 1
    controller.close()


def test_records_button_pauses_shows_the_records_so_far_and_resume_continues(tmp_path, recorder):
    shown = []
    controller, _ = _test_controller(tmp_path, show_records=lambda text, parent: shown.append((text, controller._host.paused)))
    _enter_test_mode(controller)
    controller.test_settings_screen.start_button.click()
    start_host(controller)
    controller._host.item_recorded.emit({"block": 1, "stimulus": "문장A", "response": "문장A", "rt_ms": 640.0, "outcome": "correct",
                                         "tags": ["재시작"]})
    controller._host.item_recorded.emit({"block": 1, "stimulus": "문장B", "value": "skip", "tags": []})
    controller.records_button.click()
    text, paused_while_shown = shown[0]
    assert paused_while_shown is True  # 기록을 보는 동안 활동은 멈춰 있다
    assert "문장A" in text and "재시작" in text and "값 skip" in text
    assert controller._host.paused is False and controller._runner.resumes == 1  # "다시 시작" 뒤에는 이어간다
    assert controller._runner.pauses == 1
    controller.close()


def test_skip_value_and_restart_tag_are_stored_in_the_session_record(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    controller.test_settings_screen.start_button.click()
    start_host(controller)
    controller._host.item_recorded.emit({"block": 1, "stimulus": "x", "value": "skip", "tags": []})
    controller._host.item_recorded.emit({"block": 1, "stimulus": "y", "response": "y", "tags": ["재시작"]})
    items = controller.flow_repo.load(controller.user_id, controller.daily_session_id)["activities"][0]["items"]
    assert items[0]["value"] == "skip" and items[1]["tags"] == ["재시작"]
    controller.close()


# ------------------------------------------------------------------ 상담가 링크
def test_counselor_link_on_the_start_screen_appears_only_in_test_mode_and_opens_the_test_tab(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    controller.test_settings_screen.start_button.click()
    assert not controller._host.start_screen.counselor_link.isHidden()
    window = controller.open_counselor_window()
    try:
        assert window.currentWidget() is window.test_browser
    finally:
        window.close()
    controller.close()


def test_test_mode_runs_end_to_end_with_the_same_flow_as_daily(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    for row in controller.test_settings_screen.rows[1:]:
        row.check.setChecked(False)
    controller.test_settings_screen.start_button.click()
    start_host(controller)
    controller._runner.complete()
    assert controller.stack.currentWidget() is controller.participation_screen
    controller.participation_screen.submitted.emit(2)
    assert controller.stack.currentWidget() is controller.evaluation_screen
    controller.evaluation_screen.submitted.emit("테스트 총평")
    controller.results_ready_screen.confirmed.emit()
    assert controller.stack.currentWidget() is controller.result_screen
    catalog = SessionCatalog(tmp_path / "test_root" / "data", None)
    sessions = catalog.sessions("TEST")
    assert sessions and sessions[-1]["activities"][0]["participation_level"] == 2 and sessions[-1]["daily_evaluation"]["text"] == "테스트 총평"
    controller.close()


def test_closing_in_test_mode_also_asks_and_keeps_no_record_marks(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path, confirm_stop=lambda parent: True)
    _enter_test_mode(controller)
    controller.test_settings_screen.start_button.click()
    start_host(controller)
    controller.close()
    record = controller.flow_repo.load("TEST", controller.daily_session_id)
    assert record["status"] == "interrupted" and record["daily_evaluation"] == "no record_중단"


# ------------------------------------------------------------------ 설정 화면: 블록 수 x 블록당 문제 수
def _rows(controller):
    return {r.activity_id: r for r in controller.test_settings_screen.rows}


def test_each_activity_row_has_blocks_and_problems_per_block_with_config_defaults_and_no_repeat_count(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    screen = controller.test_settings_screen
    texts = " ".join(w.text() for w in screen.findChildren(__import__("PyQt5.QtWidgets", fromlist=["QLabel"]).QLabel))
    assert "반복 횟수" not in texts and "회" not in "".join(r.blocks.suffix() + r.per_block.suffix() for r in screen.rows)
    for activity_id, volume in integration_config.ACTIVITY_VOLUME.items():
        if activity_id not in _rows(controller):
            continue  # 이 테스트의 가짜 레지스트리에 없는 활동(새 활동 3개는 아래 별도 테스트)
        row = _rows(controller)[activity_id]
        assert (row.blocks.value(), row.per_block.value()) == (volume["blocks"], volume["items_per_block"])  # 기본값 = config
        assert row.total_label.text().startswith(f"총 {volume['blocks'] * volume['items_per_block']}문제")
    controller.close()


def test_total_problem_count_is_computed_live_and_start_passes_both_values_to_the_activity_plan(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    screen = controller.test_settings_screen
    rows = _rows(controller)
    for activity_id, row in rows.items():
        row.check.setChecked(activity_id == "dictation")
    rows["dictation"].blocks.setValue(2)
    rows["dictation"].per_block.setValue(2)
    assert rows["dictation"].total_label.text() == "총 4문제"  # 받아말하기 2블록, 블록당 2문제 -> 4문제
    rows["dictation"].per_block.setValue(3)
    assert rows["dictation"].total_label.text() == "총 6문제"
    rows["dictation"].per_block.setValue(2)
    assert screen.selection() == [("dictation", 2, 2)]
    screen.start_button.click()
    assert controller.entries == [("dictation", 2, 2)]
    plan = controller._runner.plan
    assert (plan.block_count, plan.trials_per_block) == (2, 2)
    controller._force_close = True
    controller.close()


def test_order_and_selection_still_work_with_the_new_columns(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    screen = controller.test_settings_screen
    rows = _rows(controller)
    rows["voice_response"].check.setChecked(False)
    screen.move(rows["song_word"], -1)
    assert screen.order().index("song_word") == 3 and [a for a, _b, _p in screen.selection()] == [
        "dictation", "recall_answer", "cheonggi_baekgi", "song_word"]
    controller.close()


def test_request_larger_than_the_bank_warns_before_starting_and_runs_only_what_exists(tmp_path, recorder):
    controller, _ = _test_controller(tmp_path)
    _enter_test_mode(controller)
    screen = controller.test_settings_screen
    rows = _rows(controller)
    for activity_id, row in rows.items():
        row.check.setChecked(activity_id == "recall_answer")
    rows["recall_answer"].capacity = 5
    rows["recall_answer"].blocks.setValue(4)
    rows["recall_answer"].per_block.setValue(3)  # 지문 12개 요청, 은행에는 5개
    assert "12" in rows["recall_answer"].total_label.text() and "가능 5개" in rows["recall_answer"].total_label.text()
    assert "5문제만 출제" in screen.warning_label.text()
    shown = []
    screen.confirm_warnings = lambda messages: (shown.append(messages), False)[1]  # 경고에서 취소하면 시작하지 않는다
    screen.start_button.click()
    assert shown and "기억하고 답변하기" in shown[0][0] and controller.stack.currentWidget() is screen
    screen.confirm_warnings = lambda messages: True
    screen.start_button.click()
    assert controller.stack.currentWidget() is controller._host
    controller._force_close = True
    controller.close()


def test_real_capacities_come_from_the_banks():
    from core.integration.capacity import activity_capacity, shortfall_message

    assert activity_capacity("recall_answer") >= 5 and activity_capacity("dictation") >= 20
    assert activity_capacity("cheonggi_baekgi") is None  # 풀이 커서 제한을 두지 않는다
    assert shortfall_message("A", 3, 5) is None and "2문제만" in shortfall_message("A", 4, 2)


def test_the_three_new_activities_appear_in_test_and_demo_mode_but_not_in_the_daily_list(tmp_path, recorder):
    from core.integration.manifests import build_manifest

    new = ("cheongbaek_flags", "shape_direction_switch", "listening_in_noise")
    registry = _full_registry()
    for activity_id in new:
        registry.register(build_manifest(activity_id), lambda plan, services: FakeRunner(plan, services))
    controller, _ = _test_controller(tmp_path, registry)
    _enter_test_mode(controller)
    rows = _rows(controller)
    assert set(new) <= set(rows)
    for activity_id in new:
        volume = integration_config.ACTIVITY_VOLUME[activity_id]
        assert (rows[activity_id].blocks.value(), rows[activity_id].per_block.value()) == (volume["blocks"], volume["items_per_block"])
        assert activity_id not in integration_config.ACTIVITY_LISTS["daily"] and activity_id in integration_config.ACTIVITY_LISTS["demo"]
    controller.close()
