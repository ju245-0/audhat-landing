"""상담가 화면 구조(활동 탭, 세션 선택, 공통 화면, 가드, 분량 표시)."""
from datetime import date

import pytest
from PyQt5.QtWidgets import QApplication, QLabel, QPushButton

from activities.recall_answer.schema import TrialRecord as RecallTrial
from core.integration.adapters.dictation import to_common_summary, to_common_trials
from core.integration.adapters.recall_answer import to_common_trials as recall_common_trials
from core.integration.bootstrap import build_registry, build_report_service
from core.integration.contracts import ActivityPlan, ActivitySessionResult, MetricSpec, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.report import MetricValue, ReportService
from core.integration.schema import CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore, ReportRepository
from report.interpretation_guard import find_blacklisted_term
from counselor_fixtures import SESSION_ID, USER_ID, make_dictation_summary, make_dictation_trials, widget_texts
from ui.counselor import labels
from ui.counselor.adapters.dictation import DictationReportAdapter
from ui.counselor.adapters.recall_answer import RecallAnswerReportAdapter
from ui.counselor.main_window import CounselorMainWindow
from ui.counselor.report_adapter import CounselorReportAdapter
from ui.counselor.sidebar import CounselorSidebar

_APP = QApplication.instance() or QApplication([])


@pytest.fixture
def dictation_patches(monkeypatch):
    trials = make_dictation_trials()
    summary = make_dictation_summary(trials)
    for name in ("ui.counselor.adapters.dictation.load_session_trials", "report.dictation_report.load_session_trials"):
        monkeypatch.setattr(name, lambda session_id, *a, **k: list(trials))
    monkeypatch.setattr("ui.counselor.adapters.dictation.load_session_summary", lambda session_id, *a, **k: summary)
    monkeypatch.setattr("ui.counselor.adapters.dictation.list_session_summaries_for_user", lambda user_id, *a, **k: [summary])
    return trials, summary


def _store(tmp_path):
    return IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")


def _recall_records(session_id="SESSION_20261008_110000_rrr111", user_id=USER_ID):
    def record(i, block, order, status, score, error_type=None, review=False, first_key=1200.0):
        return RecallTrial(
            userid=user_id, sessionid=session_id, dayindex=2, activityid="recall_answer", blockindex=block, trialindex=i,
            order_in_block=order, story_id=f"S0{block}", question_id=f"S0{block}Q{order}", question_type="basic",
            answer_category="object", response_text_raw="사과", response_units=["사과"], matched_units=["u1"] if score else [],
            wrong_unit_types=[], extra_units=[], status=status, error_type=error_type, score=score, needs_review=review,
            t0_ms=1000.0 * i, first_key_ms=1000.0 * i + first_key, submit_ms=1000.0 * i + 3000, first_key_latency_ms=first_key,
            submit_latency_ms=3000.0, typing_duration_ms=1800.0, auto_cut=False, scoring_version="rc-0.1",
            config_snapshot_id="cfg1")

    return [record(1, 1, 1, "correct", 1.0), record(2, 1, 2, "incorrect", 0.0, "not_mentioned"),
            record(3, 2, 1, "correct", 1.0, review=True), record(4, 2, 2, "partial", 0.5, "not_mentioned")]


def _save_recall_session(store, session_id="SESSION_20261008_110000_rrr111", scoring_version="rc-0.1"):
    records = _recall_records(session_id)
    plan = ActivityPlan("recall_answer", "DAY1", USER_ID, 2, 2)
    common = recall_common_trials(records, plan)
    for trial in common:
        trial.scoring_version = scoring_version
    result = ActivitySessionResult(
        "recall_answer", session_id, "DAY1", USER_ID, "completed", 2, 2, "2026-10-08T11:00:00", "2026-10-08T11:03:00",
        180.0, 62.5, "score_rate", QualitySummary(total_trials=4, low_confidence_trials=0),
        None, None, {"volume": {"items_per_block": 1, "blocks": 2}, "block_count": 2, "questions_per_block": 2,
                     "clock_source": "monotonic_ns"}, scoring_version)
    store.save_activity_result("2026-10-08", result, common, CommonSessionSummary("recall_answer", session_id, USER_ID))
    return result


