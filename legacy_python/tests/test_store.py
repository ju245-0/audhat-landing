"""저장 계층(core.store): 계정(ID만), 문항 단위 즉시 저장, 중단 표기("no record_중단"), 비정상 종료 정리, 옛 기록(기분 평가) 읽기."""
import json

import pytest
from PyQt5.QtWidgets import QApplication

from core.daily.daily_repository import append_mood_check, save_daily_summary, save_participation_rating, save_today_plan
from core.daily.daily_schema import DailySummary, MoodCheck, ParticipationRating, PlannedActivity, TodayPlan
from core.store import NO_RECORD_INTERRUPTED, FlowSessionRepository
from core.store.accounts import AccountError, AccountRepository
from core.store.catalog import SessionCatalog, session_label
from core.store.legacy import list_legacy_sessions

_APP = QApplication.instance() or QApplication([])
PLAN = [
    {"activity_id": "dictation", "display_name": "받아 말하기", "planned_blocks": 2, "planned_items": 4},
    {"activity_id": "cheonggi_baekgi", "display_name": "지시키 누르기", "planned_blocks": 1, "planned_items": 2},
    {"activity_id": "song_word", "display_name": "노래 속 단어 찾기", "planned_blocks": 1, "planned_items": 1},
]


# ------------------------------------------------------------------ 계정
def test_accounts_are_ids_only_with_a_reserved_password_slot_and_duplicates_are_refused(tmp_path):
    accounts = AccountRepository(tmp_path)
    assert accounts.create("kid_a") is True and accounts.create("kid_a") is False
    stored = json.loads((tmp_path / "accounts.json").read_text(encoding="utf-8"))
    assert stored["accounts"]["kid_a"]["password_hash"] is None  # 나중에 비밀번호를 붙일 자리
    assert accounts.list_ids() == ["kid_a"] and accounts.exists("kid_a")


def test_old_accounts_json_keeps_ids_and_drops_the_password_hashes_and_folders_count_as_ids(tmp_path):
    (tmp_path / "accounts.json").write_text(json.dumps({"dd": "abc123hash", "0000": "def"}), encoding="utf-8")
    (tmp_path / "local_user" / "2026-10-15").mkdir(parents=True)
    for reserved in ("sessions", "recall_answer", "cheonggi_baekgi", "test_mode", "daily", "__pycache__"):
        (tmp_path / reserved).mkdir()
    accounts = AccountRepository(tmp_path)
    assert accounts.list_ids() == ["0000", "dd", "local_user"]
    accounts.create("new_one")
    stored = json.loads((tmp_path / "accounts.json").read_text(encoding="utf-8"))
    assert stored["version"] == 2 and "abc123hash" not in json.dumps(stored)  # 옛 해시는 쓰지 않는다
    assert set(accounts.list_ids()) == {"0000", "dd", "local_user", "new_one"}


def test_non_account_folders_are_not_listed_even_if_registered_by_mistake(tmp_path):
    """계정 목록은 폴더 이름 추측이 아니라 accounts.json + 계정 기록 폴더(plans/flow/날짜 폴더)로 정한다."""
    for name in ("question_bank.d", "audio_packs", "voice_reaction", "no_record_yet"):
        (tmp_path / name).mkdir()
    (tmp_path / "voice_reaction" / "audio").mkdir()
    (tmp_path / "kid_flow" / "flow").mkdir(parents=True)
    (tmp_path / "kid_plan" / "plans").mkdir(parents=True)
    (tmp_path / "accounts.json").write_text(json.dumps({"version": 2, "accounts": {"question_bank.d": {}, "kid_a": {}}}), encoding="utf-8")
    accounts = AccountRepository(tmp_path)
    assert accounts.list_ids() == ["kid_a", "kid_flow", "kid_plan"]


@pytest.mark.parametrize("bad", ["", "  ", "a/b", "..", "sessions", "test_mode", "a b!"])
def test_invalid_ids_are_rejected(tmp_path, bad):
    with pytest.raises(AccountError):
        AccountRepository(tmp_path).create(bad)


