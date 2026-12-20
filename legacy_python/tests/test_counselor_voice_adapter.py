"""목소리 반응하기 상담가 어댑터: 11개 화면 바인딩, 점 지도 재사용, 입력 중복 표시, 한계 문구 가드."""
import pytest
from PyQt5.QtWidgets import QApplication

from core.integration.adapters.voice_response import DUPLICATE_LABEL
from core.integration.bootstrap import build_registry, build_report_service
from counselor_fixtures import widget_texts
from report.interpretation_guard import find_blacklisted_term
from reports.view_session import ProblemPanel
from ui.counselor import labels
from ui.counselor.adapters.voice_response import ERROR_CATEGORIES, VoiceResponseReportAdapter
from ui.counselor.main_window import CounselorMainWindow
from voice_response_helpers import drive, make_runner

_APP = QApplication.instance() or QApplication([])


def _saved(tmp_path, monkeypatch, policy=None):
    runner, window, store, log, *_ = make_runner(tmp_path, monkeypatch, policy)
    drive(runner, window)
    runner.stop()
    return runner, store


def _window(runner, store):
    service = build_report_service(build_registry(store=store), store)
    return CounselorMainWindow("u1", runner.session_id, service=service, activity_id="voice_response")


def _text(win) -> str:
    parts = []
    for index in range(win.stack.count() - 1):  # 마지막은 새 채점 화면(고정 제목에 "판정" 사용): test_counselor_scoring_screen에서 확인
        data = widget_texts(win.stack.widget(index))
        parts += data["labels"]
        parts += [cell for table in data["tables"] for row in table["rows"] for cell in row]
    return "\n".join(parts)


def _duplicate_policy(problem_index, utterance):
    if utterance.is_transition:
        return [(utterance.correct_key, 400.0), (utterance.correct_key, 400.4)]
    return []


def test_all_screens_bind_and_the_new_tab_opens(tmp_path, monkeypatch):
    runner, store = _saved(tmp_path, monkeypatch)
    win = _window(runner, store)
    try:
        assert win.tab_buttons["voice_response"].isEnabled() and win.activity_id == "voice_response"
        assert win.stack.count() == len(labels.NAV_ITEMS)
        for index in range(win.stack.count()):
            win.stack.setCurrentIndex(index)
            _APP.processEvents()
        text = _text(win)
        assert "화자 전환 정반응률" in text and DUPLICATE_LABEL not in text
        assert "100%" in text
    finally:
        win.close()


def test_trial_detail_reuses_the_dot_map_viewer(tmp_path, monkeypatch):
    runner, store = _saved(tmp_path, monkeypatch)
    win = _window(runner, store)
    try:
        adapter = win.ctx.adapter
        assert isinstance(adapter, VoiceResponseReportAdapter)
        widget = adapter.trial_detail_widget(win.ctx, win.ctx.trials[0].trial_index)
        panels = widget.findChildren(ProblemPanel)
        assert len(panels) == 1
        problem = win.ctx.summary.metrics["problems"][0]
        assert len(panels[0].utterances) == len(problem["utterances"])
        assert any(panels[0].presses_by_utt.values())  # 입력 점이 있다
        headers, rows, _ = adapter.trial_table(win.ctx)
        assert rows[0][4] == "정답" and rows[0][5].endswith("ms")
        detail_panels = adapter.detail_panels(win.ctx)
        assert len(detail_panels) == 4
    finally:
        win.close()


def test_duplicate_session_shows_uninterpretable_for_rt_accuracy_and_additional_errors(tmp_path, monkeypatch):
    runner, store = _saved(tmp_path, monkeypatch, _duplicate_policy)
    win = _window(runner, store)
    try:
        text = _text(win)
        assert DUPLICATE_LABEL in text
        adapter = win.ctx.adapter
        headers, rows, _ = adapter.trial_table(win.ctx)
        assert all(row[4] == DUPLICATE_LABEL and row[5] == DUPLICATE_LABEL and row[6] == DUPLICATE_LABEL for row in rows)
        spec = {m.id: m for m in adapter.metrics}
        for name in ("transition_accuracy", "rt_correct", "additional_errors"):
            value = adapter.metric_value(spec[name], win.ctx)
            assert value.unavailable_reason == DUPLICATE_LABEL and value.text is None and value.value is None
        assert adapter.error_distribution(win.ctx) == [] and adapter.observations(win.ctx) == []
        assert adapter.trend_value(win.ctx) is None
        assert adapter.overview_warnings(win.ctx)
        # 원자료 보기는 저장된 값을 그대로 보여 준다
        raw_headers, raw_rows = adapter.raw_table(win.ctx)
        assert any("@" in row[-1] for row in raw_rows)
    finally:
        win.close()


def test_late_correct_has_its_own_ratio_and_label(tmp_path, monkeypatch):
    runner, store = _saved(tmp_path, monkeypatch,
                           lambda i, u: [(u.correct_key, 900.0)] if u.is_transition else [])
    win = _window(runner, store)
    try:
        adapter = win.ctx.adapter
        spec = {m.id: m for m in adapter.metrics}
        assert adapter.metric_value(spec["transition_accuracy"], win.ctx).value == 0.0
        assert adapter.metric_value(spec["late_correct_rate"], win.ctx).value == 100.0
        headers, rows, _ = adapter.trial_table(win.ctx)
        assert rows[0][4] == "늦은 정답"
        assert any("늦게" in text for text, _ in adapter.observations(win.ctx))
    finally:
        win.close()


def test_limitation_texts_templates_and_displayed_text_pass_the_guard(tmp_path, monkeypatch):
    adapter = VoiceResponseReportAdapter()
    for text in adapter.limitation_texts:
        assert find_blacklisted_term(text) is None and "선별용" not in text, text
    assert {e.semantic_category for e in ERROR_CATEGORIES} <= {"correct", "omission", "commission", "substitution", "ordering", "other"}
    runner, store = _saved(tmp_path, monkeypatch, lambda i, u: [(u.correct_key, 900.0)] if u.is_transition else [])
    win = _window(runner, store)
    try:
        for line in _text(win).splitlines():
            if "본 도구는" in line or "의학적" in line:
                continue
            assert find_blacklisted_term(line) is None, line
        for text, _ in adapter.observations(win.ctx):
            assert find_blacklisted_term(text) is None
    finally:
        win.close()
