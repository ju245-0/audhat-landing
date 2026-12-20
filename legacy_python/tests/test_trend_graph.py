"""상담가 추이 그래프: 세션별 점수를 원자료에서 다시 계산해 모으고, 세션 총점·활동별 점수·요소 지수·반응시간을 matplotlib로 그린다."""
import copy
import json
import sys
from datetime import date
from pathlib import Path

import pytest
from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from test_song_word_scoring import ON_TIME, _raw  # noqa: E402

from core.integration import config as integration_config  # noqa: E402
from core.scoring import records, trend  # noqa: E402
from core.scoring.engine import load_config  # noqa: E402
from core.scoring.session import build_record  # noqa: E402
from core.store.flow_sessions import FlowSessionRepository  # noqa: E402
from ui.counselor.trend_graph import TrendGraphView  # noqa: E402

import pytest as _pytest_v1w  # noqa: E402

pytestmark = _pytest_v1w.mark.usefixtures("v1_like_weights")  # v2: 실제 가중치는 전부 0이라, 요소 계산을 검증하는 이 파일은 테스트 전용 0이 아닌 fixture를 쓴다

_APP = QApplication.instance() or QApplication([])
CFG = load_config()
USER = "tg"
TODAY = date(2026, 10, 29)
RECALL_ROWS = [{"accepted": ["사과"], "resp": "사과", "rt": 900, "qtype": "fact", "review": False},
               {"accepted": ["배"], "resp": "", "rt": None, "qtype": "inference", "review": False}]


def _song_record(presses=ON_TIME, report="5"):
    return build_record("song_word", _raw(presses, report), session_id="S", user_id=USER, day_session_id="D", cfg=CFG)


def _recall_record(rows=RECALL_ROWS):
    return build_record("recall_answer", {"rows": rows}, session_id="S", user_id=USER, day_session_id="D", cfg=CFG)


def _add_flow(data, session_id, day, started, mode="daily"):
    repo = FlowSessionRepository(data, now=lambda: started)
    repo.create_session(USER, session_id, [{"activity_id": "song_word", "display_name": "노래", "planned_blocks": 1, "planned_items": 1}], mode=mode, day=day)


def _add_activity(data, day, activity, session_id, day_session_id, record=None, status="completed", started=None, test_mode=False, parts=None,
                  demo_mode=False):
    folder = data / USER / day / f"{activity}-{session_id}"
    folder.mkdir(parents=True)
    payload = {"session_id": session_id, "day_session_id": day_session_id, "status": status, "test_mode": test_mode, "activity_id": activity,
               "started_at": started or f"{day}T10:00:00"}
    if demo_mode:
        payload["demo_mode"] = True
    (folder / "result.json").write_text(json.dumps(payload), encoding="utf-8")
    for number, rec in enumerate(parts if parts is not None else ([record] if record else []), start=1):
        records.save_record(folder, rec, number)
    return folder


@pytest.fixture(autouse=True)
def _fresh_cache():
    trend.clear_cache()
    yield
    trend.clear_cache()


@pytest.fixture
def world(tmp_path):
    data = tmp_path / "data"
    _add_flow(data, "F1", "2026-10-27", "2026-10-27T09:00:00")
    _add_flow(data, "F2", "2026-10-27", "2026-10-27T15:00:00")
    _add_flow(data, "F3", "2026-10-28", "2026-10-28T09:00:00")
    _add_flow(data, "F4", "2026-10-28", "2026-10-28T20:00:00")  # 활동 기록이 하나도 없는 세션(중단)
    _add_activity(data, "2026-10-27", "song_word", "A1", "F1", _song_record())
    _add_activity(data, "2026-10-27", "recall_answer", "A2", "F1", _recall_record())
    _add_activity(data, "2026-10-27", "song_word", "A3", "F2", _song_record([ON_TIME[0]]))
    _add_activity(data, "2026-10-28", "recall_answer", "A4", "F3", _recall_record(), status="partial")
    _add_activity(data, "2026-10-28", "song_word", "A5", "F3", None)  # 원자료가 없다
    _add_activity(data, "2026-10-28", "song_word", "T1", "F3", _song_record(), test_mode=True)  # 테스트 기록은 쓰지 않는다
    _add_activity(data, "2026-10-15", "song_word", "L1", "OLD_DAY", _song_record())  # 통합 이전의 옛 기록(하루 흐름 세션 없음)
    _add_activity(data, "2026-10-15", "recall_answer", "L2", "OLD_DAY_2", _recall_record())
    return data