# ------------------------------------------------------------------ 즉시 저장
def test_every_item_is_written_to_disk_the_moment_it_is_recorded(tmp_path):
    repo = FlowSessionRepository(tmp_path)
    repo.create_session("u1", "S1", PLAN)
    repo.begin_activity("u1", "S1", "dictation")
    repo.append_item("u1", "S1", "dictation", {"block": 1, "stimulus": "a", "response": "a", "rt_ms": 500.0})
    # 새 저장소 객체(= 다른 프로세스)가 바로 읽을 수 있다
    on_disk = FlowSessionRepository(tmp_path).load("u1", "S1")
    assert on_disk["activities"][0]["items"][0]["stimulus"] == "a" and on_disk["activities"][0]["status"] == "in_progress"
    repo.append_item("u1", "S1", "dictation", {"block": 1, "value": "skip"})
    items = FlowSessionRepository(tmp_path).load("u1", "S1")["activities"][0]["items"]
    assert [i["index"] for i in items] == [1, 2] and items[1]["value"] == "skip" and items[1]["tags"] == []


def test_interest_and_daily_evaluation_are_saved_and_the_session_completes(tmp_path):
    repo = FlowSessionRepository(tmp_path)
    repo.create_session("u1", "S1", PLAN)
    repo.set_participation_level("u1", "S1", "dictation", 5)
    repo.set_daily_evaluation("u1", "S1", "여러 줄\n평가")
    repo.finish_session("u1", "S1")
    record = repo.load("u1", "S1")
    assert record["activities"][0]["participation_level"] == 5 and "interest" not in record["activities"][0] and record["daily_evaluation"]["text"] == "여러 줄\n평가"
    assert record["status"] == "completed"


# ------------------------------------------------------------------ 중단 표기
def test_interruption_fills_every_unwritten_cell_with_no_record_interrupted(tmp_path):
    repo = FlowSessionRepository(tmp_path)
    repo.create_session("u1", "S1", PLAN)
    repo.begin_activity("u1", "S1", "dictation")
    repo.append_item("u1", "S1", "dictation", {"block": 1, "stimulus": "a"})
    repo.finish_activity("u1", "S1", "dictation", "interrupted")
    record = repo.mark_interrupted("u1", "S1")
    first, second, third = record["activities"]
    assert record["status"] == "interrupted" and record["interrupted_reason"] == "user"
    assert first["items"][0]["stimulus"] == "a" and [i["value"] for i in first["items"][1:]] == [NO_RECORD_INTERRUPTED] * 3
    assert second["status"] == third["status"] == NO_RECORD_INTERRUPTED  # 남은 활동
    assert [i["value"] for i in second["items"]] == [NO_RECORD_INTERRUPTED] * 2  # 남은 문항
    assert [a["participation_level"] for a in record["activities"]] == [NO_RECORD_INTERRUPTED] * 3  # 참여도 평가
    assert record["daily_evaluation"] == NO_RECORD_INTERRUPTED  # 오늘의 활동 평가
    assert NO_RECORD_INTERRUPTED == "no record_중단"


def test_interruption_keeps_values_already_recorded_and_a_completed_session_cannot_be_interrupted(tmp_path):
    repo = FlowSessionRepository(tmp_path)
    repo.create_session("u1", "S1", PLAN)
    repo.set_participation_level("u1", "S1", "dictation", 4)
    repo.mark_interrupted("u1", "S1")
    assert repo.load("u1", "S1")["activities"][0]["participation_level"] == 4  # 이미 있던 값은 덮지 않는다
    repo.create_session("u1", "S2", PLAN)
    repo.finish_session("u1", "S2")
    repo.mark_interrupted("u1", "S2")
    assert repo.load("u1", "S2")["status"] == "completed"


def test_abnormal_exit_is_recovered_as_interrupted_with_the_items_that_were_saved(tmp_path):
    repo = FlowSessionRepository(tmp_path)
    repo.create_session("u1", "S1", PLAN)
    repo.begin_activity("u1", "S1", "dictation")
    repo.append_item("u1", "S1", "dictation", {"block": 1, "stimulus": "kept"})
    path = tmp_path / "u1" / "flow" / "S1.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["pid"] = 2_000_000_000  # 이미 없는 프로세스: 앱이 비정상 종료된 상태를 흉내낸다
    path.write_text(json.dumps(data), encoding="utf-8")
    closed = FlowSessionRepository(tmp_path).recover_abandoned()
    assert closed == ["S1"]
    record = FlowSessionRepository(tmp_path).load("u1", "S1")
    assert record["status"] == "interrupted" and record["interrupted_reason"] == "abnormal_exit"
    assert record["activities"][0]["items"][0]["stimulus"] == "kept"  # 마지막으로 저장된 문항까지는 남아 있다
    assert record["daily_evaluation"] == NO_RECORD_INTERRUPTED


