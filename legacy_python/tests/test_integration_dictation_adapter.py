import json
import threading
from datetime import datetime

import pytest
from PyQt5.QtCore import QCoreApplication
from PyQt5.QtWidgets import QApplication, QMessageBox

from activities.dictation import repository as dictation_repository
from activities.dictation.schema import CounselorReview, TrialRecord, WordLevelError
from core.integration.adapters.dictation import (
    DictationRunner,
    allocation_score,
    build_quality,
    outcome_label,
    register_dictation,
    to_common_trials,
    word_match_rate,
)
from core.integration.plans import make_plan
from core.integration.registry import ActivityRegistry
from core.integration.services import build_services
from core.integration.storage import IntegrationStore, ReportRepository
from ui.dictation_session_worker import DictationSessionWorker
from ui.dictation_user_window import DictationUserWindow

_APP = QApplication.instance() or QApplication([])


class FakeTTS:
    def __init__(self):
        self.spoken = []

    def speak(self, text):
        self.spoken.append(text)


def _trial(sentence, trial_index, block_index, session_id, user_id, errors=(), speech=True):
    return TrialRecord(
        session_id=session_id, user_id=user_id, sentence_id=sentence.sentence_id, trial_index=trial_index,
        sentence_word_count=sentence.word_count, sentence_difficulty_level=sentence.difficulty_level,
        block_index=block_index, session_elapsed_time_sec=10.0 * trial_index, trial_duration_sec=8.0,
        signal_timestamp=datetime(2026, 10, 8, 10, 0, trial_index).isoformat(),
        speech_start_timestamp=datetime(2026, 10, 8, 10, 0, trial_index).isoformat() if speech else None,
        response_delay_sec=1.5 if speech else None, original_text=sentence.text, stt_text=sentence.text,
        word_level_errors=list(errors), sentence_meaning_score=1.0, order_accuracy_score=1.0,
        counselor_review=CounselorReview(),
    )


def _omission(word_id="w1"):
    return WordLevelError(error_type="omission", word_id=word_id, surface_form="x", pos_role="head_noun",
                          word_position_ratio="early")


@pytest.fixture
def patched(monkeypatch, tmp_path):
    """하드웨어(마이크/TTS/STT)와 기본 저장 위치를 가짜로 바꾸고, 워커를 호출 스레드에서 동기 실행한다."""
    sessions = tmp_path / "activity_sessions"
    calls = {"run_trial": [], "checkpoints": []}

    def fake_run_trial(sentence, tts, stt, session_timer, session_id, user_id, trial_index, block_index, **kwargs):
        calls["run_trial"].append((trial_index, block_index, kwargs.get("abort_event")))
        return _trial(sentence, trial_index, block_index, session_id, user_id)

    monkeypatch.setattr("ui.dictation_session_worker.run_trial", fake_run_trial)
    monkeypatch.setattr("ui.dictation_session_worker.save_trial", lambda trial: dictation_repository.save_trial(trial, sessions))
    monkeypatch.setattr("ui.dictation_session_worker.save_session_summary",
                        lambda summary: dictation_repository.save_session_summary(summary, sessions))

    def sync_start(self):
        self.block_checkpoint.connect(lambda done, total: (calls["checkpoints"].append((done, total)), self.continue_after_checkpoint()))
        self.run()

    monkeypatch.setattr(DictationSessionWorker, "start", sync_start)
    return calls, sessions, tmp_path


def _services():
    return build_services(tts=FakeTTS(), stt=object())


# ------------------------------------------------------------------ 순수 매핑

def test_word_match_rate_ignores_counselor_semantic_grades_but_keeps_pronunciation_credit():
    from activities.dictation.question_bank import load_question_bank

    sentence = load_question_bank()[0]
    graded = WordLevelError(error_type="substitution", word_id="w2", surface_form="a", response_form="b",
                            pos_role="head_noun", sub_type="semantic_similar", is_semantic_similar=3,
                            word_position_ratio="middle")
    pron = WordLevelError(error_type="substitution", word_id="w3", surface_form="a", response_form="b",
                          pos_role="head_noun", sub_type="pronunciation_based_correct", word_position_ratio="late")
    trial = _trial(sentence, 1, 1, "s", "u", errors=[_omission(), graded, pron])
    n = trial.sentence_word_count

    # 누락 1개와 의미유사 등급 무시(0점) 1개는 감점, 발음 기반 정답은 감점 없음
    assert word_match_rate(trial) == pytest.approx((n - 2) / n)
    assert allocation_score([trial]) == pytest.approx((n - 2) / n * 100)
    assert allocation_score([]) is None
    assert outcome_label(trial) == "omission" and outcome_label(_trial(sentence, 1, 1, "s", "u")) == "correct"


