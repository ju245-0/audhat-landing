"""상담가 "채점 결과(참고용 초안)" 화면: 원자료 먼저, 요소별 값, RT 별도, 판정 보류 확인·정정, 시행별 판정, 테스트 세션 표시."""
import hashlib
from datetime import date

import pytest
from PyQt5.QtWidgets import QApplication, QLabel

from core.integration.storage import IntegrationStore, ReportRepository
from core.scoring import records
from core.scoring.weekly import summarize, weekly_for_user, week_range, load_session_evaluations
from counselor_fixtures import widget_texts
from report.interpretation_guard import render_observation
from scoring_helpers import CFG, ctx_for, save_synthetic_session, voice_raw_sample
from ui.counselor.screen_scoring import DRAFT_BANNER, NO_RECORD, TEST_SESSION_BANNER, ScoringScreen

import pytest as _pytest_v1w  # noqa: E402

pytestmark = _pytest_v1w.mark.usefixtures("v1_like_weights")  # v2: 실제 가중치는 전부 0이라, 요소 계산을 검증하는 이 파일은 테스트 전용 0이 아닌 fixture를 쓴다

_APP = QApplication.instance() or QApplication([])
USER = "sc_user"


def _store(tmp_path):
    return IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")


def _screen(tmp_path, app_activity, raw, session_id="S1", **kwargs):
    store = _store(tmp_path)
    save_synthetic_session(store, USER, app_activity, session_id, "2026-10-08", raw, **kwargs)
    repository = ReportRepository(store, include_test=True)
    return ScoringScreen(ctx_for(USER, app_activity, session_id), repository), repository


def _text(screen):
    data = widget_texts(screen)
    return data["labels"], data["tables"]


# ------------------------------------------------------------------ 구성: 원자료 먼저, 점수는 그 아래 참고 요약
def test_raw_counts_come_before_the_summary_score_and_elements_use_the_four_weighted_names(tmp_path):
    screen, _ = _screen(tmp_path, "voice_response", voice_raw_sample(4, extra_press=True))
    titles = [w.text() for w in screen.findChildren(QLabel) if w.text().startswith(("원자료 건수", "오류 분포", "요소별 값", "반응 시간 (", "활동 요약 점수 ("))]
    assert titles == ["원자료 건수", "오류 분포", "요소별 값 (관찰 대상 기능·수행 요소, 참고용 초안)", "반응 시간 (요소 가중치와 별도 지표)", "활동 요약 점수 (참고 요약)"]
    assert screen.raw_cards["HIT"].value_label.text() == "4" and screen.raw_cards["COM"].value_label.text() == "1"
    assert "참고용 초안" in DRAFT_BANNER
    names = [screen.element_table.item(r, 0).text() for r in range(6)]
    assert names == ["청각적 선택적 주의력", "청각적 지속적 주의력", "청각적 전환 주의력", "청각 기반 억제력", "청각적 작업기억력", "정보처리속도"]  # v2: 요소 6개(MAIN 5 + 보조 구인 1), 이름만 표시
    assert [screen.element_table.item(r, 1).text() for r in (2, 3)] == ["가중치 미설정", "가중치 미설정"]  # fixture에서 가중치가 전부 0인 요소
    assert screen.element_table.item(0, 3).text() not in ("", "-")  # 오류 비율 R
    assert "변동성(CV) -" in screen.rt_label.text() and "자료 부족" in screen.rt_label.text() and "중앙값 400 ms" in screen.rt_label.text()
    dist = {screen.error_table.item(r, 0).text().split()[0]: int(screen.error_table.item(r, 1).text()) for r in range(screen.error_table.rowCount())}
    assert dist == {"COM": 1}
    assert "점 (참고용 초안)" in screen.score_label.text()