def test_a_live_session_of_a_running_process_is_not_recovered(tmp_path):
    repo = FlowSessionRepository(tmp_path)
    repo.create_session("u1", "S1", PLAN)
    assert repo.recover_abandoned(current_pid=-1) == []  # 이 프로세스(pid)가 아직 살아 있다


def test_a_torn_session_file_is_ignored_instead_of_crashing(tmp_path):
    repo = FlowSessionRepository(tmp_path)
    repo.create_session("u1", "S1", PLAN)
    (tmp_path / "u1" / "flow" / "S2.json").write_text("{not json", encoding="utf-8")
    assert [s["session_id"] for s in repo.list_sessions("u1")] == ["S1"]


# ------------------------------------------------------------------ 상담가 조회
def test_catalog_lists_every_account_and_sessions_by_date_with_interrupted_marked(tmp_path):
    accounts = AccountRepository(tmp_path)
    accounts.create("a")
    accounts.create("b")
    repo = FlowSessionRepository(tmp_path)
    times = iter(["2026-10-02T09:00:00", "2026-10-01T09:00:00", "2026-10-03T09:00:00"] * 20)
    repo._now = lambda: next(times)
    repo.create_session("a", "S_B", PLAN, day="2026-10-02")
    repo.create_session("a", "S_A", PLAN, day="2026-10-01")
    repo.mark_interrupted("a", "S_A")
    catalog = SessionCatalog(tmp_path, None)
    assert catalog.user_ids() == ["a", "b"]
    sessions = catalog.sessions("a")
    assert [s["session_id"] for s in sessions] == sorted((s["session_id"] for s in sessions), key=lambda i: next(x["started_at"] for x in sessions if x["session_id"] == i))
    labels = {s["session_id"]: session_label(s) for s in sessions}
    assert "[중단]" in labels["S_A"] and "[중단]" not in labels["S_B"]


def test_legacy_mood_checks_are_still_readable_as_the_old_interest_slot(tmp_path):
    daily = tmp_path / "daily"
    data = tmp_path / "data"
    save_today_plan(TodayPlan("OLD1", "u1", [PlannedActivity("dictation", 3, 3), PlannedActivity("voice_response", 1, 1)]), daily)
    append_mood_check(MoodCheck("OLD1", "dictation", "i1", "good", "2026-10-08T10:00:00"), "u1", daily)
    save_participation_rating(ParticipationRating("OLD1", "u1", 4, ["집중해서 참여했어요"], "총평 글", "2026-10-08T10:30:00"), daily)
    save_daily_summary(DailySummary("OLD1", "u1", "2026-10-08", 1, 0.0, "2026-10-08T10:31:00"), daily)
    folder = data / "u1" / "2026-10-08" / "dictation"
    folder.mkdir(parents=True)
    (folder / "result.json").write_text(json.dumps({"session_id": "X", "day_session_id": "OLD1", "activity_id": "dictation", "status": "completed",
                                                   "started_at": "2026-10-08T10:00:00", "ended_at": "2026-10-08T10:05:00"}), encoding="utf-8")
    (folder / "trials.json").write_text(json.dumps([{"block_index": 1, "stimulus_id": "s1", "outcome_label": "correct",
                                                    "response_delay_sec": 1.2, "score": 100.0}]), encoding="utf-8")
    sessions = list_legacy_sessions("u1", data, daily)
    assert len(sessions) == 1 and sessions[0]["legacy"] and sessions[0]["status"] == "completed"
    first, second = sessions[0]["activities"]
    assert first["legacy_mood"] == {"rating": "good", "label": "좋음"} and first["items"][0]["stimulus"] == "s1"
    assert second["status"] == "no record" and sessions[0]["daily_evaluation"]["text"].startswith("총평 글")
    merged = SessionCatalog(data, daily).sessions("u1")
    assert [s["session_id"] for s in merged] == ["OLD1"]
    from ui.counselor.account_browser import interest_text

    assert interest_text(first) == "기분 평가(이전 기록): 좋음"
