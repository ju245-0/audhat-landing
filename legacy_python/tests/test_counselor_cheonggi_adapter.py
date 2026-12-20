"""지시키 누르기 상담가 어댑터: 11개 화면 바인딩, 탐색 지표 비표시, 데이터 부족, 한계 문구 가드."""
from datetime import datetime
from types import SimpleNamespace

import pytest
from PyQt5.QtWidgets import QApplication

from cheonggi_baekgi_helpers import FakePlayback, FakeTime, RecordingTTS, make_manifest, run_full_session
from core.integration.adapters.cheonggi_baekgi import CheonggiBaekgiRunner
from core.integration.bootstrap import build_registry, build_report_service
from core.integration.plans import make_plan
from core.integration.services import build_services
from core.integration.storage import IntegrationStore
from counselor_fixtures import widget_texts
from report.interpretation_guard import find_blacklisted_term
from ui.counselor import labels
from ui.counselor.adapters.cheonggi_baekgi import ERROR_CATEGORIES, CheonggiBaekgiReportAdapter
from ui.counselor.main_window import CounselorMainWindow

_APP = QApplication.instance() or QApplication([])
USER = "u1"


@pytest.fixture
def saved(tmp_path):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    ft, pb = FakeTime(), FakePlayback()
    runner = CheonggiBaekgiRunner(
        make_plan("cheonggi_baekgi", "DAY1", USER, 2), build_services(tts=RecordingTTS()), store=store,
        now=datetime.now,
        window_kwargs=dict(manifest=make_manifest(), playback=pb, scheduler=ft, clock=ft, seed=7,
                           sessions_dir=tmp_path / "cb",
                           output_device_info={"name": "Test Speaker", "bluetooth_guess": False}))
    runner.start()
    run_full_session(runner.widget(), ft, pb)
    runner.stop()
    return store, runner


def _window(store, runner):
    service = build_report_service(build_registry(store=store), store)
    return CounselorMainWindow(USER, runner.session_id, service=service, activity_id="cheonggi_baekgi")


def _all_text(win) -> str:
    parts = []
    for index in range(win.stack.count() - 1):  # 마지막은 새 채점 화면(고정 제목에 "판정" 사용): test_counselor_scoring_screen에서 확인
        data = widget_texts(win.stack.widget(index))
        parts += data["labels"]
        parts += [cell for table in data["tables"] for row in table["rows"] for cell in row]
        parts += [h for table in data["tables"] for h in table["header"]]
    return "\n".join(parts)


def test_all_screens_bind_and_tab_opens(saved):
    store, runner = saved
    win = _window(store, runner)
    try:
        assert win.tab_buttons["cheonggi_baekgi"].isEnabled()
        assert win.stack.count() == len(labels.NAV_ITEMS)
        for index in range(win.stack.count()):
            win.stack.setCurrentIndex(index)
            win.stack.currentWidget().show()
            _APP.processEvents()
        text = _all_text(win)
        assert "지시 정확도" in text and "정렬 실패율" in text
    finally:
        win.close()


def test_exploratory_metrics_are_stored_but_never_displayed(saved):
    store, runner = saved
    win = _window(store, runner)
    try:
        text = _all_text(win)
        for banned in ("IKI", "Space 지연", "Space latency", "space_latency", "violation_timing", "부정 표현 전 입력"):
            assert banned not in text
        names = {m.id for m in CheonggiBaekgiReportAdapter.metrics}
        assert not names & {"iki", "space_latency", "negation_violation_timing"}
    finally:
        win.close()


def test_rt_variability_shows_insufficient_data_below_ten(monkeypatch):
    from ui.counselor.adapters import cheonggi_baekgi as module

    monkeypatch.setattr(module, "_agg", lambda ctx: {"rt_n": 9, "rt_sd": None, "rt_cv": None})
    value = module._rt_variability(None)
    assert value.text is None and "데이터 부족" in value.unavailable_reason and "9개" in value.unavailable_reason
    monkeypatch.setattr(module, "_agg", lambda ctx: {"rt_n": 12, "rt_sd": 80.0, "rt_cv": 0.2})
    assert "SD 80ms" in module._rt_variability(None).text


def test_limitation_texts_and_templates_pass_the_guard_and_use_reference_wording():
    adapter = CheonggiBaekgiReportAdapter()
    assert adapter.limitation_texts
    for text in adapter.limitation_texts:
        assert find_blacklisted_term(text) is None, text
        assert "선별용" not in text
    assert {e.semantic_category for e in ERROR_CATEGORIES} <= {"omission", "commission", "substitution", "ordering", "other"}


def test_example_trial_is_distinguished_from_practice_in_the_counselor_raw_table():
    from activities.cheonggi_baekgi.schema import TrialRecord

    example = TrialRecord(
        userid=USER, sessionid="example", dayindex=1, activityid="cheonggi_baekgi", blockindex=0, trialindex=0,
        is_practice=True, item_id="cb_F2_nJ1_J1", dsl="F2,~J1,J1", condition="negation", num_actions=3,
        num_negations=1, num_positive_actions=2, num_keypresses=3, sequence_length=6, num_unique_keys=2,
        target_events="FF␣␣J", target_keys="FFJ", clauses=[], tags=["예제"],
    )
    adapter = CheonggiBaekgiReportAdapter()
    adapter.native_trials = lambda _ctx: [example]

    headers, rows = adapter.raw_table(SimpleNamespace(session_id="example", trials=[]))

    assert headers[:2] == ["문항", "구분"]
    assert rows[0][:2] == ["예제", "예제"]


def test_displayed_screens_contain_no_blacklisted_terms(saved):
    store, runner = saved
    win = _window(store, runner)
    try:
        text = _all_text(win)
        for line in text.splitlines():
            if "본 도구는" in line or "의학적" in line:  # 고정 면책 문구는 그대로 둔다
                continue
            assert find_blacklisted_term(line) is None, line
        assert "선별용" not in text
    finally:
        win.close()
