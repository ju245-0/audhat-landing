from types import SimpleNamespace

import pytest
from PyQt5.QtCore import Qt
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication, QWidget

from core.integration.adapters import voice_response as vr
from core.integration.bootstrap import build_registry
from core.integration.plans import make_plan
from core.integration.storage import ReportRepository
from voice_response_helpers import drive, make_runner, read_json

_APP = QApplication.instance() or QApplication([])


def _ev(problem, outcome, transition=True, errors=(), session="S"):
    return SimpleNamespace(
        session_id=session, problem_index=problem, script_id="proto_001", script_speaker="B", tts_voice_id="v",
        is_reference=False, prev_speaker="A", is_first=False, is_transition=transition, correct_key="J" if transition else None,
        primary_outcome=outcome, first_rt_ms=400.0 if outcome else None, additional_errors=list(errors),
        correct_rejection=False, file="x", duration_ms=1000)


def _press(problem, utt, key, t_ms):
    return {"problem_index": problem, "utterance_index": utt, "key": key, "t_ms": t_ms, "rt_ms": 400.0}


# ------------------------------------------------------------------ 순수 규칙

def test_duplicate_input_needs_the_same_key_in_the_same_utterance_within_one_ms():
    assert vr.duplicate_input_suspected([_press(0, 2, "J", 1000.0), _press(0, 2, "J", 1000.8)])
    assert vr.duplicate_input_suspected([_press(0, 2, "J", 1000.0), _press(0, 2, "J", 1001.0)])  # 정확히 1ms
    assert not vr.duplicate_input_suspected([_press(0, 2, "J", 1000.0), _press(0, 2, "J", 1001.5)])
    assert not vr.duplicate_input_suspected([_press(0, 2, "J", 1000.0), _press(0, 2, "F", 1000.2)])  # 다른 키
    assert not vr.duplicate_input_suspected([_press(0, 2, "J", 1000.0), _press(0, 3, "J", 1000.2)])  # 다른 발화
    assert not vr.duplicate_input_suspected([_press(0, 2, "J", 1000.0), _press(1, 2, "J", 1000.2)])  # 다른 문제
    assert not vr.duplicate_input_suspected([])


def test_late_correct_stays_in_the_denominator_but_not_the_numerator():
    events = [_ev(0, "Correct"), _ev(0, "Late_Correct"), _ev(1, "Miss"), _ev(1, "Incorrect")]
    assert vr.allocation_score(events, False) == pytest.approx(25.0)  # 1/4
    assert vr.allocation_score([_ev(0, "Correct"), _ev(0, "Late_Correct")], False) == pytest.approx(50.0)
    with_alarm = events + [_ev(1, None, transition=False, errors=[SimpleNamespace(context="non_transition", key="F", key_relation=None)])]
    assert vr.false_alarm_count(with_alarm) == 1
    assert vr.allocation_score(with_alarm, False) == pytest.approx(100 * 1 / 5)
    assert vr.allocation_score(events, True) is None  # 입력 중복 의심이면 null
    assert vr.allocation_score([_ev(0, None, transition=False)], False) is None


def test_volume_goes_to_the_window_directly_without_patching_module_constants():
    from activities.voice_reaction import config as vr_config

    before = (vr_config.PROBLEMS_PER_BLOCK, vr_config.BLOCKS_PER_SESSION)
    from core.integration.plans import make_plan
    from core.integration.services import build_services
    from tests.cheonggi_baekgi_helpers import RecordingTTS

    plan = make_plan("voice_response", "D", "u", 1)
    plan.block_count = 3
    runner = vr.VoiceResponseRunner(plan, build_services(tts=RecordingTTS()), volume_table={"voice_response": {"items_per_block": 4, "blocks": 3}})
    try:
        requested = 3 * runner.problems_per_block
        assert runner.planned_items <= requested  # 출제 가능한 대본 수를 넘으면 가능한 만큼만
        assert (runner.warnings == []) == (runner.planned_items == requested)
    finally:
        runner.stop()
    assert (vr_config.PROBLEMS_PER_BLOCK, vr_config.BLOCKS_PER_SESSION) == before  # 활동 모듈 상수는 건드리지 않는다


def test_registration_alias_and_manifest():
    registry = build_registry()
    manifest = registry.get("voice_response").manifest
    assert registry.get("voice_reaction").manifest.activity_id == "voice_response"  # 폴더명 별칭
    assert (manifest.block_spec.trials_per_block, manifest.block_spec.blocks_range) == (2, (1, 1))
    assert [m.activity_id for m in registry.list()] == ["dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word",
                                                          "cheongbaek_flags", "shape_direction_switch", "listening_in_noise"]  # v2: 새 활동 3개 등록