def test_rt_is_separate_from_element_weights_and_shown_as_record_only_for_voice_answer_activities(tmp_path):
    raw = {"rows": [{"ref": "하나 둘 셋", "resp": "하나 둘 셋", "conf": 0.95, "rt": 800}, {"ref": "넷 다섯", "resp": "넷", "conf": 0.95, "rt": 1200}]}
    screen, _ = _screen(tmp_path, "dictation", raw)
    text = [w.text() for w in screen.findChildren(QLabel)]
    assert any("발화 시작 지연은 기록만 하며 점수·요소·주간 집계에 쓰지 않습니다" in t for t in text)
    assert screen.evaluation["score"]["rt_penalty"] is None and screen.evaluation["rt"]["record_only"]
    assert screen.raw_cards["DEL"].value_label.text() == "1"


def test_missing_scoring_record_shows_no_record_without_error(tmp_path):
    store = _store(tmp_path)
    save_synthetic_session(store, USER, "voice_response", "S1", "2026-10-08", voice_raw_sample(2))
    folder = ReportRepository(store).session_folder(USER, "voice_response", "S1")
    (folder / records.RECORD_FILE).unlink()  # 이전 버전에서 저장돼 채점 기록이 없는 세션
    screen = ScoringScreen(ctx_for(USER, "voice_response", "S1"), ReportRepository(store))
    assert any(NO_RECORD in w.text() for w in screen.findChildren(QLabel))
    empty = ScoringScreen(ctx_for(USER, "song_word", "none"), ReportRepository(store))  # 노래 속 단어 찾기: 기록 없음
    assert any(NO_RECORD in w.text() for w in empty.findChildren(QLabel))


def test_insufficient_data_is_shown_instead_of_a_score(tmp_path):
    raw = {"rows": [{"ref": "나는 학교에 간다", "resp": "나는 학교에 간다", "conf": 0.5, "rt": 500}]}  # STT 신뢰도가 낮아 모두 제외 -> 유효 기회 없음
    screen, _ = _screen(tmp_path, "dictation", raw)
    assert screen.evaluation["insufficient"] and "유효 기회 없음" in screen.score_label.text()
    assert screen.element_table.item(0, 1).text() == "자료 부족"


def test_song_word_with_null_window_config_is_not_scored():
    from core.scoring.session import evaluate

    record = {"config_activity": "song_word", "activity_id": "song_word", "raw": {"input": {
        "windowMs": None, "lateTolMs": None, "targets": [1000], "nontargets": [3000], "presses": [], "reported": None, "actualCount": 1}}}
    import copy

    cfg = copy.deepcopy(CFG)
    cfg["activities"]["song_word"]["late_hit"]["tolerance_ms"] = None
    # config의 반응 창/늦은 구간 폭이 null이면 점수를 계산하지 않고 자료 부족
    result = evaluate(cfg, {**record, "raw": {"input": {"windowMs": 1000, "lateTolMs": 500, "targets": [1000], "nontargets": [3000],
                                                         "presses": [], "reported": None, "actualCount": 1}}})
    assert result["insufficient"].startswith("자료 부족") and result["score"] is None