def _window(tmp_path, dictation_patches=None, registry=None, user=USER_ID, session_id=None, activity_id=None):
    store = _store(tmp_path)
    service = build_report_service(registry or build_registry(store=store), store)
    return CounselorMainWindow(user, session_id, service=service, activity_id=activity_id), store, service


# ------------------------------------------------------------------ 이름·탭

def test_sidebar_names_follow_the_renamed_constants():
    assert "원자료 보기" in labels.NAV_ITEMS and "세부 분석" in labels.NAV_ITEMS
    assert "원문 보기" not in labels.NAV_ITEMS and "청각 기억 세부" not in labels.NAV_ITEMS
    assert len(labels.NAV_ITEMS) == 12  # 11개 + 새 채점 체계의 "채점 결과 (참고용 초안)" 화면
    sidebar = CounselorSidebar()
    assert [sidebar.list_widget.item(i).text() for i in range(13)] == labels.NAV_ITEMS + [labels.DISABLED_ITEM_LABEL]


def test_tabs_come_from_the_registry_and_are_enabled_only_with_data(tmp_path, dictation_patches):
    win, store, service = _window(tmp_path)
    try:
        names = {a: b.text() for a, b in win.tab_buttons.items()}
        assert list(names)[0] == "__overall__" and names.pop("__overall__") == "전체" and names.pop("__weights__") == "가중치 현황"  # "전체" 탭은 맨 앞, 항상 열린다
        assert names == {"dictation": "받아 말하기", "recall_answer": "기억하고 답변하기", "cheonggi_baekgi": "지시키 누르기",
                         "voice_response": "목소리 반응하기", "song_word": "노래 속 단어 찾기",
                         "cheongbaek_flags": "청기백기", "shape_direction_switch": "모양 방향 바꾸기", "listening_in_noise": "소음 속 듣기"}  # 이름은 manifest에서 온다 (v2: 새 활동 3개)
        assert win.tab_buttons["dictation"].isEnabled()
        assert all(win.tab_buttons[a].isEnabled() for a in names)  # 기록이 없는 활동도 탭은 열린다("기록 없음")
        win.select_activity("recall_answer")  # 이 사용자는 recall 기록이 없다
        assert "기록 없음" in win.stack.currentWidget().text()
        win.select_activity("dictation")
        assert win.activity_id == "dictation" and win.ctx.legacy  # 통합 이전 기록도 탭에서 열린다
        assert win.subtitle_label.text().startswith("받아 말하기")
    finally:
        win.close()


def test_switching_tabs_rebinds_every_screen_to_the_other_adapter(tmp_path, dictation_patches):
    store = _store(tmp_path)
    _save_recall_session(store)
    win, _, service = _window(tmp_path)
    try:
        assert win.tab_buttons["recall_answer"].isEnabled()
        before = widget_texts(win.screens[labels.IDX_RAW])["tables"][0]["header"]
        assert before == ["문항 번호", "제시 문장", "사용자 응답"]

        win.select_activity("recall_answer")

        assert isinstance(win.ctx.adapter, RecallAnswerReportAdapter)
        assert widget_texts(win.screens[labels.IDX_RAW])["tables"][0]["header"] == ["문항", "정답", "원문 입력", "채점 결과", "오류 후보", "flag"]
        assert win.subtitle_label.text() == "기억하고 답변하기 · scoring_version rc-0.1"
        assert len(win.screens) == len(labels.NAV_ITEMS) and all(win.stack.widget(i) is w for i, w in enumerate(win.screens))
        for index in range(11):  # 11개 화면 모두 예외 없이 바인딩
            win.stack.setCurrentIndex(index)
            widget_texts(win.screens[index])
        from report.interpretation_guard import FIXED_DISCLAIMER

        shown = [t for i in range(11) for t in widget_texts(win.screens[i])["labels"] if t != FIXED_DISCLAIMER]
        assert not any(find_blacklisted_term(t) for t in shown)  # 고정 면책 문구(금지어를 부정하는 문장) 외에는 금지어가 없다
    finally:
        win.close()