def test_sessions_are_flow_sessions_plus_one_previous_record_session_per_old_date(world):
    sessions = trend.build_sessions(USER, world, CFG)
    assert [(s.kind, s.date, s.order) for s in sessions] == [("legacy", "2026-10-15", 0), ("flow", "2026-10-27", 1), ("flow", "2026-10-27", 2),
                                                             ("flow", "2026-10-28", 1), ("flow", "2026-10-28", 2)]
    legacy = sessions[0]
    assert set(legacy.activities) == {"song_word", "recall_answer"}  # 같은 날짜의 옛 활동 기록은 한 세션으로 묶는다
    assert [trend.session_label(s) for s in sessions] == ["10/15 이전", "10/27-1", "10/27-2", "10/28-1", "10/28-2"]
    assert sessions[4].activities == {} and sessions[4].total is None  # 기록이 없는 세션은 자리만 있고 점은 없다


def test_total_is_the_plain_average_of_activity_scores_and_skips_activities_without_a_score(world):
    first, second, third = trend.build_sessions(USER, world, CFG)[1:4]
    scores = {a: p.score for a, p in first.activities.items()}
    assert set(scores) == {"song_word", "recall_answer"} and first.total == pytest.approx(sum(scores.values()) / 2)
    assert second.total == pytest.approx(second.activities["song_word"].score)
    assert set(third.activities) == {"recall_answer"}  # 원자료가 없는 노래 기록과 테스트 기록은 점수에 넣지 않는다
    assert third.activities["recall_answer"].partial and third.partial_any  # 일부 완료는 완료한 문항으로 계산해 포함하고 표시한다


def test_activity_without_a_score_leaves_the_session_average_alone(tmp_path):
    data = tmp_path / "data"
    _add_flow(data, "F1", "2026-10-27", "2026-10-27T09:00:00")
    bad = _raw(ON_TIME, "5")
    bad["pack_errors"] = ["음원 팩 오류"]  # 점수를 계산하지 않는 곡
    _add_activity(data, "2026-10-27", "song_word", "A1", "F1", build_record("song_word", bad, session_id="S", user_id=USER, day_session_id="D", cfg=CFG))
    _add_activity(data, "2026-10-27", "recall_answer", "A2", "F1", _recall_record())
    session = trend.build_sessions(USER, data, CFG)[0]
    assert session.activities["song_word"].score is None and "음원 팩" in session.activities["song_word"].reason
    assert session.total == pytest.approx(session.activities["recall_answer"].score)


def test_corrections_are_reflected_and_marked(world):
    folder = next((world / USER / "2026-10-27").glob("song_word-A3"))
    before = trend.build_sessions(USER, world, CFG)[2].activities["song_word"]
    records.add_correction(folder, item="T6000", kind="set_outcome", codes=[], note="눌렀음")
    after = trend.build_sessions(USER, world, CFG)[2].activities["song_word"]  # 정정 파일이 바뀌면 캐시를 쓰지 않고 다시 계산한다
    assert after.corrected and not before.corrected and after.score > before.score


def test_scores_are_recalculated_from_raw_data_when_the_scoring_config_changes(world):
    session = trend.build_sessions(USER, world, CFG)[1]
    changed = copy.deepcopy(CFG)
    changed["activities"]["song_word"]["late_hit"]["weight"] = 0.0
    late_folder = next((world / USER / "2026-10-27").glob("song_word-A1"))
    assert trend.build_sessions(USER, world, changed)[1].activities["song_word"].score == session.activities["song_word"].score  # 이 곡에는 late가 없다
    assert late_folder.exists()


def test_element_scores_come_from_normalized_indicators_and_follow_the_normalization_config(world, tmp_path, monkeypatch):
    import json

    session = trend.build_sessions(USER, world, CFG)[1]
    base = session.elements(CFG)["working_memory"]
    assert base is not None and base["index"] == base["score"] and base["R"] == pytest.approx(1 - base["score"] / 100)
    # 정규화 설정을 바꾸면(기억하고 답변하기 활동 점수의 범위) 같은 원자료에서 요소 값이 바뀐다
    from core.constructs.normalize import load_normalization

    custom = copy.deepcopy(load_normalization())
    custom["by_activity_indicator"]["memory_answer/activity_score"] = {"method": "linear", "min": 40, "max": 100}
    path = tmp_path / "normalization.json"
    path.write_text(json.dumps(custom), encoding="utf-8")
    monkeypatch.setenv("AUDHAT_NORMALIZATION", str(path))
    assert session.elements(CFG)["working_memory"]["score"] != base["score"]