# ------------------------------------------------------------------ 통합 실행

def test_integrated_run_completes_and_fills_missing_ids_without_touching_original_files(tmp_path, monkeypatch):
    runner, window, store, log, tts, plays = make_runner(tmp_path, monkeypatch)
    finished = []
    runner.finished.connect(finished.append)
    drive(runner, window)

    assert len(finished) == 1
    result = runner.result
    assert (result.status, result.planned_blocks, result.completed_blocks) == ("completed", 1, 1)
    assert result.activity_id == "voice_response" and result.user_id == "u1" and result.day_session_id == "DAY1"
    assert result.allocation_score == pytest.approx(100.0) and result.allocation_score_basis == "provisional"
    assert result.settings_snapshot["volume"]["items_per_block"] == 2 and result.settings_snapshot["problems_per_block"] == 2
    assert result.settings_snapshot["clock_source"] == "perf_counter" and result.settings_snapshot["duplicate_input_suspected"] is False
    assert len(log) == 2  # 문제 2개 x 블록 1개

    loaded = ReportRepository(store).load("u1", "voice_response", runner.session_id)
    transitions = [u for p in log for u in p.utterances if u.is_transition]
    assert len(loaded.trials) == len(transitions)
    assert [t.trial_index for t in loaded.trials] == list(range(1, len(transitions) + 1))  # trial = 화자 전환 사건
    assert {t.item_index for t in loaded.trials} == {1, 2}  # 문제 번호
    assert all(t.outcome_label == "correct" and t.score == 100.0 and t.difficulty_level is None for t in loaded.trials)
    assert all(t.user_id == "u1" and t.activity_id == "voice_response" and t.day_session_id == "DAY1" for t in loaded.trials)
    assert loaded.summary.metrics["transition_count"] == len(transitions) and loaded.summary.metrics["accuracy"] == 1.0
    assert len(loaded.summary.metrics["problems"]) == 2

    folder = store.session_dir("u1", result.ended_at[:10], "voice_response", runner.session_id)
    meta = read_json(folder / "meta.json")
    assert meta[runner.session_id]["user_id"] == "u1" and meta[runner.session_id]["day_session_id"] == "DAY1"
    assert meta[runner.session_id]["activity_id"] == "voice_response"
    source = tmp_path / "vr" / runner.session_id
    for name in ("presses.json", "utterance_events.json", "problems.json", "config_snapshot.json"):
        assert (source / name).exists()
    originals = read_json(source / "utterance_events.json") + read_json(source / "presses.json")
    assert all("user_id" not in item and "activity_id" not in item and "day_session_id" not in item for item in originals)
    assert [m for m in tts.spoken if "마쳤" in m] == []  # 통합 모드에서는 자체 종료 안내·기분 체크 없음

    panel = runner.result_panel()
    assert panel is not None and panel.rowCount() == len(transitions)
    runner.stop()
    runner.stop()


def test_late_correct_is_not_counted_as_correct_and_has_no_difficulty(tmp_path, monkeypatch):
    def policy(problem_index, utterance):
        return [(utterance.correct_key, 900.0)] if utterance.is_transition else []

    runner, window, store, log, *_ = make_runner(tmp_path, monkeypatch, policy)
    drive(runner, window)
    loaded = ReportRepository(store).load("u1", "voice_response", runner.session_id)

    assert all(t.outcome_label == "late_correct" and t.score == 0.0 and t.difficulty_level is None for t in loaded.trials)
    assert loaded.summary.metrics["late_correct_rate"] == 1.0 and loaded.summary.metrics["accuracy"] == 0.0
    assert runner.result.allocation_score == pytest.approx(0.0)
    runner.stop()


def test_duplicate_input_session_is_flagged_but_data_is_kept(tmp_path, monkeypatch):
    def policy(problem_index, utterance):
        if utterance.is_transition and problem_index == 0:
            return [(utterance.correct_key, 400.0), (utterance.correct_key, 400.5)]  # 0.5ms 간격 중복
        return [(utterance.correct_key, 400.0)] if utterance.is_transition else []

    runner, window, store, log, *_ = make_runner(tmp_path, monkeypatch, policy)
    drive(runner, window)
    result = runner.result
    loaded = ReportRepository(store).load("u1", "voice_response", runner.session_id)

    assert result.settings_snapshot["duplicate_input_suspected"] is True and result.allocation_score is None
    assert any("중복 기록" in w for w in result.quality.warnings)
    assert all(t.detail["duplicate_input"] and t.low_confidence for t in loaded.trials)
    assert loaded.summary.metrics["accuracy"] is None and loaded.summary.metrics["duplicate_input_suspected"] is True
    presses = read_json(tmp_path / "vr" / runner.session_id / "presses.json")
    assert len([p for p in presses if p["problem_index"] == 0 and p["key"] in ("F", "J")]) >= 2  # 원본 그대로
    assert any(t.outcome_label == "correct" and t.score == 100.0 for t in loaded.trials)  # 저장된 값은 바꾸지 않는다
    runner.stop()


