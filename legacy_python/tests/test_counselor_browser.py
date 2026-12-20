"""상담가 모드: 전체 계정 ID 목록 -> 세션 목록(날짜순, 중단 표시) -> 세션 한 화면(활동별 기록, 흥미도, 오늘의 활동 평가)."""
from PyQt5.QtWidgets import QApplication, QLabel

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from core.store import FlowSessionRepository
from core.store.accounts import AccountRepository
from core.store.catalog import SessionCatalog
from ui.counselor.account_browser import AccountBrowser, interest_text

_APP = QApplication.instance() or QApplication([])
PLAN = [
    {"activity_id": "dictation", "display_name": "받아 말하기", "planned_blocks": 1, "planned_items": 2},
    {"activity_id": "cheonggi_baekgi", "display_name": "지시키 누르기", "planned_blocks": 1, "planned_items": 1},
]


def _build(tmp_path):
    accounts = AccountRepository(tmp_path)
    for user in ("kid_a", "kid_b", "kid_c"):
        accounts.create(user)
    repo = FlowSessionRepository(tmp_path)
    times = iter(f"2026-10-0{n}T09:00:00" for n in range(1, 9) for _ in range(40))
    repo._now = lambda: next(times)
    repo.create_session("kid_a", "S_DONE", PLAN)
    repo.begin_activity("kid_a", "S_DONE", "dictation")
    repo.append_item("kid_a", "S_DONE", "dictation", {"block": 1, "stimulus": "문장1", "response": "문장1", "rt_ms": 701.0, "outcome": "correct", "tags": ["재시작"]})
    repo.append_item("kid_a", "S_DONE", "dictation", {"block": 1, "value": "skip"})
    repo.set_participation_level("kid_a", "S_DONE", "dictation", 4)
    repo.set_daily_evaluation("kid_a", "S_DONE", "오늘 평가")
    repo.finish_session("kid_a", "S_DONE")
    repo.create_session("kid_a", "S_STOP", PLAN)
    repo.begin_activity("kid_a", "S_STOP", "dictation")
    repo.append_item("kid_a", "S_STOP", "dictation", {"block": 1, "stimulus": "문장1", "response": "문장1"})
    repo.mark_interrupted("kid_a", "S_STOP")
    return SessionCatalog(tmp_path, None)


def test_all_account_ids_are_listed_even_without_sessions(tmp_path):
    browser = AccountBrowser(_build(tmp_path))
    assert [browser.id_list.item(i).text() for i in range(browser.id_list.count())] == ["kid_a", "kid_b", "kid_c"]
    browser.close()


def test_selecting_an_id_lists_sessions_by_date_and_marks_the_interrupted_one(tmp_path):
    browser = AccountBrowser(_build(tmp_path))
    browser.id_list.setCurrentRow(0)
    labels = [browser.session_list.item(i).text() for i in range(browser.session_list.count())]
    assert len(labels) == 2 and "[완료]" in labels[0] and "[중단]" in labels[1]  # 날짜순, 중단은 "중단"
    browser.id_list.setCurrentRow(1)
    assert browser.session_list.item(0).text() == "(세션 없음)"
    browser.close()


def test_selecting_a_session_shows_activity_records_interest_and_daily_evaluation_on_one_screen(tmp_path):
    browser = AccountBrowser(_build(tmp_path))
    browser.id_list.setCurrentRow(0)
    browser.session_list.setCurrentRow(0)
    detail = browser.detail
    assert len(detail.tables) == 2 and len(detail.interest_labels) == 2  # 활동 기록 표 + 활동별 흥미도
    table = detail.tables[0]
    assert table.item(0, 2).text() == "문장1" and table.item(0, 4).text() == "701" and table.item(0, 7).text() == "재시작"
    assert table.item(1, 6).text() == "skip"
    assert detail.interest_labels[0].text() == "참여도 평가: 4 / 5 (적극적으로 참여했어요)"
    assert detail.evaluation_label.text() == "오늘의 활동 평가: 오늘 평가"
    browser.close()


def test_interrupted_session_shows_no_record_marks_everywhere(tmp_path):
    browser = AccountBrowser(_build(tmp_path))
    browser.id_list.setCurrentRow(0)
    browser.session_list.setCurrentRow(1)
    detail = browser.detail
    assert [label.text() for label in detail.interest_labels] == ["참여도 평가: no record_중단"] * 2
    assert detail.evaluation_label.text() == "오늘의 활동 평가: no record_중단"
    first = detail.tables[0]
    assert first.item(1, 6).text() == "no record_중단"  # 남은 문항
    assert detail.tables[1].item(0, 6).text() == "no record_중단"  # 남은 활동의 문항
    texts = [w.text() for w in detail.findChildren(QLabel)]
    assert any("지시키 누르기" in t and "no record_중단" in t for t in texts)  # 시작도 못 한 남은 활동
    assert "[중단]" in browser.session_list.item(1).text()
    browser.close()


def test_old_interest_records_still_show_as_the_previous_interest_rating_and_new_ones_as_participation():
    from ui.counselor.account_browser import evaluation_label_and_text

    assert evaluation_label_and_text({"interest": 4, "interest_at": "x"}) == ("흥미도 평가(이전 기록)", "4 / 5 (재미있음)")
    assert evaluation_label_and_text({"interest": "no record_중단"}) == ("흥미도 평가(이전 기록)", "no record_중단")
    assert evaluation_label_and_text({"participation_level": 5}) == ("참여도 평가", "5 / 5 (매우 적극적으로 참여했어요)")
    assert evaluation_label_and_text({"participation_level": None}) == ("참여도 평가", "-")