def test_elements_without_weights_or_data_are_not_plotted(world):
    session = trend.build_sessions(USER, world, CFG)[1]
    elements = session.elements(CFG)
    for key in ("switching", "inhibition"):  # fixture에서도 가중치가 전부 0 -> 점을 찍지 않는다("가중치 미설정")
        assert elements[key] is None
    for key in ("selective", "sustained", "working_memory", "processing_speed"):
        assert elements[key] is not None and 0 <= elements[key]["score"] <= 100


def test_label_style_comes_from_the_config(world, monkeypatch):
    session = trend.build_sessions(USER, world, CFG)[2]
    assert trend.session_label(session) == "10/27-2"
    monkeypatch.setattr(integration_config, "GRAPH_SESSION_LABEL", "date")
    assert trend.session_label(session) == "10/27"


def test_axis_slots_active_all_and_month(world):
    sessions = trend.build_sessions(USER, world, CFG)
    active = trend.axis_slots(sessions, "active", TODAY)
    assert [s.label for s in active] == ["10/15 이전", "10/27-1", "10/27-2", "10/28-1", "10/28-2"] and all(s.point for s in active)
    everything = trend.axis_slots(sessions, "all", TODAY)  # 첫 기록일(10/15)부터 오늘(10/29)까지
    assert len(everything) == 15 - 1 + 1 + 2  # 10/15~10/29 = 15일, 10/27·10/28은 세션 2개씩이라 +2
    empty = [s for s in everything if s.point is None]
    assert len(empty) == 15 - 3 and all(s.label.endswith("활동 없음") for s in empty)  # 세션이 없는 날은 날짜 하나만 "활동 없음"
    month = trend.axis_slots(sessions, "all", TODAY, (2026, 10))
    assert month[0].date == "2026-10-01" and month[-1].date == "2026-10-29"  # 이번 달은 오늘까지만(오늘 이후는 표시하지 않는다)
    assert [s.label for s in trend.axis_slots(sessions, "active", TODAY, (2026, 10))] == ["10/15 이전", "10/27-1", "10/27-2", "10/28-1", "10/28-2"]
    assert trend.axis_slots(sessions, "active", TODAY, (2026, 9)) == []  # 월별이면 활동한 날만 보기에서도 그 달 세션만
    nothing = trend.axis_slots(sessions, "all", TODAY, (2026, 9))  # 기록이 없는 달도 고를 수 있고 모든 날짜가 "활동 없음"
    assert len(nothing) == 30 and all(s.point is None for s in nothing)
    assert trend.axis_slots(sessions, "all", TODAY, (2026, 11)) == []  # 아직 오지 않은 달은 표시할 날짜가 없다


def test_month_options_include_empty_months_and_end_at_this_month(world):
    options = trend.month_options(trend.build_sessions(USER, world, CFG), TODAY)
    assert options[-1] == (2026, 10) and (2026, 9) in options and options[0] == (2025, 11) and len(options) == 12


# ------------------------------------------------------------------ 화면
def _view(world, **kwargs):
    view = TrendGraphView(world, today=TODAY, **kwargs)
    view.set_user(USER)
    return view


def test_only_the_visible_tab_is_drawn_until_another_tab_is_opened(world):
    view = _view(world)
    try:
        assert view.total_canvas.figure.axes and not view.element_canvas.figure.axes  # 보고 있는 탭만 그린다
        view.tabs.setCurrentIndex(2)
        assert view.element_canvas.figure.axes
        view.set_mode("all")  # 자료가 바뀌면 보고 있는 탭을 다시 그리고 나머지는 열 때 다시 그린다
        assert view._dirty == {0, 1}
    finally:
        view.close()