# ------------------------------------------------------------------ 판정 보류 확인·정정 · 원본 보존
def test_hold_confirmation_and_correction_flow_keeps_the_original_record(tmp_path):
    raw = {"rows": [{"ref": "나는 오늘 학교에 갔다", "resp": "나는 학교에 갔다", "conf": 0.8, "rt": 900},
                    {"ref": "하나 둘 셋", "resp": "하나 둘 셋", "conf": 0.95, "rt": 700}]}
    screen, repository = _screen(tmp_path, "dictation", raw)
    original = hashlib.sha256((screen.folder / records.RECORD_FILE).read_bytes()).hexdigest()
    assert list(screen.hold_buttons) == ["s1"] and screen.evaluation["n"] == 1 and screen.evaluation["counts"]["DEL"] == 0
    assert any("판정 보류" in w.text() for w in screen.findChildren(QLabel))

    confirm, correct = screen.hold_buttons["s1"]
    confirm.click()  # 확정 -> 자동 채점에 포함
    assert screen.hold_buttons == {} or "s1" not in getattr(screen, "hold_buttons", {})
    assert screen.evaluation["n"] == 2 and screen.evaluation["counts"]["DEL"] == 1 and screen.evaluation["holds"] == []
    screen.apply_correction("s1", "set_outcome", codes=[], note="STT가 잘못 들음")  # 정정: 오류 없음
    assert screen.evaluation["counts"]["DEL"] == 0 and screen.evaluation["score"]["S"] == pytest.approx(100.0)
    assert screen.evaluation["auto_counts"]["DEL"] == 0 and screen.evaluation["auto_counts"]["STT"] == 1  # 원본 자동 분류(보류)는 따로 남는다
    row = next(r for r in screen.evaluation["rows"] if r["item"] == "s1")
    assert row["correction"]["codes"] == [] and row["auto"] == "DEL"
    assert hashlib.sha256((screen.folder / records.RECORD_FILE).read_bytes()).hexdigest() == original  # 원본 불변
    log = records.load_correction_log(screen.folder)
    assert [e["kind"] for e in log] == ["confirm_hold", "set_outcome"] and log[1]["note"] == "STT가 잘못 들음"


def test_per_item_table_lists_auto_and_corrected_classification_for_each_trial(tmp_path):
    screen, _ = _screen(tmp_path, "voice_response", voice_raw_sample(3))
    rows = screen.evaluation["rows"]
    assert len(rows) == 4 and [r["auto"] for r in rows] == ["정상 거부", "HIT", "HIT", "HIT"]
    assert screen.rows_table.rowCount() == 4 and set(screen.correct_buttons) == {r["item"] for r in rows}
    screen.apply_correction(rows[1]["item"], "set_outcome", codes=["OMI"])
    assert screen.rows_table.item(1, 3).text() == "HIT" and screen.rows_table.item(1, 4).text() == "OMI"
    assert screen.evaluation["counts"]["OMI"] == 1 and screen.evaluation["counts"]["HIT"] == 3  # 정반응 건수는 자동 분류 기준 원자료


def test_test_session_is_labeled_and_excluded_from_weekly(tmp_path):
    store = _store(tmp_path)
    save_synthetic_session(store, USER, "voice_response", "REAL", "2026-10-08", voice_raw_sample(4))
    save_synthetic_session(store, USER, "voice_response", "TEST", "2026-10-09", voice_raw_sample(4, extra_press=True), test_mode=True, status="aborted")
    repository = ReportRepository(store, include_test=True)
    screen = ScoringScreen(ctx_for(USER, "voice_response", "TEST"), repository)
    assert any(TEST_SESSION_BANNER in w.text() for w in screen.findChildren(QLabel))
    assert not any(TEST_SESSION_BANNER in w.text() for w in ScoringScreen(ctx_for(USER, "voice_response", "REAL"), repository).findChildren(QLabel))

    start, end = week_range(date(2026, 10, 9))
    sessions = load_session_evaluations(repository, USER, start, end, CFG)
    assert {s["session_id"] for s in sessions} == {"REAL", "TEST"}
    weekly = summarize(CFG, sessions, start, end)
    assert weekly["sessions"] == 1 and weekly["excluded"]["test_sessions"] == 1 and weekly["valid_total"] == 5  # 테스트 세션 제외
    assert weekly["raw_counts"]["voice_response"]["COM"] == 0  # 테스트 세션의 COM은 들어오지 않는다
    # 일반 모드 조회에는 테스트 세션이 아예 나오지 않는다
    assert {s["session_id"] for s in load_session_evaluations(ReportRepository(store), USER, start, end, CFG)} == {"REAL"}


