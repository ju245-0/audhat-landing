"""M7: 합성 세션 5종 (전부 정답 / 전부 무입력 / 혼합 / 오디오 파일 누락 / 도중 종료).

실제 창 + 컨트롤러 + 저장소를 쓰고 재생·시간·TTS만 가짜로 바꾼다. 각 시나리오에서
(1) JSONL/CSV가 S7 필드와 일치, (2) 저장된 원자료를 다시 채점하면 저장값과 같음, (3) 결과화면이 S9와 일치함을 확인한다.
"""
import csv
import json

import pytest
from PyQt5.QtWidgets import QApplication

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.items import parse_dsl
from activities.cheonggi_baekgi.repository import load_session, load_trials, session_paths
from activities.cheonggi_baekgi.schema import trial_field_names
from activities.cheonggi_baekgi.scoring import ScoringConfig, aggregate_session, score_trial
from cheonggi_baekgi_helpers import (
    DURATION_MS,
    correct_presses,
    finish_block,
    make_window,
    next_trial,
    pump,
    run_full_session,
    start_session,
)

_APP = QApplication.instance() or QApplication([])
MAIN_TRIALS = config.BLOCKS * config.TRIALS_PER_BLOCK


def _check_storage_schema(sessions, session_id="S_TEST"):
    json_path, jsonl_path, csv_path = session_paths(session_id, sessions)
    lines = [json.loads(line) for line in jsonl_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert all(list(line) == trial_field_names() for line in lines)  # S7 필드와 1:1
    with csv_path.open(encoding="utf-8-sig", newline="") as csv_file:
        reader = csv.DictReader(csv_file)
        rows = list(reader)
        assert reader.fieldnames == trial_field_names()
    assert len(rows) == len(lines)
    assert [int(r["trialindex"]) for r in rows] == [line["trialindex"] for line in lines]
    assert json_path.exists()
    return lines


def _check_rescoring_matches_stored(records):
    """저장된 원자료(key_events, onset/offset, clauses)로 다시 채점하면 저장된 파생값과 같아야 한다."""
    cfg = ScoringConfig.from_config()
    checked = 0
    for record in records:
        if record.invalid:
            continue
        item = parse_dsl(record.dsl).with_clauses(record.clauses)
        events = [(e["key"], e["t_ms"], e["event"]) for e in record.key_events]
        again = score_trial(item, events, record.audio_onset_ms, record.audio_offset_ms, cfg).to_dict()
        for name, value in again.items():
            assert getattr(record, name) == pytest.approx(value) if isinstance(value, float) else getattr(record, name) == value, name
        checked += 1
    return checked


def _check_timing(records):
    for record in records:
        if record.invalid:
            continue
        assert record.audio_offset_ms == pytest.approx(record.audio_onset_ms + DURATION_MS)
        assert record.audio_finished_signal_ms is None
        low = record.audio_offset_ms + config.MIN_RESPONSE_S * 1000
        high = record.audio_offset_ms + config.MAX_RESPONSE_S * 1000
        assert low - 1 <= record.trial_end_ms <= high + 1 and record.end_reason in ("idle", "max")


def _result_rows(window):
    table = window.result_screen.table
    return [[table.item(r, c).text() for c in range(table.columnCount())] for r in range(table.rowCount())]


def _assert_result_matches(window):
    window.result_screen.set_records(window.controller.records)  # 결과 표 형식(결과 확인 단계에서 쓰인다)
    valid = [r for r in window.controller.records if not r.is_practice and not r.invalid]
    rows = _result_rows(window)
    assert len(rows) == len(valid)
    for row, record in zip(rows, valid):
        assert row[1:] == [record.response_events, record.target_events, "○" if record.trial_accuracy else "×"]
    correct = sum(1 for r in valid if r.trial_accuracy)
    assert window.result_screen.count_label.text() == f"정답 {correct} / {len(valid)}"


def test_scenario_1_all_correct(tmp_path):
    window, ft, pb, _tts = make_window(tmp_path)
    try:
        run_full_session(window, ft, pb)
        records = window.controller.records

        assert len(records) == 2 + MAIN_TRIALS
        assert all(r.trial_accuracy and r.trial_accuracy_keys and r.labels == [] for r in records)
        lines = _check_storage_schema(tmp_path / "sessions")
        assert len(lines) == len(records)
        assert _check_rescoring_matches_stored(records) == len(records)
        _check_timing(records)
        _assert_result_matches(window)
        main = [r for r in records if not r.is_practice]
        agg = aggregate_session(main, ScoringConfig.from_config())
        assert agg["trial_accuracy"] == 1.0 and agg["n_trials"] == MAIN_TRIALS and agg["label_counts"] == {}
        session = load_session("S_TEST", tmp_path / "sessions")
        assert session.end_reason == "completed"
        assert session.aggregate == agg  # 세션 파일에 aggregate_session 결과가 저장된다
        assert session.output_device == "Test Speaker" and session.output_bluetooth_guess is False
    finally:
        window.close()


def test_scenario_2_all_no_input(tmp_path):
    window, ft, pb, _tts = make_window(tmp_path)
    try:
        run_full_session(window, ft, pb, presses_for=lambda planned: [])
        records = window.controller.records

        assert all(not r.invalid for r in records)  # 무입력은 invalid가 아니라 정상 trial
        assert all(r.labels == ["T:No response"] and not r.trial_responded and not r.trial_accuracy for r in records)
        assert all(r.response_events == "" and r.end_reason == "idle" for r in records)
        _check_storage_schema(tmp_path / "sessions")
        assert _check_rescoring_matches_stored(records) == len(records)
        _check_timing(records)
        _assert_result_matches(window)
        assert window.result_screen.count_label.text() == f"정답 0 / {MAIN_TRIALS}"
    finally:
        window.close()


def _mixed_presses(planned_index_item, forced_kind=None):
    index, item = planned_index_item
    kind = (index + 6) % 8 if forced_kind is None else forced_kind  # 연습 2개는 Wrong key/Order, 본 trial은 정답부터 차례로
    correct = correct_presses(item)
    keys_only = [p for p in correct if p[0] != "SPACE"]
    if kind == 0:
        return correct
    if kind == 1:  # 마지막 키 누락 (Omission)
        return correct[:-1] if correct[-1][0] != "SPACE" else correct[:-2]
    if kind == 2:  # 지시 구분 없음 (Delimiter error)
        return keys_only
    if kind == 3:  # 무입력
        return []
    if kind == 4:  # 마지막에 키 추가 (Insertion)
        return correct + [("F", correct[-1][1] + 200)]
    if kind == 5:  # 부정 키를 누름 (Negation violation) - 부정이 없는 문항은 다른 키로 대체
        events, t = [], 600
        for k, ins in enumerate(item.instructions):
            if k:
                events.append(("SPACE", t))
                t += 200
            count = ins.count if not ins.neg else 1
            for _ in range(count):
                events.append((ins.key, t))
                t += 200
        return events
    if kind == 6:  # 다른 키로 교체 (Wrong key)
        swapped = []
        for key, t in correct:
            swapped.append(("J" if key == "F" else "F" if key == "J" else key, t))
        return swapped
    # 키 순서만 뒤집기 (시각은 증가 유지): Order error 후보
    return [(key, t) for (key, _), (_, t) in zip(reversed(correct), correct)]


def test_scenario_3_mixed_responses(tmp_path):
    window, ft, pb, _tts = make_window(tmp_path)
    try:
        counter = {"n": 0, "negation_done": False}

        def presses_for(planned):
            index = counter["n"]
            counter["n"] += 1
            forced = None
            if not planned.is_practice and planned.item.num_negations and not counter["negation_done"]:
                forced, counter["negation_done"] = 5, True  # 부정 지시가 있는 첫 본 문항에서 부정 키를 누른다
            return _mixed_presses((index, planned.item), forced)

        run_full_session(window, ft, pb, presses_for=presses_for)
        records = window.controller.records

        _check_storage_schema(tmp_path / "sessions")
        assert _check_rescoring_matches_stored(records) == len(records)
        _check_timing(records)
        _assert_result_matches(window)
        main = [r for r in records if not r.is_practice]
        agg = aggregate_session(main, ScoringConfig.from_config())
        assert 0 < agg["trial_accuracy"] < 1
        assert agg["trial_accuracy"] == pytest.approx(sum(1 for r in main if r.trial_accuracy) / len(main))
        assert agg["alignment_failure_rate"] > 0 and agg["trial_responded_rate"] < 1
        # D의 오류 유형 전부: 연습 trial까지 포함한 전체 기록에서 확인(본 trial은 문제 수가 적어 일부만 나온다)
        seen = {label.split(":", 1)[1] for r in records for label in r.labels}
        for label in ("No response", "Delimiter error", "Omission", "Insertion", "Wrong key", "Negation violation"):
            assert label in seen, label  # Order error는 키가 섞인 문항에서만 가능해 D-1(id 7)에서 검증한다
    finally:
        window.close()


def test_scenario_4_missing_audio_invalidates_trials_and_session_continues(tmp_path):
    window, ft, pb, _tts = make_window(tmp_path)
    try:
        start_session(window)
        plan = window.plan
        for index, planned in enumerate(plan):
            pb.fail_with = "audio file missing: x.wav" if planned.blockindex == 2 else None
            next_trial(window, ft, pb, correct_presses(planned.item))
            last_in_block = index + 1 == len(plan) or plan[index + 1].blockindex != planned.blockindex
            if last_in_block and not planned.is_practice:
                finish_block(window)
        pump(window)
        records = window.controller.records

        invalid = [r for r in records if r.invalid]
        assert len(invalid) == config.TRIALS_PER_BLOCK and all(r.blockindex == 2 for r in invalid)
        assert all(r.invalid_reason.startswith("audio_error") and r.audio_ok is False for r in invalid)
        assert all(r.trial_accuracy is None and r.labels == [] and r.response_events == "" for r in invalid)
        lines = _check_storage_schema(tmp_path / "sessions")
        assert len(lines) == len(records)  # invalid trial도 저장된다
        assert _check_rescoring_matches_stored(records) == len(records) - len(invalid)
        _assert_result_matches(window)
        assert len(_result_rows(window)) == MAIN_TRIALS - config.TRIALS_PER_BLOCK  # invalid 제외
        agg = aggregate_session([r for r in records if not r.is_practice], ScoringConfig.from_config())
        assert agg["n_trials"] == MAIN_TRIALS - config.TRIALS_PER_BLOCK
        assert load_session("S_TEST", tmp_path / "sessions").end_reason == "completed"
    finally:
        window.close()


def test_scenario_5_interruption_keeps_completed_trials_and_marks_current_invalid(tmp_path):
    window, ft, pb, _tts = make_window(tmp_path)
    start_session(window)
    done = 2 + config.TRIALS_PER_BLOCK + 1  # 연습 + 1블록 전체 + 2블록 첫 trial
    for planned in window.plan[:done]:
        next_trial(window, ft, pb, correct_presses(planned.item))
        if planned.blockindex == 1 and planned.trialindex == config.TRIALS_PER_BLOCK:
            finish_block(window)
    # 다음 trial의 소리가 시작된 뒤 입력 도중에 창을 닫는다
    before = len(pb.played)
    for _ in range(100):
        if len(pb.played) > before:
            break
        ft.advance_to(ft.now + 100)
    onset = ft.now + 10
    ft.advance_to(onset)
    pb.started.emit(onset)
    window.trial_screen.key_event.emit("F", "press", onset + 600, 0)
    window.close()

    sessions = tmp_path / "sessions"
    records = load_trials("S_TEST", sessions)
    assert len(records) == done + 1
    assert all(not r.invalid for r in records[:done])
    last = records[-1]
    assert last.invalid and last.invalid_reason == "interrupted" and last.key_events[0]["key"] == "F"
    assert last.trial_accuracy is None
    lines = _check_storage_schema(sessions)
    assert len(lines) == done + 1
    assert load_session("S_TEST", sessions).end_reason == "interrupted"
    assert window.result_screen.table.rowCount() == 0  # 중단된 세션은 결과화면에 가지 않는다