def test_view_has_three_tabs_default_modes_and_this_month_for_monthly(world):
    view = _view(world)
    try:
        assert [view.tabs.tabText(i) for i in range(3)] == ["세션 총점", "활동별 점수", "청각 요소별"]
        assert view.mode == "active" and view.range_mode == "start" and not view.month_combo.isVisibleTo(view)
        view.set_range_mode("month")
        assert view.month == (2026, 10) and view.month_combo.currentText() == "2026년 10월" and view.month_combo.isVisibleTo(view)
        view.step_month(-1)
        assert view.month == (2026, 9) and view.slots() == []  # 월별이면 활동한 날만 보기에서도 그 달 세션만
        view.set_mode("all")
        assert len(view.slots()) == 30 and all(s.point is None for s in view.slots())  # 기록이 없는 달: 모두 "활동 없음"
        view.step_month(1)
        view.step_month(1)
        assert view.month == (2026, 10)  # 이번 달 다음은 없다
        assert view.slots()[-1].date == "2026-10-29"
    finally:
        view.close()


def test_charts_draw_points_only_where_scores_exist_and_lines_skip_empty_days(world):
    view = _view(world)
    try:
        view.set_mode("all")
        view.set_range_mode("month")
        view.draw_all()
        slots = view.slots()
        ax = view.total_canvas.figure.axes[0]
        line = ax.get_lines()[0]
        xs = [int(x) for x in line.get_xdata()]
        assert [slots[i].label for i in xs] == ["10/15 이전", "10/27-1", "10/27-2", "10/28-1"]  # 점수가 있는 세션만, 사이의 칸은 건너뛰고 잇는다
        assert [int(round(y)) for y in line.get_ydata()] == [round(s.point.total) for s in (slots[i] for i in xs)]
        assert [t.get_text() for t in ax.get_xticklabels()][0].endswith("활동 없음")
        assert [a for a in view.element_canvas.figure.axes if a.get_ylabel().startswith("요소")]
    finally:
        view.close()


def test_activity_lines_can_be_switched_on_and_off(world):
    view = _view(world)
    try:
        view.draw_all()
        ax = view.activity_canvas.figure.axes[0]
        labels = {line.get_label() for line in ax.collections if line.get_label() and not line.get_label().startswith("_")}
        assert {"노래 속 단어 찾기", "기억하고 답변하기"} <= labels
        view.activity_checks["song_word"].setChecked(False)
        view.draw_all()
        ax = view.activity_canvas.figure.axes[0]
        labels = {line.get_label() for line in ax.collections if line.get_label() and not line.get_label().startswith("_")}
        assert "노래 속 단어 찾기" not in labels and "기억하고 답변하기" in labels
    finally:
        view.close()


def test_hover_text_names_the_session_and_the_score_and_marks_the_special_points(world):
    view = _view(world)
    try:
        canvas = view.total_canvas
        texts = [t for _a, _x, _y, t in canvas.hover_points]
        assert any("2026-10-28" in t and "일부 완료" in t for t in texts)  # 일부 완료
        assert any("2026-10-15 이전 기록" in t for t in texts)  # 옛 기록
        ax, x, y, text = canvas.hover_points[1]
        px, py = ax.transData.transform((x, y))
        hit = canvas.point_at(px + 3, py - 2, ax)
        assert hit is not None and hit[3] == text and "세션 총점" in text and "2026-10-" in text
        assert canvas.point_at(px + 300, py + 300, ax) is None
    finally:
        view.close()


def test_corrected_points_are_marked_with_a_star(world):
    folder = next((world / USER / "2026-10-27").glob("song_word-A3"))
    records.add_correction(folder, item="T6000", kind="set_outcome", codes=[], note="눌렀음")
    view = _view(world)
    try:
        view.draw_all()
        assert any("상담가 정정 반영" in t for _a, _x, _y, t in view.total_canvas.hover_points)
        assert any(c.get_paths() and c.get_sizes().size and c.get_sizes()[0] == 60 for c in view.total_canvas.figure.axes[0].collections)  # 별 표시
    finally:
        view.close()


def test_no_account_or_no_records_shows_a_message_not_an_error(tmp_path):
    view = TrendGraphView(tmp_path / "data", today=TODAY)
    try:
        view.set_user(None)
        assert "계정을 선택" in view.note.text()
        view.set_user("nobody")
        assert "일반 기록이 없습니다" in view.note.text()
    finally:
        view.close()


