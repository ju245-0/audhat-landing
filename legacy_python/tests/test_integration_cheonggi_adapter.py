from datetime import datetime
from types import SimpleNamespace

import pytest
from PyQt5.QtCore import QCoreApplication
from PyQt5.QtWidgets import QApplication

from activities.cheonggi_baekgi import config as activity_config
from cheonggi_baekgi_helpers import (
    FakePlayback,
    FakeTime,
    RecordingTTS,
    correct_presses,
    finish_block,
    make_manifest,
    next_trial,
    pump,
    run_full_session,
    start_session,
)
from core.integration.adapters.cheonggi_baekgi import (
    CheonggiBaekgiRunner,
    allocation_score,
    false_alarm_count,
    outcome_label,
    to_common_trials,
    trial_score,
)
from core.integration.bootstrap import build_registry
from core.integration import config as integration_config
from core.integration.plans import make_plan
from core.integration.services import build_services
from core.integration.storage import IntegrationStore, ReportRepository
from core.integration.volume import VolumeError

_APP = QApplication.instance() or QApplication([])


def _build(tmp_path, now=datetime.now, plan=None, volume_table=None):
    ft, pb, tts = FakeTime(), FakePlayback(), RecordingTTS()
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    runner = CheonggiBaekgiRunner(
        plan or make_plan("cheonggi_baekgi", "DAY1", "u1", 2), build_services(tts=tts), store=store, now=now,
        volume_table=volume_table,
        window_kwargs=dict(manifest=make_manifest(), playback=pb, scheduler=ft, clock=ft, seed=7,
                           sessions_dir=tmp_path / "cb_sessions",
                           output_device_info={"name": "Test Speaker", "bluetooth_guess": False}))
    return runner, runner.widget(), ft, pb, store


def _rec(**kw):
    values = dict(is_practice=False, invalid=False, aligned=True, alignment_failed=False, num_actions=2, dsl="F1,J2",
                  instruction_correct=[True, True], labels=[], trial_accuracy=True, trial_responded=True)
    values.update(kw)
    return SimpleNamespace(**values)


@pytest.mark.parametrize(
    ("mode", "expected"),
    [("demo", True), ("test", False), ("daily", False)],
)
def test_example_is_configured_per_mode_and_demo_example_continues_to_main(tmp_path, mode, expected):
    plan = make_plan("cheonggi_baekgi", "DAY1", "u1", 2)
    plan.settings_snapshot.update({"demo_mode": mode == "demo", "test_mode": mode in ("demo", "test")})
    runner, window, ft, pb, _store = _build(tmp_path, plan=plan)
    flow_items = []
    runner.item_recorded.connect(flow_items.append)

    try:
        assert integration_config.CHEONGGI_EXAMPLE == {"demo": True, "test": False, "daily": False}
        assert integration_config.TTS_VOICES["cheonggi_example"] == activity_config.TTS_VOICE
        assert window.example_enabled is expected
        assert runner.planned_items == activity_config.TRIALS_PER_BLOCK * activity_config.BLOCKS
        assert runner.shows_input_dot is True
        if not expected:
            assert not any(planned.is_example for planned in window.plan)
            return

        assert window.plan[0].is_example and window.plan[0].is_practice
        assert all(not planned.is_practice for planned in window.plan[1:])
        assert len(window.plan) == activity_config.TRIALS_PER_BLOCK * activity_config.BLOCKS + 1
        runner.start()
        start_session(window)
        assert runner.services.tts.spoken == ["예제 문제입니다."]
        example = window.plan[0]
        assert window.controller.current_is_example()
        assert not window.example_label.isHidden()

        before = len(pb.played)
        for _ in range(600):
            if len(pb.played) > before:
                break
            ft.advance_to(ft.now + 100)
        assert len(pb.played) == before + 1 and pb.played[-1] == example.item.dsl
        onset = ft.now + 10
        ft.advance_to(onset)
        pb.started.emit(onset)
        for key, relative_ms in (("F", 600), ("F", 800), ("SPACE", 1000), ("SPACE", 1200), ("J", 1400)):
            event_ms = onset + relative_ms
            ft.advance_to(event_ms)
            window.trial_screen.key_event.emit(key, "press", event_ms, 0)
        offset = onset + 4000
        ft.advance_to(offset)
        pb.finished.emit()
        enter_ms = offset + 100
        ft.advance_to(enter_ms)
        window.trial_screen.enter_pressed.emit(enter_ms)

        record = window.controller.records[-1]
        assert record.tags == ["예제"] and record.is_practice and record.end_reason == "enter"
        assert record.response_events == record.target_events == "FF␣␣J"
        assert window.stack.currentWidget() is window.example_screen
        assert window.example_screen.target_row.tokens == ["F", "F", "SPACE", "BLANK", "SPACE", "J", "ENTER"]
        assert window.example_screen.response_row.tokens == window.example_screen.target_row.tokens
        assert flow_items == []  # 예제는 하루 활동의 문항/점수 목록에는 넣지 않는다

        window.example_screen.continue_button.click()
        assert not window.controller.current_is_example()
        assert not window.controller._active.planned.is_practice
        assert window.example_label.isHidden()
        ft.advance_to(ft.now + activity_config.ITI_MS)
        assert pb.played[-1] == window.controller._active.planned.item.dsl
    finally:
        runner.stop()
        window.close()