def test_common_trial_mapping_fields_and_confidence_unsupported():
    from activities.dictation.question_bank import load_question_bank

    sentences = load_question_bank()
    trials = [_trial(sentences[0], 1, 1, "S1", "u1"), _trial(sentences[1], 2, 1, "S1", "u1", speech=False)]
    plan = make_plan("dictation", "DAY1", "u1", 3)

    common = to_common_trials(trials, plan)

    assert [c.activity_id for c in common] == ["dictation", "dictation"]
    assert common[0].day_session_id == "DAY1" and common[0].stimulus_id == trials[0].sentence_id
    assert common[0].low_confidence is None  # Qwen은 confidence 미지원 -> null(미지원)
    assert common[0].stimulus_start_ms == pytest.approx(10000.0) and common[0].signal_ms is None
    assert common[1].analysis_failed is True and common[0].analysis_failed is False
    assert common[0].detail["original_text"] == trials[0].original_text  # 기존 필드는 detail에 그대로
    quality = build_quality(trials)
    assert quality.low_confidence_trials is None and quality.analysis_failures == 1
    assert any("confidence" in w for w in quality.warnings)


# ------------------------------------------------------------------ 어댑터 경유 == 단독 실행

def test_standalone_defaults_are_unchanged(patched):
    calls, _sessions, _tmp = patched
    window = DictationUserWindow(tts=FakeTTS(), stt=object(), user_id="solo", session_id="SOLO")
    try:
        assert window.batch_size == 5 and len(window._sentences) == 20  # 기존 단독 실행 기본값
        window.flow_begin()
        assert window.worker.batch_size == 5
        assert [c for c in calls["checkpoints"]] == [(1, 4), (2, 4), (3, 4), (4, 4)]  # 20문장 = 4블록(마지막 블록도 블록 종료를 알린다)
    finally:
        window.close()


def test_integrated_volume_matches_the_config_and_standalone_logic(patched):
    calls, _sessions, tmp = patched
    store = IntegrationStore(tmp / "data", tmp / "notes", tmp / "reviews")
    plan = make_plan("dictation", "DAY1", "u1", 2)
    # now() 호출 순서: 세션 id, 생성 시 기본 시작 시각, start() 호출, 종료
    clock = iter([datetime(2026, 10, 8, 9, 0, 0), datetime(2026, 10, 8, 9, 0, 1), datetime(2026, 10, 8, 9, 0, 2),
                  datetime(2026, 10, 8, 9, 5, 2)])
    runner = DictationRunner(plan, _services(), store=store, sessions_dir=_sessions, now=lambda: next(clock))
    finished = []
    runner.finished.connect(finished.append)
    runner.start()
    window = runner.widget()
    try:
        assert (runner.batch_size, plan.block_count) == (2, 3)
        assert len(window._sentences) == 6  # 문항 2 x 블록 3
        window.flow_begin()  # FlowHost가 안내문 뒤에 활동을 시작하는 것과 같다
        QCoreApplication.processEvents()

        assert calls["checkpoints"] == [(1, 3), (2, 3), (3, 3)]  # 블록 종료의 "n / 전체 블록"이 config를 따른다
        assert [(t, b) for t, b, _ in calls["run_trial"]] == [(1, 1), (2, 1), (3, 2), (4, 2), (5, 3), (6, 3)]
        assert len(finished) == 1
        result = finished[0]
        assert result.status == "completed" and (result.planned_blocks, result.completed_blocks) == (3, 3)
        assert result.started_at == datetime(2026, 10, 8, 9, 0, 2).isoformat()  # start() 호출 시각(역산 아님)
        assert result.ended_at == datetime(2026, 10, 8, 9, 5, 2).isoformat()
        assert result.duration_sec == pytest.approx(300.0)
        assert result.activity_id == "dictation" and result.day_session_id == "DAY1" and result.user_id == "u1"
        assert result.allocation_score == pytest.approx(100.0) and result.allocation_score_basis == "word_match_rate"
        assert result.quality.total_trials == 6 and result.quality.low_confidence_trials is None
        snapshot = result.settings_snapshot
        assert snapshot["volume"]["items_per_block"] == 2 and snapshot["volume"]["blocks"] == 3
        assert snapshot["clock_source"] == "perf_counter" and snapshot["batch_size"] == 2

        loaded = ReportRepository(store).load("u1", "dictation", runner.session_id)
        assert len(loaded.trials) == 6 and loaded.result.session_id == runner.session_id
        assert [b.block_index for b in loaded.summary.blocks] == [1, 2, 3]
        assert all(b.trial_count == 2 and b.score_mean == pytest.approx(100.0) for b in loaded.summary.blocks)
        # 원본 파일(활동이 기존 위치에 쓰는 것)은 그대로 있고 기존 필드(accuracy_mean)도 지워지지 않았다
        original = json.loads((_sessions / f"{runner.session_id}_summary.json").read_text(encoding="utf-8"))
        assert "accuracy_mean" in original["blocks"][0]
        assert len(dictation_repository.load_session_trials(runner.session_id, _sessions)) == 6
    finally:
        runner.stop()
        window.close()


def test_adapter_does_not_auto_start_the_activity(patched):
    calls, _sessions, tmp = patched
    runner = DictationRunner(make_plan("dictation", "DAY1", "u1", 1), _services(),
                             store=IntegrationStore(tmp / "d", tmp / "n", tmp / "r"), sessions_dir=_sessions)
    runner.start()

    assert calls["run_trial"] == [] and runner.widget().worker is None  # 시작하기 버튼을 기다린다
    runner.stop()