def test_session_selector_lists_recorded_and_legacy_sessions_latest_first(tmp_path, dictation_patches):
    store = _store(tmp_path)
    _save_recall_session(store)
    win, _, _ = _window(tmp_path, activity_id="recall_answer")
    try:
        assert win.session_selector.count() == 1
        assert "SESSION_20261008_110000_rrr111" in win.session_selector.itemText(0)
        win.select_activity("dictation")
        assert win.session_selector.count() == 1 and SESSION_ID in win.session_selector.itemText(0)
    finally:
        win.close()


def test_window_without_any_session_data_shows_a_message(tmp_path, monkeypatch):
    monkeypatch.setattr("ui.counselor.adapters.dictation.list_session_summaries_for_user", lambda user_id, *a, **k: [])
    win, _, _ = _window(tmp_path, user="nobody")
    try:
        assert all(b.isEnabled() for b in win.tab_buttons.values())  # 기록이 없어도 모든 탭이 열린다
        assert win.stack.count() == 1 and "데이터가 없습니다" in win.stack.currentWidget().text()
        for activity in ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word"):
            win.select_activity(activity)
            assert win.stack.count() == 1 and "기록 없음" in win.stack.currentWidget().text(), activity
    finally:
        win.close()


# ------------------------------------------------------------------ 분량·문구

def test_integrated_session_shows_recorded_blocks_not_the_current_config(tmp_path, dictation_patches):
    trials, summary = dictation_patches
    store = _store(tmp_path)
    plan = ActivityPlan("dictation", "DAY1", USER_ID, 1, 3, 2)
    quality = QualitySummary(total_trials=6, low_confidence_trials=None)
    result = ActivitySessionResult(
        "dictation", SESSION_ID, "DAY1", USER_ID, "completed", 3, 3, "2026-10-08T10:00:00", "2026-10-08T10:06:00", 360.0,
        81.0, "word_match_rate", quality, None, None,
        {"volume": {"items_per_block": 2, "blocks": 3, "total_items": 6}, "clock_source": "perf_counter"}, "dictation-v2")
    store.save_activity_result("2026-10-08", result, to_common_trials(trials, plan),
                               to_common_summary(summary, trials, plan, quality, {"clock_source": "perf_counter"}))
    win, _, _ = _window(tmp_path, session_id=SESSION_ID)
    try:
        assert not win.ctx.legacy
        labels_ = widget_texts(win.screens[labels.IDX_OVERVIEW])["labels"]
        assert "6/6" in labels_ and "3 / 3" in labels_ and "완료 블록 / 계획 블록" in labels_  # 기록된 분량(현재 config 아님)
        assert "블록 크기 / 전체 블록 수" not in labels_
        assert "미지원" in labels_  # confidence 미지원 표시(0이 아님)
    finally:
        win.close()


def test_small_n_notice_and_exploratory_tag_and_limitations_are_shown(tmp_path, dictation_patches):
    win, _, _ = _window(tmp_path)
    try:
        texts = widget_texts(win.screens[labels.IDX_OVERVIEW])["labels"]
        assert any(t.startswith("문항 수가 적어 참고용입니다(n=6)") for t in texts)
        assert "청각 지속적 주의력 [탐색적 지표]" in texts  # evidence_level "자체 설계"
        assert any("confidence를 지원하지 않아" in t for t in texts)  # 최상단 경고
        assert any("scoring_version" in t for t in texts)
        # 경고가 카드보다 먼저(위에) 나온다
        order = [t for t in texts if "문항 수가 적어" in t or t == "완료 문항 / 전체 문항"]
        assert order[0].startswith("문항 수가 적어")
    finally:
        win.close()


