import json
from datetime import datetime

import pytest
from PyQt5.QtCore import QCoreApplication, Qt
from PyQt5.QtGui import QInputMethodEvent
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication

from activities.recall_answer import config as recall_config
from core.integration.adapters.recall_answer import RecallAnswerRunner, allocation_score, to_common_trials
from core.integration.bootstrap import build_registry
from core.integration.plans import make_plan
from core.integration.services import build_services
from core.integration.storage import IntegrationStore, ReportRepository
from core.integration.volume import VolumeError

_APP = QApplication.instance() or QApplication([])


class FakeTTS:
    def __init__(self):
        self.spoken = []

    def speak(self, text):
        self.spoken.append(text)


def _correct(question):
    return ", ".join(unit.canonical for unit in question.units)


@pytest.fixture
def env(monkeypatch, tmp_path):
    monkeypatch.setattr("winsound.Beep", lambda frequency, duration: None)
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    return store, tmp_path / "recall_sessions", tmp_path


def _runner(env, blocks=2, now=datetime.now):
    store, sessions, _tmp = env
    runner = RecallAnswerRunner(make_plan("recall_answer", "DAY1", "u1", 2), build_services(tts=FakeTTS()),
                                store=store, sessions_dir=sessions, now=now) if blocks == 2 else None
    return runner


def _wire_responder(runner, responder):
    """answer_window_started마다 질문별 응답을 실제 입력 위젯에 입력한다(IME 확정 이벤트 + Enter)."""
    window = runner.widget()
    window.audio_sequence._wait = lambda _seconds: None
    worker, screen = window.worker, window.activity_screen
    worker.block_completed.connect(lambda _m, _n: worker.continue_after_block())  # 블록 종료 화면의 계속하기를 대신 누른다
    screen.response_submitted.connect(worker.submit_response)
    questions = window._ordered_questions()
    counter = [0]

    def on_window(_t0):
        index = counter[0]
        counter[0] += 1
        action = responder(index, questions[index])
        if action is None:
            screen.answer_input._submit_automatically()
            return
        event = QInputMethodEvent()
        event.setCommitString(action)
        QApplication.sendEvent(screen.answer_input, event)
        QTest.keyClick(screen.answer_input, Qt.Key_Return)
        QCoreApplication.processEvents()

    worker.answer_window_started.connect(on_window)
    return window


# ------------------------------------------------------------------ 분량 덮어쓰기

def test_runner_passes_the_config_volume_to_the_window_directly(env):
    store, sessions, _ = env
    plan = make_plan("recall_answer", "DAY1", "u1", 2)
    plan.block_count = 1  # 분량을 바꾸면 코드 수정 없이 활동이 따라간다
    runner = RecallAnswerRunner(plan, build_services(tts=FakeTTS()), store=store, sessions_dir=sessions)

    assert len(runner.widget()._ordered_questions()) == 2  # 이야기 1개 x 질문 2개
    assert runner.planned_items == 2
    assert recall_config.BLOCKS_PER_SESSION == 2  # 활동 모듈 상수는 건드리지 않는다
    runner.stop()


def test_problems_per_block_is_configurable_and_a_problem_is_a_story_with_two_questions(env):
    store, sessions, _ = env
    table = {"recall_answer": {"items_per_block": 2, "blocks": 2}}
    plan = make_plan("recall_answer", "D", "u", 1, volume_table=table)
    runner = RecallAnswerRunner(plan, build_services(tts=FakeTTS()), store=store, sessions_dir=sessions, volume_table=table)

    assert (plan.block_count, plan.trials_per_block) == (2, 2)
    assert runner.planned_items == 2 * 2 * 2  # 블록 2 x 문제 2 x 질문 2
    assert runner.warnings == []
    runner.stop()


def test_config_larger_than_the_bank_warns_before_running_and_uses_what_exists(env):
    store, sessions, _ = env
    table = {"recall_answer": {"items_per_block": 3, "blocks": 4}}
    plan = make_plan("recall_answer", "D", "u", 1, volume_table=table)
    runner = RecallAnswerRunner(plan, build_services(tts=FakeTTS()), store=store, sessions_dir=sessions, volume_table=table)

    assert runner.warnings and "12" in runner.warnings[0]
    assert runner.planned_items == 5 * 2  # 은행의 지문 5개만 출제
    runner.stop()


