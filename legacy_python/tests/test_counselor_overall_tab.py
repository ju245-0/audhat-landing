"""10단계: 상담가 "전체" 탭(최소 구현)."""
from datetime import datetime

import pytest

from PyQt5.QtWidgets import QApplication

from core.daily.daily_repository import append_mood_check, save_participation_rating, save_today_plan
from core.daily.daily_schema import MoodCheck, ParticipationRating, PlannedActivity, TodayPlan
from core.integration.bootstrap import build_registry, build_report_service
from core.integration.overall import _guarded
from core.integration.storage import IntegrationStore
from counselor_fixtures import widget_texts
from report.interpretation_guard import find_blacklisted_term
from test_integration_four_activities_flow import _run_two_days, real_environment, stub_persistence  # noqa: F401
from ui.counselor import labels
from ui.counselor.main_window import OVERALL_TAB_ID, CounselorMainWindow
from ui.counselor.screen_overall import OverallScreen

_APP = QApplication.instance() or QApplication([])


def test_overall_tab_summarizes_two_days_without_scores_sums_or_rankings(tmp_path, monkeypatch):
    store, registry, hardware, calls = real_environment(tmp_path, monkeypatch)
    _run_two_days(tmp_path, monkeypatch, store, registry, hardware, "real", object())
    daily = tmp_path / "daily"
    for index, activity_id in enumerate(("dictation", "recall_answer", "cheonggi_baekgi")):
        session = f"DAY{index}"
        save_today_plan(TodayPlan(session, "u1", [PlannedActivity(activity_id, 1, 1)]), daily)
        append_mood_check(MoodCheck(session, activity_id, f"I{index}", "good" if index < 2 else "tired",
                                    datetime.now().isoformat()), "u1", daily)
        save_participation_rating(ParticipationRating(session, "u1", 4 if index else 5, ["집중해서 참여했어요"],
                                                      "ADHD 같아요" if index == 0 else None), daily)

    service = build_report_service(build_registry(store=store), store)
    win = CounselorMainWindow("u1", None, service=service, daily_dir=daily, today="2026-10-09")
    try:
        assert list(win.tab_buttons)[0] == OVERALL_TAB_ID and win.tab_buttons[OVERALL_TAB_ID].text() == "전체"  # 맨 앞
        win.tab_buttons[OVERALL_TAB_ID].click()
        assert win.activity_id == OVERALL_TAB_ID and win.stack.count() == 1
        assert isinstance(win.stack.currentWidget(), OverallScreen)
        assert not win.sidebar.isEnabled() and not win.session_selector.isEnabled()
        summary = win.overall_summary

        # 1. 주기 구성과 완료 분량
        assert summary.cycle_index == 1 and len(summary.day_rows) == 6
        assert {r.date for r in summary.day_rows} == {"2026-10-08", "2026-10-09"}
        assert all(r.status == "completed" and r.completed_blocks == r.planned_blocks for r in summary.day_rows)
        assert {r.is_today for r in summary.day_rows if r.date == "2026-10-09"} == {True}
        # 2. planner 배분표: 활동 5개, 첫 주기 균등 하한선(21칸 / (3x5+여유분 2) x 3 = 3.7일), 계획 합 6일
        assert [r.activity_id for r in summary.planner_rows] == ["dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word"]
        assert all(r.lower_bound == pytest.approx(21 / 17 * 3) and r.lower_bound_days == 3 for r in summary.planner_rows)
        assert sum(r.planned_days for r in summary.planner_rows) == 6
        assert sum(r.completed_days for r in summary.planner_rows) == 6
        assert all(abs(r.remaining - (r.lower_bound - r.planned_days)) < 1e-9 for r in summary.planner_rows)
        # 3. 선호 선택 기록
        assert [h["date"] for h in summary.preference_history] == ["2026-10-08", "2026-10-09"]  # 선호 선택 기록이 다시 쌓인다
        # 5. 활동별 품질
        by = {q.activity_id: q for q in summary.quality_rows}
        assert set(by) == {"dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word",
                           "cheongbaek_flags", "shape_direction_switch", "listening_in_noise"}  # v2: 새 활동 3개(기록 0)
        assert sum(q.sessions for q in by.values()) == 6
        assert all(q.total_trials > 0 for q in by.values() if q.sessions)
        # 4. 자기보고: 가드를 거쳤고 자유 의견 원문은 보이지 않는다
        text = "\n".join(summary.selfreport_lines)
        assert "이전 기분 평가 기록(이전 흥미도 평가) 3건" in text and "활동 참여도 평가 6건" in text and "참여 평가 3회" in text and "평균 4.3점" in text
        assert "ADHD" not in text and "자유 의견이 남은 평가 1회" in text
        assert all(find_blacklisted_term(line) is None for line in summary.selfreport_lines)
        assert _guarded(["진단 결과입니다", "기록이 있음"]) == ["기록이 있음"]

        shown = widget_texts(win.stack.currentWidget())
        every = "\n".join(shown["labels"] + [c for t in shown["tables"] for row in t["rows"] for c in row])
        headers = {h for t in shown["tables"] for h in t["header"]}
        assert not any(word in h for h in headers for word in ("점수", "정확도", "순위", "합계", "평균"))  # 점수·순위 열이 없다
        assert "ADHD" not in every and "받아 말하기" in every and "목소리 반응하기" in every

        # 활동 탭으로 이동하면 평소처럼 열리고, 다시 전체로 돌아올 수 있다
        win.tab_buttons["cheonggi_baekgi"].click()
        assert win.sidebar.isEnabled() and win.session_selector.isEnabled() and win.stack.count() == len(labels.NAV_ITEMS)
        win.tab_buttons["voice_response"].click()
        assert win.stack.count() == len(labels.NAV_ITEMS)
        win.tab_buttons[OVERALL_TAB_ID].click()
        assert win.stack.count() == 1 and win.ctx is None
    finally:
        win.close()


def test_overall_tab_opens_for_a_user_without_any_data(tmp_path):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    service = build_report_service(build_registry(store=store), store)
    win = CounselorMainWindow("nobody", None, service=service, daily_dir=tmp_path / "daily")
    try:
        assert win.tab_buttons[OVERALL_TAB_ID].isEnabled()
        win.tab_buttons[OVERALL_TAB_ID].click()
        summary = win.overall_summary
        assert summary.day_rows == [] and summary.preference_history == []
        assert all(r.planned_days == 0 for r in summary.planner_rows)
        assert "참여도 평가 기록이 없음" in summary.selfreport_lines and "참여 평가 기록이 없음" in summary.selfreport_lines
    finally:
        win.close()