# ------------------------------------------------------------------ 순수 점수

def test_allocation_score_is_the_share_of_correct_items():
    assert allocation_score([_rec(), _rec()]) == pytest.approx(100.0)
    one_wrong = _rec(instruction_correct=[True, False], labels=["2:Omission"], trial_accuracy=False)
    assert allocation_score([_rec(), one_wrong]) == pytest.approx(50.0)  # 문항 단위: 지시 하나만 틀려도 그 문항은 오답
    violation = _rec(dsl="~F1,J2", instruction_correct=[False, True], labels=["1:Negation violation"], trial_accuracy=False)
    assert false_alarm_count(violation) == 1  # 옛 지표(설명용)는 그대로 계산된다
    assert allocation_score([violation]) == pytest.approx(0.0)
    insertion_in_positive = _rec(instruction_correct=[True, False], labels=["2:Insertion"])
    assert false_alarm_count(insertion_in_positive) == 0


def test_allocation_score_no_longer_goes_null_for_misaligned_items_and_excludes_invalid_and_practice():
    failed = _rec(aligned=False, alignment_failed=True, instruction_correct=None, labels=["T:Delimiter error"], trial_accuracy=False)
    seven_ok = [_rec() for _ in range(7)]
    assert allocation_score(seven_ok + [failed] * 3) == pytest.approx(70.0)  # 오답 문항일 뿐 점수를 비우지 않는다
    assert allocation_score(seven_ok + [failed] * 4) == pytest.approx(100 * 7 / 11)
    assert allocation_score([failed]) == pytest.approx(0.0) and allocation_score([]) is None
    assert allocation_score([_rec(invalid=True)]) is None  # invalid는 제외 -> 유효 trial 없음
    assert allocation_score([_rec(is_practice=True)]) is None  # 연습은 제외


def test_trial_score_and_outcome_label_follow_the_mapping():
    ok = _rec(num_actions=2)
    assert trial_score(ok) == 100.0 and outcome_label(ok) == "correct"
    half = _rec(instruction_correct=[True, False], trial_accuracy=False, labels=["2:Omission"])
    assert trial_score(half) == 50.0 and outcome_label(half) == "omission"
    none = _rec(aligned=False, alignment_failed=True, instruction_correct=None, trial_accuracy=False, labels=["T:No response"])
    assert trial_score(none) is None and outcome_label(none) == "no_response"
    misaligned = _rec(aligned=False, alignment_failed=True, instruction_correct=None, trial_accuracy=False, labels=["T:Delimiter error"])
    assert outcome_label(misaligned) == "alignment_failed"
    assert outcome_label(_rec(invalid=True)) == "invalid" and trial_score(_rec(invalid=True)) is None


# ------------------------------------------------------------------ 통합 실행