def test_registered_runner_is_created_through_the_registry(patched):
    _calls, _sessions, tmp = patched
    registry = ActivityRegistry()
    register_dictation(registry, store=IntegrationStore(tmp / "d", tmp / "n", tmp / "r"), sessions_dir=_sessions)

    assert [m.activity_id for m in registry.list()] == ["dictation"]
    assert registry.get("dictation").manifest.block_spec.trials_per_block == 2
    runner = registry.create(make_plan("dictation", "D", "u", 1), _services())
    assert isinstance(runner, DictationRunner)
    runner.stop()


# ------------------------------------------------------------------ stop()

def test_stop_is_safe_before_start_and_twice(patched):
    _calls, _sessions, tmp = patched
    runner = DictationRunner(make_plan("dictation", "D", "u", 1), _services(),
                             store=IntegrationStore(tmp / "d", tmp / "n", tmp / "r"), sessions_dir=_sessions)
    stopped = []
    runner.stopped.connect(lambda: stopped.append(1))

    runner.stop()
    runner.stop()
    QCoreApplication.processEvents()

    assert len(stopped) == 1 and runner.result is None


def test_programmatic_stop_mid_session_saves_partial_without_modal(monkeypatch, tmp_path):
    sessions = tmp_path / "activity_sessions"
    release = threading.Event()
    started_second = threading.Event()

    def fake_run_trial(sentence, tts, stt, session_timer, session_id, user_id, trial_index, block_index, abort_event=None, **kwargs):
        if trial_index == 2:  # 두 번째 문항에서 "듣는 중"으로 멈춰 있다가 중단 신호를 받는다
            started_second.set()
            abort_event.wait(5)
        return _trial(sentence, trial_index, block_index, session_id, user_id)

    monkeypatch.setattr("ui.dictation_session_worker.run_trial", fake_run_trial)
    monkeypatch.setattr("ui.dictation_session_worker.save_trial", lambda trial: dictation_repository.save_trial(trial, sessions))
    monkeypatch.setattr("ui.dictation_session_worker.save_session_summary",
                        lambda summary: dictation_repository.save_session_summary(summary, sessions))
    monkeypatch.setattr(QMessageBox, "question", staticmethod(lambda *a, **k: pytest.fail("modal dialog must not appear")))

    store = IntegrationStore(tmp_path / "d", tmp_path / "n", tmp_path / "r")
    runner = DictationRunner(make_plan("dictation", "DAY1", "u1", 1), _services(), store=store, sessions_dir=sessions)
    aborted, finished = [], []
    runner.aborted.connect(aborted.append)
    runner.finished.connect(finished.append)
    runner.start()
    runner.begin()  # 진짜 QThread 시작
    assert started_second.wait(5)

    runner.stop()
    QCoreApplication.processEvents()

    assert runner.stop_errors == [] and finished == [] and len(aborted) == 1
    assert runner.result.status == "partial" and runner.result.completed_blocks == 0
    assert runner.result.quality.total_trials == 1  # 중단된 두 번째 문항은 저장되지 않는다
    assert len(dictation_repository.load_session_trials(runner.session_id, sessions)) == 1
    loaded = ReportRepository(store).load("u1", "dictation", runner.session_id)
    assert loaded.result.status == "partial" and len(loaded.trials) == 1
    runner.stop()  # 두 번째 호출도 안전


def test_closing_the_window_never_opens_its_own_dialog_the_flow_controller_asks_instead(monkeypatch):
    window = DictationUserWindow(tts=FakeTTS(), stt=object(), user_id="solo", session_id="S")
    stopped = []

    class RunningWorker:
        def isRunning(self):
            return True

        def stop(self):
            stopped.append(1)

    window.worker = RunningWorker()
    monkeypatch.setattr(QMessageBox, "question", staticmethod(lambda *a, **k: pytest.fail("창이 직접 묻지 않는다")))
    from PyQt5.QtGui import QCloseEvent

    event = QCloseEvent()
    window.closeEvent(event)

    assert stopped == [1]  # "활동을 중단하시겠습니까?" 확인은 DailyFlowController가 앱 단위로 맡는다
    window.worker = None


def test_snapshot_records_the_actual_plan_not_the_config_default(patched):
    """테스트 모드에서 2블록 x 2문제로 돌리면 상담가 개요가 4/6이 아니라 4/4여야 한다."""
    from dataclasses import replace

    from core.integration.volume import volume_for

    _calls, _sessions, tmp = patched
    store = IntegrationStore(tmp / "data", tmp / "notes", tmp / "reviews")
    spec = replace(volume_for("dictation"), blocks=2, items_per_block=2)
    plan = make_plan("dictation", "DAY1", "u1", 2, volume=spec)
    runner = DictationRunner(plan, _services(), store=store, sessions_dir=_sessions)
    runner.start()
    try:
        snapshot = runner._settings_snapshot()
        assert snapshot["planned_items"] == 4
        assert (snapshot["volume"]["blocks"], snapshot["volume"]["items_per_block"], snapshot["volume"]["total_items"]) == (2, 2, 4)
    finally:
        runner.widget().close()