# ------------------------------------------------------------------ 통합 모드로 끝까지

def test_integrated_run_completes_without_own_mood_or_result_screen(env):
    store, sessions, tmp = env
    clock = iter([datetime(2026, 10, 8, 9, 0, 0), datetime(2026, 10, 8, 9, 0, 1), datetime(2026, 10, 8, 9, 0, 2),
                  datetime(2026, 10, 8, 9, 2, 2)])
    runner = RecallAnswerRunner(make_plan("recall_answer", "DAY1", "u1", 2), build_services(tts=FakeTTS()),
                                store=store, sessions_dir=sessions, now=lambda: next(clock))
    finished, aborted = [], []
    runner.finished.connect(finished.append)
    runner.aborted.connect(aborted.append)
    window = _wire_responder(runner, lambda i, q: _correct(q))
    runner.start()
    assert runner.result_panel() is None

    window.worker.run()
    QCoreApplication.processEvents()

    assert len(finished) == 1 and aborted == []
    result = finished[0]
    assert (result.status, result.planned_blocks, result.completed_blocks) == ("completed", 2, 2)
    assert result.allocation_score == pytest.approx(100.0) and result.allocation_score_basis == "score_rate"
    assert result.started_at == datetime(2026, 10, 8, 9, 0, 2).isoformat()  # start() 호출 시각
    assert result.duration_sec == pytest.approx(120.0) and result.quality.total_trials == 4
    snapshot = result.settings_snapshot
    assert snapshot["volume"]["items_per_block"] == 1 and snapshot["volume"]["blocks"] == 2
    assert snapshot["stories_per_block"] == 1 and snapshot["questions_per_block"] == 2
    assert snapshot["clock_source"] == "monotonic_ns" and snapshot["config_snapshot_id"]

    loaded = ReportRepository(store).load("u1", "recall_answer", runner.session_id)
    assert len(loaded.trials) == 4 and loaded.summary.metrics["total_score"] == 4.0
    assert [b.block_index for b in loaded.summary.blocks] == [1, 2]
    first = loaded.trials[0]
    assert first.activity_id == "recall_answer" and first.score == 100.0 and first.outcome_label == "correct"
    assert first.stimulus_id == "S01Q1" and first.condition["story_id"] == "S01"
    assert first.detail["response_text_raw"] == "사과" and first.low_confidence is None
    assert first.response_delay_sec is not None and first.trial_duration_sec is None
    assert first.stimulus_end_ms == 0.0  # 활동 내부 시계 기준 세션 상대값(첫 trial t0 = 0)
    # 원본 저장소는 그대로 있다
    assert len(json.loads((sessions / f"{runner.session_id}.json").read_text(encoding="utf-8"))) == 4

    panel = runner.result_panel()
    assert panel is not None and panel.result_table.rowCount() == 4 and panel.total_label.text().startswith("총점")
    runner.stop()


def test_scoring_is_not_changed_and_allocation_uses_the_trial_scores(env):
    runner = _runner(env)
    window = _wire_responder(runner, lambda i, q: "사과가" if i == 0 else ("전혀다른말" if i == 1 else _correct(q)))
    runner.start()

    window.worker.run()
    QCoreApplication.processEvents()

    result = runner.result
    records = window.records
    assert [r.status for r in records] == ["correct", "incorrect", "correct", "correct"]
    assert result.allocation_score == pytest.approx(75.0) == pytest.approx(allocation_score(records))
    assert records[0].needs_review is True and any("검토 대기" in w for w in result.quality.warnings)
    runner.stop()