def test_weekly_shows_values_side_by_side_with_previous_week_and_no_interpretation_words(tmp_path):
    store = _store(tmp_path)
    save_synthetic_session(store, USER, "voice_response", "W1", "2026-10-01", voice_raw_sample(4, extra_press=True))
    save_synthetic_session(store, USER, "voice_response", "W2", "2026-10-08", voice_raw_sample(4))
    save_synthetic_session(store, USER, "dictation", "D2", "2026-10-09",
                           {"rows": [{"ref": "하나 둘 셋", "resp": "하나 셋", "conf": 0.95, "rt": 700}]})
    weekly = weekly_for_user(ReportRepository(store), USER, date(2026, 10, 9), CFG)
    this_week, previous = weekly["this_week"], weekly["previous_week"]
    assert this_week["period"] == ["2026-10-05", "2026-10-11"] and previous["period"] == ["2026-09-28", "2026-10-04"]
    assert this_week["days_done"] == ["2026-10-08", "2026-10-09"] and len(this_week["days_missing"]) == 5
    assert set(this_week["elements"]) == {"selective", "sustained", "switching", "inhibition", "working_memory", "processing_speed"}
    assert previous["elements"]["working_memory"] == "자료 부족" and this_week["elements"]["switching"] == "가중치 미설정"
    assert this_week["rt"]["voice_response"]["median"] == 400 and "dictation" not in this_week["rt"]  # 음성 활동 지연은 쓰지 않음
    assert this_week["valid_trials"] == {"voice_response": 5, "dictation": 1} and weekly["compare"] == "values_only"
    for word in ("향상", "악화", "치료 효과"):
        assert word not in str(weekly)
    assert render_observation(DRAFT_BANNER) == DRAFT_BANNER


def test_overall_tab_adds_the_weekly_element_summary_and_shows_song_word_as_no_record(tmp_path):
    from counselor_fixtures import widget_texts as wt
    from core.integration.bootstrap import build_registry, build_report_service
    from ui.counselor.main_window import OVERALL_TAB_ID, CounselorMainWindow

    store = _store(tmp_path)
    save_synthetic_session(store, USER, "voice_response", "W2", "2026-10-08", voice_raw_sample(4))
    save_synthetic_session(store, USER, "voice_response", "T1", "2026-10-09", voice_raw_sample(4, extra_press=True), test_mode=True, status="aborted")
    service = build_report_service(build_registry(store=store), store, include_test=True)
    win = CounselorMainWindow(USER, None, service=service, today="2026-10-09", daily_dir=tmp_path / "daily")
    try:
        win.tab_buttons[OVERALL_TAB_ID].click()
        data = wt(win.stack.currentWidget())
        labels = " ".join(data["labels"])
        from PyQt5.QtWidgets import QGroupBox

        titles = [g.title() for g in win.stack.currentWidget().findChildren(QGroupBox)]
        assert "새 채점 체계 · 주간 요소별 요약 (참고용 초안)" in titles and "테스트 세션 1" in labels and "유효 시행 5개" in labels
        tables = {tuple(t["header"]): t["rows"] for t in data["tables"]}
        elements = tables[("요소", "이번 주", "지난주")]
        assert [r[0] for r in elements] == ["청각적 선택적 주의력", "청각적 지속적 주의력", "청각적 전환 주의력", "청각 기반 억제력", "청각적 작업기억력", "정보처리속도"] and elements[4][2] == "자료 부족" and elements[2][1] == "가중치 미설정"
        raw = {r[0]: r for r in tables[("활동", "원자료 건수(이번 주)", "반응 시간(버튼 활동만, 별도 지표)")]}
        assert raw["노래 속 단어 찾기"][1] == "기록 없음" and raw["받아 말하기"][1] == "기록 없음"  # 기록이 없어도 오류 없이 표시
        assert "HIT 4" in raw["목소리 반응하기"][1] and "COM 1" not in raw["목소리 반응하기"][1]  # 테스트 세션의 COM은 제외
    finally:
        win.close()