def test_blocks_screen_hides_the_chart_for_a_single_block(tmp_path, dictation_patches):
    trials, summary = dictation_patches
    for trial in trials:
        trial.block_index = 1
    win, _, _ = _window(tmp_path)
    try:
        screen = win.screens[labels.IDX_BLOCKS]
        assert not screen.canvas.isVisibleTo(screen) and screen.single_block_note.isVisibleTo(screen)
        assert len(widget_texts(screen)["tables"][0]["rows"]) == 1
    finally:
        win.close()


# ------------------------------------------------------------------ 해석 불가 / 활동 수행 / 가드

class _PlainAdapter(CounselorReportAdapter):
    activity_id = "cheonggi_baekgi"
    metrics = (
        MetricSpec("broken", "깨진 지표", None, "main", lambda ctx: (_ for _ in ()).throw(ValueError("boom")),
                   ("overview",), "자체 설계", None),
        MetricSpec("missing", "부족한 지표", None, "observe", lambda ctx: MetricValue(unavailable_reason="표본 부족"),
                   ("overview",), "근거 없음", "이 지표는 임시 규칙이라 해석에 한계가 있음"),
    )
    limitation_texts = ("표본이 작아 참고용임",)
    has_observation_templates = True

    def observations(self, ctx):
        return [("ADHD 가능성이 의심됩니다", False), ("정렬 실패율이 높게 관찰됨", False)]


def _plain_session(tmp_path, n_trials=3):
    store = _store(tmp_path)
    registry = ActivityRegistry()
    registry.register(build_manifest("cheonggi_baekgi"), lambda plan, services: None, _PlainAdapter())
    registry.register(build_manifest("song_word"))
    trials = [CommonTrial(USER_ID, "S_PLAIN", "DAY1", "cheonggi_baekgi", i, 1, score=100.0 if i % 2 else 0.0,
                          outcome_label="correct" if i % 2 else "alignment_failed", scoring_version="cb-0.2")
              for i in range(1, n_trials + 1)]
    result = ActivitySessionResult("cheonggi_baekgi", "S_PLAIN", "DAY1", USER_ID, "completed", 1, 1,
                                   "2026-10-08T12:00:00", "2026-10-08T12:01:00", 60.0, None, "x",
                                   QualitySummary(total_trials=n_trials, warnings=["정렬 실패율이 높음"]), None, None,
                                   {"volume": {"items_per_block": n_trials, "blocks": 1}}, "cb-0.2")
    store.save_activity_result("2026-10-08", result, trials, None)
    return store, registry


def test_null_main_domain_shows_activity_bar_and_unavailable_metrics_do_not_crash(tmp_path):
    store, registry = _plain_session(tmp_path, n_trials=12)
    service = ReportService(registry, ReportRepository(store))
    win = CounselorMainWindow(USER_ID, service=service)
    try:
        overview = widget_texts(win.screens[labels.IDX_OVERVIEW])
        assert "활동 수행" in overview["labels"]  # main_domain=None -> "활동 수행" 막대 1개
        assert any(t.startswith("해석 불가") for t in overview["labels"])  # 값이 없으면 만들지 않는다
        assert any("표본 부족" in t for t in overview["labels"])
        assert not any("문항 수가 적어 참고용" in t for t in overview["labels"])  # n=12 >= 임계값
        assert "정렬 실패율이 높음" in overview["labels"]  # 활동의 경고가 개요에 올라온다
        assert win.tab_buttons["song_word"].text().endswith("(준비 중)")
    finally:
        win.close()


def test_guard_blocks_diagnostic_wording_in_the_summary_and_limitations_stay_clean(tmp_path):
    store, registry = _plain_session(tmp_path)
    win = CounselorMainWindow(USER_ID, service=ReportService(registry, ReportRepository(store)))
    try:
        summary = widget_texts(win.screens[labels.IDX_SUMMARY])["labels"]
        assert not any("ADHD" in t or "의심" in t for t in summary)  # 금지어 문구는 노출되지 않는다
        assert any("정렬 실패율이 높게 관찰됨" in t for t in summary)
        assert any("이 요약은 프로그램에서 수집된" in t for t in summary)  # 고정 면책 문구
    finally:
        win.close()