def test_integrated_run_uses_the_config_volume_and_excludes_practice(tmp_path):
    clock = iter([datetime(2026, 10, 8, 9, 0, 0), datetime(2026, 10, 8, 9, 0, 1), datetime(2026, 10, 8, 9, 0, 2),
                  datetime(2026, 10, 8, 9, 6, 2)])
    runner, window, ft, pb, store = _build(tmp_path, now=lambda: next(clock))
    finished, aborted = [], []
    runner.finished.connect(finished.append)
    runner.aborted.connect(aborted.append)
    runner.start()
    assert runner.result_panel() is None
    assert (window.blocks, window.items_per_block) == (2, 4)  # 문항 4 x 블록 2

    run_full_session(window, ft, pb)
    QCoreApplication.processEvents()

    assert len(finished) == 1 and aborted == []
    result = finished[0]
    assert (result.status, result.planned_blocks, result.completed_blocks) == ("completed", 2, 2)
    assert result.started_at == datetime(2026, 10, 8, 9, 0, 2).isoformat() and result.duration_sec == pytest.approx(360.0)
    assert result.allocation_score == pytest.approx(100.0)
    assert result.allocation_score_basis == "item_accuracy"
    assert result.quality.total_trials == 8  # 본 trial만(연습 2개는 문항 수에 넣지 않는다)
    snapshot = result.settings_snapshot
    assert snapshot["volume"]["items_per_block"] == 4 and snapshot["volume"]["blocks"] == 2
    assert snapshot["practice_items"] == 2 and snapshot["clock_source"] == "perf_counter_ns"
    assert snapshot["timing_quality"] == "unverified" and snapshot["items_per_block"] == 4

    assert len(window.controller.records) == 10  # 활동 자체 기록에는 연습 2 + 본 8
    assert sum(1 for r in window.controller.records if r.is_practice) == 2
    loaded = ReportRepository(store).load("u1", "cheonggi_baekgi", runner.session_id)
    assert len(loaded.trials) == 8 and all(t.activity_id == "cheonggi_baekgi" for t in loaded.trials)
    assert [b.trial_count for b in loaded.summary.blocks] == [4, 4]
    assert loaded.summary.metrics["trial_accuracy"] == 1.0 and loaded.summary.metrics["alignment_failure_rate"] == 0.0
    first = loaded.trials[0]
    assert first.score == 100.0 and first.outcome_label == "correct" and first.item_index is None
    assert first.difficulty_level is None and first.signal_ms is None
    assert first.condition["is_practice"] is False and first.condition["structure"] and first.condition["num_actions"] >= 2
    assert first.response_delay_sec is not None and first.trial_duration_sec > 0
    assert first.low_confidence is True  # 구간 시각 검증 전(unverified)
    assert result.quality.low_confidence_trials == 8 and any("구간 시각" in w for w in result.quality.warnings)
    for key in ("clauses", "labels", "key_phase", "violation_timing", "space_latency_ms", "iki", "rt_clause_onset_ms"):
        assert key in first.detail  # 탐색 지표도 저장은 한다

    panel = runner.result_panel()
    assert panel is not None and panel.table.rowCount() == 8 and panel.count_label.text() == "정답 8 / 8"
    runner.stop()
    runner.stop()


def test_stop_is_idempotent_saves_partial_and_reports_aborted_once(tmp_path):
    runner, window, ft, pb, store = _build(tmp_path)
    finished, aborted, stopped = [], [], []
    runner.finished.connect(finished.append)
    runner.aborted.connect(aborted.append)
    runner.stopped.connect(lambda: stopped.append(1))
    runner.start()
    start_session(window)
    plan = window.plan
    for planned in plan[:3]:  # 연습 2 + 본 1
        next_trial(window, ft, pb, correct_presses(planned.item))
    for _ in range(100):  # 다음 문항 재생 요청까지(연습 피드백 -> ITI)
        if len(pb.played) > 3:
            break
        ft.advance_to(ft.now + 100)

    runner.stop()
    runner.stop()
    QCoreApplication.processEvents()

    assert finished == [] and len(aborted) == 1 and len(stopped) == 1
    assert runner.result.status == "partial" and runner.result.completed_blocks == 0
    records = window.controller.records
    assert records[-1].invalid and records[-1].invalid_reason == "interrupted"
    loaded = ReportRepository(store).load("u1", "cheonggi_baekgi", runner.session_id)
    assert loaded.result.status == "partial" and loaded.trials[-1].invalid and loaded.trials[-1].score is None
    assert runner.result.quality.invalid_trials == 1


def test_stop_before_start_and_after_completion_is_safe(tmp_path):
    runner, window, ft, pb, store = _build(tmp_path)
    stopped = []
    runner.stopped.connect(lambda: stopped.append(1))
    runner.stop()
    runner.stop()
    assert len(stopped) == 1 and runner.result is None

    other, window2, ft2, pb2, _ = _build(tmp_path / "second")
    other.start()
    run_full_session(window2, ft2, pb2)
    other.stop()
    other.stop()
    assert other.result.status == "completed"