# ------------------------------------------------------------------ 중단 · 전역 키 필터

def _count_filters(monkeypatch):
    app = QApplication.instance()
    state = {"installed": 0, "removed": 0}
    install, remove = app.installEventFilter, app.removeEventFilter
    monkeypatch.setattr(app, "installEventFilter", lambda obj: (state.__setitem__("installed", state["installed"] + 1), install(obj))[1],
                        raising=False)
    monkeypatch.setattr(app, "removeEventFilter", lambda obj: (state.__setitem__("removed", state["removed"] + 1), remove(obj))[1],
                        raising=False)
    return state


def test_stop_during_a_session_is_idempotent_aborts_once_and_removes_the_global_filter(tmp_path, monkeypatch):
    state = _count_filters(monkeypatch)
    runner, window, store, log, *_ = make_runner(tmp_path, monkeypatch)
    finished, aborted, stopped = [], [], []
    runner.finished.connect(finished.append)
    runner.aborted.connect(aborted.append)
    runner.stopped.connect(lambda: stopped.append(1))
    runner.start()
    runner.begin()
    for _ in range(300):  # 첫 문제의 안내 선택 대기까지
        _APP.processEvents()
        if window._awaiting_cue_choice:
            break
        QTest.qWait(5)
    assert window._awaiting_cue_choice

    runner.stop()
    runner.stop()
    _APP.processEvents()

    assert finished == [] and len(aborted) == 1 and len(stopped) == 1
    assert runner.result.status == "aborted" and runner.result.completed_blocks == 0
    assert not window.worker.isRunning()
    assert state["installed"] == state["removed"] == 1  # 필터는 창마다 한 번 설치, 한 번 제거
    assert not (tmp_path / "vr" / runner.session_id).exists()  # 중단된 세션은 활동 쪽에 저장하지 않는다


def test_stopped_activity_does_not_receive_later_key_input(tmp_path, monkeypatch):
    seen = []
    from ui.flow.key_gate import GlobalKeyFilter

    original = GlobalKeyFilter.eventFilter

    def spy(self, obj, event):
        seen.append(event.type())
        return original(self, obj, event)

    monkeypatch.setattr(GlobalKeyFilter, "eventFilter", spy)
    runner, window, *_ = make_runner(tmp_path, monkeypatch)
    later = QWidget()  # 이어서 시작하는 다른 활동(지시키 누르기 F/J)의 창을 대신한다
    later.show()
    QTest.keyClick(later, Qt.Key_F)
    assert seen, "활동이 살아 있는 동안에는 전역 필터가 키를 본다(스파이 확인)"

    runner.stop()
    seen.clear()
    QTest.keyClick(later, Qt.Key_F)
    QTest.keyClick(later, Qt.Key_J)
    assert seen == []  # 중단 뒤에는 이전 활동이 입력을 받지 않는다
    later.close()


def test_filters_are_not_duplicated_across_consecutive_runs(tmp_path, monkeypatch):
    state = _count_filters(monkeypatch)
    for index in range(3):
        runner, window, *_ = make_runner(tmp_path / str(index), monkeypatch)
        runner.stop()
    assert state["installed"] == 3 and state["removed"] == 3


def test_closing_the_window_before_completion_is_reported_once(tmp_path, monkeypatch):
    runner, window, *_ = make_runner(tmp_path, monkeypatch)
    aborted = []
    runner.aborted.connect(aborted.append)
    runner.start()
    window.close()
    _APP.processEvents()
    runner.stop()
    assert len(aborted) == 1 and runner.result.status == "aborted"


def test_completed_run_removes_the_filter_before_stop_is_called(tmp_path, monkeypatch):
    state = _count_filters(monkeypatch)
    runner, window, *_ = make_runner(tmp_path, monkeypatch)
    drive(runner, window)
    assert state["installed"] == 1 and state["removed"] == 1
    runner.stop()
    assert state["removed"] == 1  # 두 번 제거하지 않는다