@pytest.mark.parametrize("adapter_class", [DictationReportAdapter, RecallAnswerReportAdapter])
def test_every_adapter_declared_text_passes_the_blacklist(adapter_class):
    adapter = adapter_class()
    texts = list(adapter.limitation_texts) + [m.limitation_text for m in adapter.metrics if m.limitation_text]
    texts += [m.label_ko for m in adapter.metrics]

    assert all(find_blacklisted_term(t) is None for t in texts)


# ------------------------------------------------------------------ 추이: scoring_version 분리 / recall 기본 화면

def test_trend_only_uses_sessions_with_the_same_scoring_version(tmp_path, dictation_patches):
    store = _store(tmp_path)
    _save_recall_session(store, "SESSION_20261001_110000_aaa111", "rc-0.1")
    _save_recall_session(store, "SESSION_20261002_110000_bbb222", "rc-0.2")
    _save_recall_session(store, "SESSION_20261008_110000_ccc333", "rc-0.2")
    win, _, _ = _window(tmp_path, session_id="SESSION_20261008_110000_ccc333", activity_id="recall_answer")
    try:
        trend = win.screens[labels.IDX_TREND]
        assert "scoring_version rc-0.2 세션 2개 기준" in trend.version_note.text()
        assert "다른 scoring_version 세션 1개는 추이에서 제외됨" in trend.version_note.text()
        charts = widget_texts(trend)["charts"][0][0]["lines"][0][1]
        assert charts == [62.5]  # rc-0.2의 두 세션(같은 주)만
    finally:
        win.close()


def test_recall_adapter_marks_unrecorded_fields_as_no_record(tmp_path, dictation_patches):
    store = _store(tmp_path)
    _save_recall_session(store)
    win, _, _ = _window(tmp_path, activity_id="recall_answer")
    try:
        detail = win.screens[labels.IDX_TRIAL_DETAIL]
        texts = widget_texts(detail)["labels"]
        assert "기록 없음" in texts  # 질문 재생 시작~제출, 검토 사유
        overview = widget_texts(win.screens[labels.IDX_OVERVIEW])
        assert "총점/만점 (n=4)" not in overview["labels"]  # main은 막대로, 숫자는 막대 옆 n으로
        assert [62, "62점"] in overview["bars"] or [63, "62점"] in overview["bars"] or any(b[1] == "62점" for b in overview["bars"])
        blocks = widget_texts(win.screens[labels.IDX_BLOCKS])
        assert blocks["tables"][0]["header"][:4] == ["블록", "문항 범위", "점수", "문항 수"]
        compare = widget_texts(win.screens[labels.IDX_DETAIL])["labels"]
        assert any("해당 없음" in t or "표본이 작아" in t for t in compare)
    finally:
        win.close()


def test_voice_policy_banner_only_for_speech_activities(tmp_path, dictation_patches):
    store = _store(tmp_path)
    _save_recall_session(store)
    win, _, _ = _window(tmp_path)
    try:
        dictation_quality = widget_texts(win.screens[labels.IDX_QUALITY])["labels"]
        assert any("음성 원본은 저장하지 않습니다" in t for t in dictation_quality)
        win.select_activity("recall_answer")
        assert not any("음성 원본" in t for t in widget_texts(win.screens[labels.IDX_QUALITY])["labels"])
    finally:
        win.close()


def test_notes_screen_uses_the_selected_session(tmp_path, dictation_patches):
    store = _store(tmp_path)
    _save_recall_session(store)
    win, _, _ = _window(tmp_path, activity_id="recall_answer")
    try:
        notes = win.screens[labels.IDX_NOTES]
        assert notes.session_id == "SESSION_20261008_110000_rrr111" and notes.user_id == USER_ID
    finally:
        win.close()