def test_every_counselor_browser_has_a_trend_tab_of_its_own_kind(tmp_path):
    from core.store.catalog import SessionCatalog
    from ui.counselor.account_browser import AccountBrowser

    normal = AccountBrowser(SessionCatalog(tmp_path / "data", None))
    test = AccountBrowser(SessionCatalog(tmp_path / "t", None), test_mode=True)
    demo = AccountBrowser(SessionCatalog(tmp_path / "d", None), test_mode=True, kind="demo")
    try:
        for browser, kind in ((normal, "normal"), (test, "test"), (demo, "demo")):
            assert browser.trend_view.kind == kind and browser.detail_tabs.tabText(browser.detail_tabs.count() - 1) == "추이"
    finally:
        for browser in (normal, test, demo):
            browser.close()


# ------------------------------------------------------------------ 일반 / 테스트 / 시연 추이는 서로 섞이지 않는다
def _kind_world(tmp_path):
    """세 위치에 각자의 기록을 두고, 다른 종류의 표시가 붙은 기록을 일부러 섞어 넣는다."""
    normal, test, demo = tmp_path / "data", tmp_path / "test" / "data", tmp_path / "demo" / "data"
    for data, mode in ((normal, "daily"), (test, "test"), (demo, "demo")):
        _add_flow(data, "F1", "2026-10-27", "2026-10-27T09:00:00", mode=mode)
    _add_activity(normal, "2026-10-27", "song_word", "N1", "F1", _song_record())
    _add_activity(test, "2026-10-27", "song_word", "T1", "F1", _song_record([ON_TIME[0]]), test_mode=True)
    _add_activity(demo, "2026-10-27", "song_word", "D1", "F1", _song_record([ON_TIME[0], ON_TIME[1]]), demo_mode=True)
    # 섞어 넣은 기록: 일반 위치에 시연 표시, 테스트 위치에 일반 표시, 시연 위치에 테스트 표시
    _add_activity(normal, "2026-10-27", "recall_answer", "N2", "F1", _recall_record(), demo_mode=True)
    _add_activity(test, "2026-10-27", "recall_answer", "T2", "F1", _recall_record())
    _add_activity(demo, "2026-10-27", "recall_answer", "D2", "F1", _recall_record(), test_mode=True)
    return normal, test, demo


def test_normal_test_and_demo_trends_never_mix(tmp_path):
    normal, test, demo = _kind_world(tmp_path)
    got = {}
    for kind, data in (("normal", normal), ("test", test), ("demo", demo)):
        sessions = trend.build_sessions(USER, data, CFG, kind=kind)
        assert len(sessions) == 1
        got[kind] = {a: round(p.score, 1) for a, p in sessions[0].activities.items()}
    assert set(got["normal"]) == {"song_word"} and set(got["test"]) == {"song_word"} and set(got["demo"]) == {"song_word"}  # 다른 종류 표시가 붙은 기록은 빠진다
    assert len({got["normal"]["song_word"], got["test"]["song_word"], got["demo"]["song_word"]}) == 3  # 각자 자기 기록의 점수
    # 위치를 바꿔 읽어도(예: 일반 위치를 테스트로 읽기) 표시가 다른 기록은 나오지 않는다
    assert trend.build_sessions(USER, normal, CFG, kind="test") == [] or all(not s.activities for s in trend.build_sessions(USER, normal, CFG, kind="test"))
    assert all(not s.activities for s in trend.build_sessions(USER, demo, CFG, kind="normal"))
    assert trend.record_kind({"demo_mode": True, "test_mode": True}) == "demo" and trend.record_kind({"test_mode": True}) == "test" and trend.record_kind({}) == "normal"


def test_counselor_home_has_normal_test_and_demo_tabs_and_opens_the_requested_one(tmp_path):
    from ui.counselor.account_browser import CounselorHome

    normal, test, demo = _kind_world(tmp_path)
    for initial, expected in (("normal", "일반 기록"), ("test", "테스트 기록"), ("demo", "시연 기록")):
        home = CounselorHome(initial_tab=initial, data_dir=normal, test_root=test.parent, demo_root=demo.parent)
        try:
            assert [home.tabText(i) for i in range(3)] == ["일반 기록", "테스트 기록", "시연 기록"] and home.tabText(home.currentIndex()) == expected
            assert [home.normal_browser.trend_view.kind, home.test_browser.trend_view.kind, home.demo_browser.trend_view.kind] == ["normal", "test", "demo"]
            views = {"normal": home.normal_browser.trend_view, "test": home.test_browser.trend_view, "demo": home.demo_browser.trend_view}
            for kind, view in views.items():
                view.set_user(USER)
                assert len(view.sessions) == 1 and set(view.sessions[0].activities) == {"song_word"}, kind
        finally:
            home.close()


