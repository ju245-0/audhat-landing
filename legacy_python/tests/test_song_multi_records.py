"""노래 속 단어 찾기: 한 세션에서 여러 곡을 해도 곡별 기록(scoring 포함)이 한 세션 폴더에 모두 저장되고, 상담가 화면에 곡별로 보인다."""
import json
import sys
import time
from pathlib import Path

import pytest
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from test_integration_song_word import META, ON_TIME, FakePlayer  # noqa: E402

from core.integration import test_mode as tm  # noqa: E402
from core.integration.adapters.song_word import SongWordRunner  # noqa: E402
from core.integration.plans import make_plan  # noqa: E402
from core.integration.services import build_services  # noqa: E402
from core.integration.storage import IntegrationStore, ReportRepository  # noqa: E402
from core.scoring import records  # noqa: E402
from core.scoring.user_view import activity_card  # noqa: E402
from ui.counselor.main_window import CounselorMainWindow  # noqa: E402
from ui.counselor.screen_scoring import ScoringScreen  # noqa: E402

_APP = QApplication.instance() or QApplication([])
USER = "multi_user"


def _pack_root(tmp_path, names=("song_a", "song_b")):
    root = tmp_path / "packs"
    for name in names:
        folder = root / name
        folder.mkdir(parents=True)
        (folder / "a.mp3").write_bytes(b"x")
        (folder / "meta.json").write_text(json.dumps({**META, "pack_id": name, "title": name}), encoding="utf-8")
    return root


def _run(tmp_path, store, test_mode=False, blocks=2, per_block=1, reports=("5", "4")):
    plan = make_plan("song_word", "DAY1", USER, 1)
    plan.block_count, plan.trials_per_block = blocks, per_block
    if test_mode:
        plan.settings_snapshot["test_mode"] = True
    player = FakePlayer(ON_TIME)
    runner = SongWordRunner(plan, build_services(tts=None), store=store, pack_root=_pack_root(tmp_path), cfg=None,
                            window_kwargs={"grace_ms": 20, "audio_player": player})
    player.window = runner.widget()
    window = runner.widget()
    runner.start()
    runner.begin()
    for number in range(blocks * per_block):
        end = time.time() + 5
        while time.time() < end and window.stack.currentWidget() is not window.report_screen:
            _APP.processEvents()
            QTest.qWait(5)
        assert window.stack.currentWidget() is window.report_screen
        window.submit_report(reports[number])
        if (number + 1) % per_block == 0:
            runner.continue_after_block()
    end = time.time() + 3
    while time.time() < end and runner.result is None:
        _APP.processEvents()
        QTest.qWait(5)
    assert runner.result is not None
    return runner


def _folder(store, runner):
    return store.session_dir(USER, runner.result.ended_at[:10], "song_word", runner.session_id)


def test_every_song_is_saved_inside_the_same_session_folder_with_its_own_scoring_record(tmp_path):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    runner = _run(tmp_path, store)
    folder = _folder(store, runner)
    assert records.record_parts(folder) == [1, 2]  # scoring.json + scoring_2.json
    assert (folder / "scoring.json").exists() and (folder / "scoring_2.json").exists()
    siblings = [p.name for p in folder.parent.iterdir()]
    assert not [n for n in siblings if "-s2" in n or n.startswith("song_word-")], siblings  # 따로 빠지는 폴더가 없다
    first, second = records.load_record(folder, 1), records.load_record(folder, 2)
    assert first["audio_pack"]["id"] == "song_a" and second["audio_pack"]["id"] == "song_b"
    assert first["raw"]["report"]["reported"] == 5 and second["raw"]["report"]["reported"] == 4
    assert first["session_id"] == second["session_id"] == runner.session_id
    runner.stop()


def test_trials_and_summary_cover_all_songs_with_song_numbers_and_block_summaries(tmp_path):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    runner = _run(tmp_path, store)
    assert runner.result.settings_snapshot["packs"][0]["id"] == "song_a" and runner.result.completed_blocks == 2
    loaded = ReportRepository(store).load(USER, "song_word", runner.session_id)
    assert {t.item_index for t in loaded.trials} == {1, 2} and {t.condition["pack_id"] for t in loaded.trials} == {"song_a", "song_b"}
    assert [b.block_index for b in loaded.summary.blocks] == [1, 2]
    assert loaded.summary.metrics["songs"] == 2 and len(loaded.summary.metrics["reports"]) == 2
    runner.stop()


def test_counselor_scoring_screen_lists_the_songs_and_switches_between_them(tmp_path):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    runner = _run(tmp_path, store)
    service = __import__("core.integration.bootstrap", fromlist=["build_report_service"]).build_report_service(
        __import__("core.integration.bootstrap", fromlist=["build_registry"]).build_registry(store=store), store)
    window = CounselorMainWindow(USER, runner.session_id, service=service, activity_id="song_word")
    try:
        screen = next(w for w in (window.stack.widget(i) for i in range(window.stack.count())) if isinstance(w, ScoringScreen))
        assert screen.parts == [1, 2] and screen.song_combo is not None and screen.song_combo.count() == 2
        assert "song_a" in screen.song_combo.itemText(0) and "song_b" in screen.song_combo.itemText(1)
        first_report = screen.record["raw"]["report"]["reported"]
        screen.song_combo.setCurrentIndex(1)  # 두 번째 곡
        assert screen.part == 2 and screen.record["raw"]["report"]["reported"] != first_report
        screen.apply_correction("T2000", "confirm_hold")  # 정정은 그 곡의 정정 파일에만 쌓인다
        folder = screen.folder
        assert (folder / "scoring_corrections_2.json").exists() and not (folder / "scoring_corrections.json").exists()
    finally:
        window.close()
    runner.stop()


def test_user_card_combines_the_songs_and_weekly_evaluation_counts_each_song(tmp_path):
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    runner = _run(tmp_path, store)
    card = activity_card(ReportRepository(store), USER, "song_word", runner.session_id)
    assert card is not None and card["percent"] is not None
    assert any("알맞게 누른 횟수" in line for line in card["lines"])
    from datetime import date

    from core.scoring.engine import load_config
    from core.scoring.weekly import load_session_evaluations

    day = date.fromisoformat(runner.result.ended_at[:10])
    evaluations = load_session_evaluations(ReportRepository(store), USER, day, day, load_config(), ("song_word",))
    assert sorted(e["part"] for e in evaluations) == [1, 2]
    runner.stop()


def test_the_same_works_in_test_mode_with_the_separate_test_store(tmp_path):
    store = tm.test_store(tmp_path / "test_root")
    runner = _run(tmp_path, store, test_mode=True, blocks=1, per_block=2)
    folder = _folder(store, runner)
    assert records.record_parts(folder) == [1, 2] and records.load_record(folder, 2)["test_mode"] is True
    assert runner.result.test_mode and tmp_path / "test_root" in folder.parents  # 테스트 저장소 안에 모두 있다
    loaded = ReportRepository(store, include_test=True).load(USER, "song_word", runner.session_id)
    assert {t.item_index for t in loaded.trials} == {1, 2}
    assert [b.block_index for b in loaded.summary.blocks] == [1]  # 블록 1개에 곡 2개
    runner.stop()