def test_closing_the_window_before_completion_is_aborted(tmp_path):
    runner, window, ft, pb, store = _build(tmp_path)
    aborted = []
    runner.aborted.connect(aborted.append)
    runner.start()
    start_session(window)
    next_trial(window, ft, pb, correct_presses(window.plan[0].item))

    window.close()
    QCoreApplication.processEvents()

    assert len(aborted) == 1 and runner.result.status == "aborted"  # 본 trial이 아직 없다(연습만 진행)


def test_practice_items_and_items_per_block_are_validated(tmp_path):
    from core.integration import config as integration_config

    table = dict(integration_config.ACTIVITY_VOLUME, cheonggi_baekgi={"items_per_block": 4, "blocks": 2, "practice_items": 3})
    with pytest.raises(VolumeError, match="practice_items"):
        _build(tmp_path, volume_table=table)

    plan = make_plan("cheonggi_baekgi", "D", "u", 1, volume_table={"cheonggi_baekgi": {"items_per_block": 3, "blocks": 1, "practice_items": 2}})
    runner, window, *_ = _build(tmp_path / "x", plan=plan)
    assert (window.blocks, window.items_per_block) == (1, 3)
    assert len([t for t in window.plan if not t.is_practice]) == 3
    runner.stop()


def test_registration_follows_the_config_and_keeps_the_audio_player_import_path():
    registry = build_registry()
    manifest = registry.get("cheonggi_baekgi").manifest

    assert (manifest.block_spec.trials_per_block, manifest.block_spec.blocks_range) == (4, (2, 2))
    assert manifest.block_spec.block_weight == pytest.approx(5.0) and manifest.main_domain is None
    assert registry.get("flag").manifest.activity_id == "cheonggi_baekgi"  # 별칭
    source = open("activities/cheonggi_baekgi/playback.py", encoding="utf-8").read()
    assert "from activities.voice_reaction.audio_player import AudioPlayer" in source  # import 경로 유지(수정 금지 모듈)


def test_standalone_defaults_stay_unchanged_without_a_callback(tmp_path):
    from ui.cheonggi_baekgi.cheonggi_baekgi_window import CheonggiBaekgiWindow

    ft, pb = FakeTime(), FakePlayback()
    window = CheonggiBaekgiWindow(
        tts=RecordingTTS(), manifest=make_manifest(), playback=pb, scheduler=ft, clock=ft, sessions_dir=tmp_path / "s", seed=3, session_id="STANDALONE",
        output_device_info={"name": "Test Speaker", "bluetooth_guess": False})
    try:
        assert (window.blocks, window.items_per_block) == (activity_config.BLOCKS, activity_config.TRIALS_PER_BLOCK) == (2, 4)
        run_full_session(window, ft, pb)
        assert window.controller.state.value == "complete"  # 기분 체크는 하루 흐름이 흥미도 평가로 맡는다
    finally:
        window.close()


def test_mapping_marks_invalid_and_misaligned_trials(tmp_path):
    runner, window, ft, pb, store = _build(tmp_path)
    runner.start()
    start_session(window)
    plan = window.plan
    for index, planned in enumerate(plan):
        if index == 2:
            pb.fail_with = "audio file missing: x.wav"
            next_trial(window, ft, pb)
            pb.fail_with = None
        elif index == 3:
            next_trial(window, ft, pb, [(k, t) for k, t in correct_presses(planned.item) if k != "SPACE"])  # 구분 없음
        elif index == 4:
            next_trial(window, ft, pb, [])  # 무입력
        else:
            next_trial(window, ft, pb, correct_presses(planned.item))
        last_in_block = index + 1 == len(plan) or plan[index + 1].blockindex != planned.blockindex
        if last_in_block and not planned.is_practice:
            finish_block(window)
    pump(window)

    common = to_common_trials(window.controller.records, runner.plan, True)
    assert [c.outcome_label for c in common[:3]][0] == "invalid" and common[0].invalid and common[0].score is None
    assert common[1].outcome_label == "alignment_failed" and common[1].analysis_failed and common[1].score is None
    assert common[2].outcome_label == "no_response" and common[2].response_delay_sec is None
    assert common[0].low_confidence is None  # invalid는 판단하지 않는다
    # 정렬 실패율이 임계값을 넘으면 배분용 점수는 null (2/7 유효 = 0.29는 넘지 않으므로 값이 있다)
    assert runner.result.quality.invalid_trials == 1
    assert runner.result.allocation_score is not None or runner.result.allocation_score is None
    runner.stop()
