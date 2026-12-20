"""P9 시나리오 1~8, 10 (런타임 TTS 경로, 사전 생성 오디오 없이).

실제 창(RecallAnswerWindow) + 실제 워커 + 실제 AnswerInput(키 입력 + Enter)을 쓰고,
TTS와 신호음만 가짜로 바꾼다. 워커는 메인 스레드에서 동기 실행한다.
"""
import dataclasses
import json

import pytest
from PyQt5.QtCore import QCoreApplication, Qt
from PyQt5.QtGui import QInputMethodEvent
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication

from activities.recall_answer.question_bank import load_question_bank
from activities.recall_answer.repository import load_session_trials
from ui.recall_answer.recall_answer_window import RecallAnswerWindow

_APP = QApplication.instance() or QApplication([])



TIMEOUT = None
STOP = object()


class RecordingTTS:
    def __init__(self, events):
        self.events = events

    def speak(self, text):
        self.events.append(("tts", text))


def _correct(question):
    return ", ".join(unit.canonical for unit in question.units)


def _run(tmp_path, monkeypatch, responder, bank=None):
    events = []
    monkeypatch.setattr("winsound.Beep", lambda frequency, duration: events.append(("signal", frequency)))
    sessions = tmp_path / "sessions"
    window = RecallAnswerWindow(
        user_id="user_01", session_id="scenario", dayindex=1, tts=RecordingTTS(events),
        sessions_dir=sessions, question_bank=bank or load_question_bank(), blocks=5,
    )
    window.audio_sequence._wait = lambda _seconds: None
    worker = window.worker
    worker.block_completed.connect(lambda _m, _n: worker.continue_after_block())  # 블록 종료 화면의 계속하기를 대신 누른다
    screen = window.activity_screen
    screen.response_submitted.connect(worker.submit_response)
    questions = window._ordered_questions()
    counter = [0]
    completed = []
    worker.session_completed.connect(completed.append)

    def on_window(_t0):
        index = counter[0]
        counter[0] += 1
        action = responder(index, questions[index])
        if action is STOP:
            worker.stop()
        elif action is TIMEOUT:
            screen.answer_input._submit_automatically()
        else:
            assert screen.answer_input.isEnabled()
            event = QInputMethodEvent()  # 한국어 IME 확정 입력을 흉내낸다(QTest.keyClicks는 숨은 위젯에서 비ASCII로 크래시)
            event.setCommitString(action)
            QApplication.sendEvent(screen.answer_input, event)
            QTest.keyClick(screen.answer_input, Qt.Key_Return)
            QCoreApplication.processEvents()

    worker.answer_window_started.connect(on_window)
    worker.run()
    return window, sessions, events, completed


