"""사용자 결과 확인 화면에 붙는 새 채점 값: 사용자에게 보여줄 값만, 진단·평가·치료 효과 문구 없이, 지난주는 값만 나란히."""
from datetime import date

import pytest
from PyQt5.QtWidgets import QApplication

from core.integration.storage import IntegrationStore, ReportRepository
from core.scoring.user_view import NOTE, USER_FORBIDDEN, activity_card
from report.interpretation_guard import find_blacklisted_term
from scoring_helpers import CFG, save_synthetic_session, voice_raw_sample
from flow_helpers import login_and_start, start_host
from test_integration_daily_flow import _controller, _login_and_start, _registry, recorder  # noqa: F401

_APP = QApplication.instance() or QApplication([])
USER = "uv_user"


def _store(tmp_path):
    return IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")


def _assert_user_safe(lines):
    for line in lines:
        assert find_blacklisted_term(line) is None, line
        assert not any(word in line for word in USER_FORBIDDEN), line


def test_card_shows_counts_first_then_summary_and_previous_week_values_side_by_side(tmp_path):
    store = _store(tmp_path)
    save_synthetic_session(store, USER, "voice_response", "LAST", "2026-10-02", voice_raw_sample(4, extra_press=True))
    save_synthetic_session(store, USER, "voice_response", "NOW", "2026-10-09", voice_raw_sample(4))
    repository = ReportRepository(store)
    card = activity_card(repository, USER, "voice_response", "NOW", date(2026, 10, 9))
    assert isinstance(card["percent"], int) and 0 <= card["percent"] <= 100
    assert card["lines"][0] == "목소리가 바뀐 곳에서 알맞게 누른 횟수: 4 / 4"        # 원자료(맞은 횟수)가 먼저
    assert card["lines"][1] == "누르지 않아도 되는 곳에서 누른 횟수: 0"
    previous = activity_card(repository, USER, "voice_response", "LAST", date(2026, 10, 2))["percent"]
    side_by_side = [line for line in card["lines"] if line.startswith("지난주")]
    assert side_by_side == [f"지난주 같은 활동: {previous}점 · 이번: {card['percent']}점"]  # 해석 없이 값만
    assert card["lines"][-1] == NOTE
    _assert_user_safe(card["lines"])
    assert "COM" not in " ".join(card["lines"]) and "SEL" not in " ".join(card["lines"])  # 상담가용 세부 값은 담지 않는다


def test_card_is_none_without_a_scoring_record_and_has_no_percent_when_data_is_insufficient(tmp_path):
    store = _store(tmp_path)
    assert activity_card(ReportRepository(store), USER, "voice_response", "NOPE", date(2026, 10, 9)) is None
    raw = {"rows": [{"ref": "나는 학교에 간다", "resp": "나는 학교에 간다", "conf": 0.5, "rt": 500}]}  # STT 신뢰도가 낮아 모두 제외
    save_synthetic_session(store, USER, "dictation", "ALN", "2026-10-09", raw)
    card = activity_card(ReportRepository(store), USER, "dictation", "ALN", date(2026, 10, 9))
    assert card["percent"] is None  # 자료 부족: 카드에는 "완료"만 보인다
    _assert_user_safe(card["lines"])


def test_test_session_of_last_week_is_not_used_for_the_previous_week_value(tmp_path):
    store = _store(tmp_path)
    save_synthetic_session(store, USER, "voice_response", "T", "2026-10-02", voice_raw_sample(4, extra_press=True), test_mode=True, status="aborted")
    save_synthetic_session(store, USER, "voice_response", "NOW", "2026-10-09", voice_raw_sample(4))
    card = activity_card(ReportRepository(store, include_test=True), USER, "voice_response", "NOW", date(2026, 10, 9))
    assert not [line for line in card["lines"] if line.startswith("지난주")]


def test_result_reveal_flow_uses_the_new_summary_values_per_activity(tmp_path, recorder):  # noqa: F811
    controller, _tts = _controller(tmp_path, _registry())
    store = controller.integration_store
    login_and_start(controller, USER)
    ids = [e[0] for e in controller.entries]
    for activity_id in ids:
        raw = voice_raw_sample(4)
        if activity_id == "dictation":
            raw = {"rows": [{"ref": "하나 둘 셋", "resp": "하나 둘 셋", "conf": 0.95, "rt": 700}, {"ref": "넷 다섯", "resp": "넷", "conf": 0.95, "rt": 900}]}
        elif activity_id == "recall_answer":
            raw = {"rows": [{"accepted": ["사과"], "resp": "사과", "rt": None, "qtype": "fact", "review": False},
                            {"accepted": ["배"], "resp": "감", "rt": None, "qtype": "inference", "review": False}]}
        elif activity_id == "cheonggi_baekgi":
            raw = {"trials": [{"instr": [{"type": "pos", "key": "F", "count": 1}], "resp": "F", "rt": 500}], "practice_count": 0}
        save_synthetic_session(store, USER, activity_id, f"S_{activity_id}", "2026-10-08", raw)
    for _ in ids:
        start_host(controller)
        controller._runner.complete(score=1.0)  # 옛 점수(1%)는 새 요약이 있으면 쓰이지 않는다
        controller.participation_screen.submitted.emit(4)
    controller.evaluation_screen.submitted.emit("")
    controller.results_ready_screen.confirmed.emit()
    screen = controller.result_screen
    seen = []
    for step in range(len(ids)):
        text, detail = screen.score_label.text(), screen.detail_label.text()
        seen.append((text, detail))
        assert not text.endswith(": 1%")
        _assert_user_safe(detail.split(chr(10)))
        assert NOTE in detail
        if step < len(ids) - 1:
            screen.next_button.click()
    assert all(text.split(": ")[1].endswith("%") for text, _ in seen)
    assert any("맞게 답한 횟수: 1 / 2" in detail for _, detail in seen) or "recall_answer" not in ids
    summary = recorder.summaries[0]
    assert all(r["display_percent"] is not None for r in summary.activity_results)
    controller.close()
