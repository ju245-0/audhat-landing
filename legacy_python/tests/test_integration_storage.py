import json

import pytest

from core.integration.contracts import ActivitySessionResult, QualitySummary
from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore, ReportRepository, StorageError, safe_user_id


def _store(tmp_path):
    return IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")


def _result(session_id="S1", activity="voice_response", started="2026-10-08T10:00:00", status="completed"):
    return ActivitySessionResult(
        activity, session_id, "DAY1", "u1", status, 1, 1, started, "2026-10-08T10:05:00", 300.0, 71.5, "provisional",
        QualitySummary(total_trials=2), None, None, {"clock_source": "perf_counter"}, "vr-1")


def _trials(activity="voice_response"):
    return [CommonTrial("u1", "S1", "DAY1", activity, i, 1, item_index=1, score=100.0 if i == 1 else 0.0,
                        detail={"x": i}) for i in (1, 2)]


def _summary(activity="voice_response"):
    return CommonSessionSummary(activity, "S1", "u1", [CommonBlockSummary(1, 50.0, 2)], {"m": 1}, QualitySummary(),
                                {"clock_source": "perf_counter"})


def test_activity_result_copy_layout_and_roundtrip(tmp_path):
    store = _store(tmp_path)
    folder = store.save_activity_result("2026-10-08", _result(), _trials(), _summary())

    assert folder == tmp_path / "data" / "u1" / "2026-10-08" / "voice_response"
    assert {p.name for p in folder.iterdir()} == {"result.json", "trials.json", "summary.json"}  # 임시 파일이 남지 않는다
    loaded = ReportRepository(store).load("u1", "voice_response", "S1")
    assert loaded.result == _result() and [t.trial_index for t in loaded.trials] == [1, 2]
    assert loaded.summary == _summary() and loaded.session_date == "2026-10-08"
    assert json.loads((folder / "result.json").read_text(encoding="utf-8"))["session_date"] == "2026-10-08"


def test_repository_lists_sessions_oldest_first_and_resolves_aliases(tmp_path):
    store = _store(tmp_path)
    store.save_activity_result("2026-10-09", _result("S2", started="2026-10-09T09:00:00", status="partial"), [], None)
    store.save_activity_result("2026-10-08", _result("S1"), _trials(), _summary())
    repository = ReportRepository(store)

    refs = repository.list_sessions("u1", "voice_reaction")  # 별칭
    assert [(r.session_id, r.status) for r in refs] == [("S1", "completed"), ("S2", "partial")]
    assert repository.has_data("u1", "voice_response") and not repository.has_data("u1", "dictation")
    assert repository.load("u1", "voice_response", "S2").summary is None
    assert repository.list_sessions("nobody", "voice_response") == []
    with pytest.raises(KeyError):
        repository.load("u1", "voice_response", "missing")


def test_unsafe_names_and_collisions_are_rejected(tmp_path):
    store = _store(tmp_path)

    for bad in ("../x", "a/b", "a\b", "", ".."):
        with pytest.raises(StorageError):
            safe_user_id(bad)
    for reserved in ("daily", "sessions", "recall_answer", "accounts.json"):
        with pytest.raises(StorageError, match="collides"):
            store.session_dir(reserved, "2026-10-08", "dictation")
    with pytest.raises(StorageError, match="YYYY-MM-DD"):
        store.session_dir("u1", "20261008", "dictation")
    with pytest.raises(StorageError):
        store.note_path("u1", "../escape")


def test_plans_notes_and_reviews_paths_and_plan_files(tmp_path):
    store = _store(tmp_path)

    assert store.plans_dir("u1") == tmp_path / "data" / "u1" / "plans"
    assert store.selfreport_dir("u1") == tmp_path / "data" / "u1" / "selfreport"
    assert store.note_path("u1", "S1") == tmp_path / "notes" / "u1" / "S1.json"
    assert store.review_path("u1", "S1") == tmp_path / "reviews" / "u1" / "S1.json"
    assert store.load_plan_file("u1", "planner", default={"d": 1}) == {"d": 1}
    store.save_plan_file("u1", "planner", {"cycle": 2})
    assert store.load_plan_file("u1", "planner") == {"cycle": 2}


def test_originals_are_never_touched_by_the_copy_store(tmp_path):
    original = tmp_path / "data" / "sessions" / "SESSION_X.json"
    original.parent.mkdir(parents=True)
    original.write_text('{"keep": true}', encoding="utf-8")

    _store(tmp_path).save_activity_result("2026-10-08", _result(), _trials(), _summary())

    assert json.loads(original.read_text(encoding="utf-8")) == {"keep": True}


def test_a_second_session_on_the_same_day_does_not_overwrite_the_first(tmp_path):
    store = _store(tmp_path)
    first = store.save_activity_result("2026-10-08", _result("S1", started="2026-10-08T09:00:00"), _trials(), _summary())
    second = store.save_activity_result("2026-10-08", _result("S2", started="2026-10-08T15:00:00"), _trials(), _summary())

    assert first == tmp_path / "data" / "u1" / "2026-10-08" / "voice_response"
    assert second == tmp_path / "data" / "u1" / "2026-10-08" / "voice_response-S2"
    repository = ReportRepository(store)
    assert [r.session_id for r in repository.list_sessions("u1", "voice_response")] == ["S1", "S2"]
    assert repository.load("u1", "voice_response", "S1").result.session_id == "S1"
    assert repository.load("u1", "voice_response", "S2").result.session_id == "S2"
    # 같은 세션을 다시 저장하면(예: 부분 결과 -> 최종 결과) 자기 폴더를 덮어쓴다
    store.save_activity_result("2026-10-08", _result("S2", started="2026-10-08T15:00:00", status="partial"), [], None)
    assert repository.load("u1", "voice_response", "S2").result.status == "partial"
    assert len(repository.list_sessions("u1", "voice_response")) == 2