def test_test_and_demo_trends_have_the_same_graphs_and_view_modes_as_the_normal_trend(tmp_path):
    normal, test, demo = _kind_world(tmp_path)
    for kind, data in (("normal", normal), ("test", test), ("demo", demo)):
        view = TrendGraphView(data, today=TODAY, kind=kind)
        try:
            view.set_user(USER)
            assert [view.tabs.tabText(i) for i in range(3)] == ["세션 총점", "활동별 점수", "청각 요소별"]
            view.set_mode("all")
            view.set_range_mode("month")
            assert view.month == (2026, 10) and view.slots()[-1].date == "2026-10-29"
            view.draw_all()
            assert [s.label for s in view.slots() if s.point] == ["10/27-1"]  # 세션 표시 방식도 같다
            view.step_month(-1)
            assert all(s.point is None for s in view.slots())
        finally:
            view.close()


def test_empty_message_names_the_kind(tmp_path):
    for kind, word in (("normal", "일반"), ("test", "테스트"), ("demo", "시연")):
        view = TrendGraphView(tmp_path / "x", today=TODAY, kind=kind)
        try:
            view.set_user("nobody")
            assert f"{word} 기록이 없습니다" in view.note.text()
        finally:
            view.close()


# ------------------------------------------------------------------ 청각 요소별 탭의 체크박스
def _line_labels(ax):
    return {c.get_label() for c in ax.collections if c.get_label() and not c.get_label().startswith("_")}


def test_element_and_rt_checkboxes_start_checked_and_add_or_remove_lines(world):
    view = _view(world)
    try:
        view.tabs.setCurrentIndex(2)
        assert all(c.isChecked() for c in view.element_checks.values()) and all(c.isChecked() for c in view.rt_checks.values())  # 처음에는 모두 체크
        assert list(view.element_checks) == ["selective", "sustained", "switching", "inhibition", "working_memory", "processing_speed"] and list(view.rt_checks) == ["voice_response", "cheonggi_baekgi", "song_word"]
        top = next(a for a in view.element_canvas.figure.axes if a.get_ylabel().startswith("요소"))
        assert {"청각적 선택적 주의력", "청각적 작업기억력"} <= _line_labels(top)
        view.element_checks["selective"].setChecked(False)
        top = next(a for a in view.element_canvas.figure.axes if a.get_ylabel().startswith("요소"))
        labels = _line_labels(top)
        assert "청각적 선택적 주의력" not in labels and "청각적 지속적 주의력" in labels and "청각적 작업기억력" in labels
        view.element_checks["selective"].setChecked(True)
        top = next(a for a in view.element_canvas.figure.axes if a.get_ylabel().startswith("요소"))
        assert "청각적 선택적 주의력" in _line_labels(top)
        bottom = next(a for a in view.element_canvas.figure.axes if a.get_ylabel().startswith("반응시간"))
        assert "노래 속 단어 찾기" in _line_labels(bottom)
        view.rt_checks["song_word"].setChecked(False)
        bottom = next(a for a in view.element_canvas.figure.axes if a.get_ylabel().startswith("반응시간"))
        assert "노래 속 단어 찾기" not in _line_labels(bottom)
        assert view.visible_rt == {"voice_response", "cheonggi_baekgi"}
    finally:
        view.close()


def test_checkboxes_work_in_the_test_and_demo_trends_too(tmp_path):
    _normal, test, demo = _kind_world(tmp_path)
    for kind, data in (("test", test), ("demo", demo)):
        view = TrendGraphView(data, today=TODAY, kind=kind)
        try:
            view.set_user(USER)
            view.tabs.setCurrentIndex(2)
            assert all(c.isChecked() for c in list(view.element_checks.values()) + list(view.rt_checks.values()))
            view.element_checks["processing_speed"].setChecked(False)
            top = next(a for a in view.element_canvas.figure.axes if a.get_ylabel().startswith("요소"))
            assert not any(label.startswith("processing_speed") for label in _line_labels(top)), kind
        finally:
            view.close()