def test_invalid_trials_are_excluded_from_allocation_but_kept_in_the_copy(env):
    runner = _runner(env)
    window = _wire_responder(runner, lambda i, q: _correct(q))
    runner.start()
    window.audio_sequence.play_question = _failing_nth_question(window.audio_sequence.play_question, 4)

    window.worker.run()
    QCoreApplication.processEvents()

    records = window.records
    invalid = [r for r in records if r.invalid]
    assert invalid and runner.result.quality.invalid_trials == len(invalid)
    common = to_common_trials(records, runner.plan)
    bad = [c for c in common if c.invalid]
    assert bad and all(c.score is None and c.outcome_label == "invalid" and c.stimulus_end_ms is None for c in bad)
    assert runner.result.allocation_score == pytest.approx(100.0)  # 유효 trial만 센다
    assert runner.result.quality.total_trials == len(records)
    runner.stop()


def _failing_nth_question(original, nth):
    state = {"n": 0}

    def play(question):
        state["n"] += 1
        if state["n"] == nth:
            raise OSError("question audio broken")
        return original(question)

    return play


# ------------------------------------------------------------------ stop / abort

def test_stop_mid_session_with_a_real_thread_saves_partial_and_does_not_pop_screens(env):
    store, sessions, _tmp = env
    runner = _runner(env)
    window = runner.widget()
    window.audio_sequence._wait = lambda _seconds: None
    screen = window.activity_screen
    screen.response_submitted.connect(window.worker.submit_response)
    waiting = {"second": False}
    questions = window._ordered_questions()
    count = [0]

    def on_window(_t0):
        count[0] += 1
        if count[0] == 1:
            event = QInputMethodEvent()
            event.setCommitString(_correct(questions[0]))
            QApplication.sendEvent(screen.answer_input, event)
            QTest.keyClick(screen.answer_input, Qt.Key_Return)
        else:
            waiting["second"] = True  # 두 번째 질문에서 입력 대기 중

    window.worker.answer_window_started.connect(on_window)
    aborted, finished = [], []
    runner.aborted.connect(aborted.append)
    runner.finished.connect(finished.append)
    runner.start()
    runner.begin()  # 진짜 QThread 시작(시작 화면과 안내문은 FlowHost가 맡는다)
    for _ in range(200):
        if waiting["second"]:
            break
        QTest.qWait(25)
    assert waiting["second"]

    runner.stop()
    runner.stop()  # 멱등
    QCoreApplication.processEvents()

    assert finished == [] and len(aborted) == 1
    result = runner.result
    assert result.status == "partial" and result.completed_blocks == 0  # 첫 이야기의 질문 2개가 다 끝나지 않았다
    assert result.quality.invalid_trials == 1 and result.quality.total_trials == 2  # 중단된 trial은 invalid로 남는다
    loaded = ReportRepository(store).load("u1", "recall_answer", runner.session_id)
    assert loaded.result.status == "partial" and [t.invalid for t in loaded.trials] == [False, True]
    assert result.allocation_score == pytest.approx(100.0)  # 유효 trial 1개(정답)


def test_closing_the_window_before_completion_is_reported_as_aborted(env):
    runner = _runner(env)
    aborted, finished = [], []
    runner.aborted.connect(aborted.append)
    runner.finished.connect(finished.append)
    runner.start()

    runner.widget().close()
    QCoreApplication.processEvents()

    assert finished == [] and len(aborted) == 1 and "window closed" in aborted[0]
    assert runner.result.status == "aborted"  # 유효 기록이 없다
    runner.stop()


def test_stop_before_start_is_safe(env):
    runner = _runner(env)
    stopped = []
    runner.stopped.connect(lambda: stopped.append(1))

    runner.stop()
    runner.stop()
    QCoreApplication.processEvents()

    assert len(stopped) == 1 and runner.result is None


def test_registered_manifest_and_factory_follow_the_config(env):
    store, sessions, _ = env
    registry = build_registry(store=store, recall_answer={"sessions_dir": sessions})

    manifest = registry.get("recall_answer").manifest
    assert (manifest.block_spec.trials_per_block, manifest.block_spec.blocks_range) == (1, (2, 2))
    assert manifest.block_spec.block_weight == pytest.approx(5.0) and manifest.main_domain == "청각-언어 기억·재현"
    runner = registry.create(make_plan("recall_answer", "D", "u", 1), build_services(tts=FakeTTS()))
    assert isinstance(runner, RecallAnswerRunner)
    runner.stop()
    assert recall_config.BLOCKS_PER_SESSION == 2