def test_a_session_file_written_before_the_rename_is_shown_with_the_old_label(tmp_path):
    import json

    repo = FlowSessionRepository(tmp_path / "data")
    repo.create_session("kid_old", "S_OLD", PLAN)
    path = tmp_path / "data" / "kid_old" / "flow" / "S_OLD.json"
    record = json.loads(path.read_text(encoding="utf-8"))
    for activity in record["activities"]:  # 예전 형식으로 되돌린다
        activity.pop("participation_level", None)
        activity.pop("participation_level_at", None)
        activity["interest"], activity["interest_at"] = 4, "2026-10-20T10:00:00"
    path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
    browser = AccountBrowser(SessionCatalog(tmp_path / "data", None))
    try:
        browser.id_list.setCurrentRow(browser.catalog.user_ids().index("kid_old"))
        browser.session_list.setCurrentRow(0)
        assert [label.text() for label in browser.detail.interest_labels][0] == "흥미도 평가(이전 기록): 4 / 5 (재미있음)"
    finally:
        browser.close()


def test_interest_text_handles_scores_marks_and_legacy_mood():
    assert interest_text({"interest": 1}) == "1 / 5 (매우 재미없음)"
    assert interest_text({"interest": "no record_중단"}) == "no record_중단"
    assert interest_text({"interest": None, "legacy_mood": {"rating": "tired", "label": "조금 힘듦"}}) == "기분 평가(이전 기록): 조금 힘듦"
    assert interest_text({"interest": None}) == "-"


# ------------------------------------------------------------------ 활동별 결과 탭(예전 상담가 화면) 복원
def test_selecting_a_session_shows_the_old_activity_result_tabs_bound_to_that_session(tmp_path):
    import test_song_multi_records as m
    from core.integration.bootstrap import build_registry, build_report_service
    from core.integration.storage import IntegrationStore

    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    old_user = m.USER
    m.USER = "kid_a"
    try:
        runner = m._run(tmp_path, store, blocks=1, per_block=1, reports=("5",))
    finally:
        m.USER = old_user
    AccountRepository(tmp_path / "data").create("kid_a")
    repo = FlowSessionRepository(tmp_path / "data")
    plan = [{"activity_id": "song_word", "display_name": "노래 속 단어 찾기", "planned_blocks": 1, "planned_items": 1}]
    repo.create_session("kid_a", "DAY1", plan)  # 활동 결과 사본의 day_session_id("DAY1")와 같은 하루 세션
    repo.finish_session("kid_a", "DAY1")
    browser = AccountBrowser(SessionCatalog(tmp_path / "data", None),
                             service_factory=lambda: build_report_service(build_registry(store=store), store))
    try:
        browser.id_list.setCurrentRow(browser.catalog.user_ids().index("kid_a"))
        assert browser.activity_sessions_of("kid_a", "DAY1") == {"song_word": runner.session_id}
        browser.session_list.setCurrentRow(0)
        assert [browser.detail_tabs.tabText(i) for i in range(browser.detail_tabs.count())] == ["세션 기록", "활동별 결과", "추이"]
        window = browser.analysis_stack.currentWidget()
        assert window.activity_id == "song_word" and window.session_id == runner.session_id  # 그 세션의 결과가 먼저 열린다
        assert list(window.tab_buttons) == ["__overall__", "__weights__", "dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word",
                                      "cheongbaek_flags", "shape_direction_switch", "listening_in_noise"]  # v2: 새 활동 탭 3개(자료가 없으면 꺼져 있다)
        assert window.stack.count() >= 11 and window.session_selector.count() >= 1  # 예전 화면 구성: 개요·원자료·시행·채점 결과 등
    finally:
        browser.close()
    runner.stop()


def test_a_session_without_activity_result_copies_opens_the_overall_tab(tmp_path):
    from core.integration.bootstrap import build_registry, build_report_service
    from core.integration.storage import IntegrationStore

    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    AccountRepository(tmp_path / "data").create("kid_b")
    FlowSessionRepository(tmp_path / "data").create_session("kid_b", "S_EMPTY", PLAN)
    browser = AccountBrowser(SessionCatalog(tmp_path / "data", None),
                             service_factory=lambda: build_report_service(build_registry(store=store), store))
    try:
        browser.id_list.setCurrentRow(browser.catalog.user_ids().index("kid_b"))
        browser.session_list.setCurrentRow(0)
        assert browser.analysis_stack.currentWidget().activity_id == "__overall__"
    finally:
        browser.close()


def test_the_test_records_tab_shows_the_same_result_tabs_from_the_test_store(tmp_path):
    import test_song_multi_records as m
    from core.integration import test_mode as tm
    from ui.counselor.account_browser import CounselorHome

    store = tm.test_store(tmp_path / "test_root")
    old_user = m.USER
    m.USER = "TEST"
    try:
        runner = m._run(tmp_path, store, test_mode=True, blocks=1, per_block=1, reports=("5",))
    finally:
        m.USER = old_user
    FlowSessionRepository(tmp_path / "test_root" / "data").create_session(
        "TEST", "DAY1", [{"activity_id": "song_word", "display_name": "노래 속 단어 찾기", "planned_blocks": 1, "planned_items": 1}], mode="test")
    home = CounselorHome(initial_tab="test", data_dir=tmp_path / "data", test_root=tmp_path / "test_root")
    try:
        browser = home.test_browser
        browser.id_list.setCurrentRow(0)
        browser.session_list.setCurrentRow(0)
        window = browser.analysis_stack.currentWidget()
        assert window.test_mode and window.activity_id == "song_word" and window.session_id == runner.session_id
        assert "(테스트)" in window.session_selector.itemText(0) or "테스트" in window.session_selector.itemText(0)
    finally:
        home.close()
    runner.stop()