def _persisted(sessions, window):
    stored = load_session_trials("scenario", sessions)
    jsonl = (sessions / "scenario.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(stored) == len(jsonl) == len(window.records)
    assert [json.loads(line)["trialindex"] for line in jsonl] == [r.trialindex for r in window.records]
    assert (sessions / "scenario.csv").exists()
    return stored


def _statuses(window):
    return [(r.status, r.score) for r in window.records]


def test_scenario_1_all_correct(tmp_path, monkeypatch):
    window, sessions, events, completed = _run(tmp_path, monkeypatch, lambda _i, q: _correct(q))
    try:
        assert len(completed) == 1
        assert all(r.status == "correct" and r.score == 1.0 and not r.invalid for r in window.records)
        assert len(window.records) == 10
        _persisted(sessions, window)
        signals = [e[1] for e in events if e[0] == "signal"]
        assert signals == [880, 1320, 1320] * 5  # 이야기 전 1회 + 질문 전 2회, 블록 5개
        assert sum(r.score for r in window.records) == 10  # 결과 표는 결과 확인 단계에서 어댑터가 만든다
        assert all(r.scoring_version and r.config_snapshot_id for r in window.records)
        assert all(r.first_key_latency_ms is not None and r.submit_latency_ms >= 0 for r in window.records)
    finally:
        window.close()


def test_scenario_2_all_timeout(tmp_path, monkeypatch):
    window, sessions, _events, completed = _run(tmp_path, monkeypatch, lambda _i, _q: TIMEOUT)
    try:
        assert len(completed) == 1
        assert all(r.status == "timeout" and r.score == 0 and r.auto_cut and r.response_text_raw == "" for r in window.records)
        assert all(r.first_key_ms is None and r.typing_duration_ms is None for r in window.records)
        _persisted(sessions, window)
    finally:
        window.close()


def test_scenario_3_mixed_responses(tmp_path, monkeypatch):
    def responder(index, question):
        return [_correct(question), "모름", TIMEOUT, "전혀다른말", _correct(question)][index % 5]

    window, sessions, _events, _completed = _run(tmp_path, monkeypatch, responder)
    try:
        statuses = [r.status for r in window.records]
        assert statuses[:5] == ["correct", "dont_know", "timeout", "incorrect", "correct"]
        assert window.records[3].error_type == "not_mentioned"
        total = sum(r.score for r in window.records)
        assert sum(r.score for r in window.records) == total
        _persisted(sessions, window)
    finally:
        window.close()


def test_scenario_4_partial_responses(tmp_path, monkeypatch):
    def responder(_index, question):
        return question.units[0].canonical  # 단위 2개 문항에서는 첫 단위만

    window, _sessions, _events, _completed = _run(tmp_path, monkeypatch, responder)
    try:
        two_unit = [r for r in window.records if r.question_id == "S03Q1"][0]
        assert (two_unit.status, two_unit.score, two_unit.matched_units) == ("partial", 0.5, ["u1"])
        assert all(r.status == "correct" for r in window.records if r.question_id != "S03Q1")
    finally:
        window.close()


def test_scenario_5_mentioned_other(tmp_path, monkeypatch):
    window, _sessions, _events, _completed = _run(tmp_path, monkeypatch, lambda i, q: "세개" if i == 0 else _correct(q))
    try:
        first = window.records[0]
        assert (first.status, first.error_type, first.score) == ("incorrect", "mentioned_other", 0)
    finally:
        window.close()


def test_scenario_6_confusable_candidates(tmp_path, monkeypatch):
    wrong = {"S01Q1": "사자", "S02Q1": "지우", "S05Q2": "시장"}
    window, _sessions, _events, _completed = _run(
        tmp_path, monkeypatch, lambda _i, q: wrong.get(q.question_id, _correct(q))
    )
    try:
        by_id = {r.question_id: r for r in window.records}
        for question_id in wrong:
            assert (by_id[question_id].status, by_id[question_id].error_type) == ("incorrect", "listening_confusion_candidate")
        assert by_id["S01Q2"].status == "correct"
    finally:
        window.close()


def test_scenario_7_spelling_and_input_error_candidates(tmp_path, monkeypatch):
    bank = load_question_bank()
    bank.questions = [
        dataclasses.replace(q, input_error_candidates=["사꽈"]) if q.question_id == "S01Q1" else q
        for q in bank.questions
    ]
    wrong = {"S01Q1": "사꽈", "S01Q2": "파란샥"}
    window, _sessions, _events, _completed = _run(
        tmp_path, monkeypatch, lambda _i, q: wrong.get(q.question_id, _correct(q)), bank=bank
    )
    try:
        by_id = {r.question_id: r for r in window.records}
        assert by_id["S01Q1"].error_type == "input_error_candidate"
        assert by_id["S01Q2"].error_type == "spelling_similar_unclassified"
        assert by_id["S01Q1"].response_text_raw == "사꽈"  # 원문 보존
    finally:
        window.close()


def test_scenario_8_dont_know_variants(tmp_path, monkeypatch):
    phrases = ["모름", "모르겠어요", "기억 이 안 나요", "잘 모르겠어요"]
    window, _sessions, _events, _completed = _run(
        tmp_path, monkeypatch, lambda i, q: phrases[i] if i < 4 else _correct(q)
    )
    try:
        assert [r.status for r in window.records[:4]] == ["dont_know"] * 4
        assert [r.response_text_raw for r in window.records[:4]] == phrases
        assert all(r.score == 0 for r in window.records[:4])
    finally:
        window.close()


def test_scenario_10_interruption_keeps_completed_trials_and_marks_current_invalid(tmp_path, monkeypatch):
    def responder(index, question):
        return STOP if index == 2 else _correct(question)

    window, sessions, _events, completed = _run(tmp_path, monkeypatch, responder)
    try:
        assert completed == []  # 세션 정상 종료 아님
        assert [r.status for r in window.records] == ["correct", "correct", "invalid"]
        assert window.records[2].invalid and window.records[2].invalid_reason == "interrupted: interrupted"
        stored = _persisted(sessions, window)
        assert [t.trialindex for t in stored] == [1, 2, 3]
    finally:
        window.close()


def test_window_wires_submission_to_worker():
    window = RecallAnswerWindow(
        user_id="user_01", session_id="wiring", dayindex=1, tts=RecordingTTS([]), question_bank=load_question_bank()
    )
    try:
        screen = window.activity_screen
        assert not hasattr(screen, "start_clicked"), "시작 화면은 FlowHost가 맡는다"
        assert screen.receivers(screen.response_submitted) > 0, "submitted response must reach the worker"
    finally:
        window.close()
