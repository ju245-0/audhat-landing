"""새 활동 3개의 통합 실행(가짜 음원·가짜 재생기, 짧은 시간표): 실행 → 키 입력 → 시행 기록 저장 → 테스트/시연 모드 연결.

실제 TTS·소리 출력은 쓰지 않는다. 시간표는 아주 짧게 줄여 몇 초 안에 끝낸다.
"""
import json
import time

import numpy as np
import pytest
from PyQt5.QtCore import QEvent, Qt
from PyQt5.QtGui import QKeyEvent
from PyQt5.QtWidgets import QApplication

from activities.cheongbaek_flags import config as cbc
from activities.cheongbaek_flags.session import CheongbaekSession
from activities.shape_direction_switch import config as sdc
from activities.shape_direction_switch.session import ShapeSwitchSession
from core.integration import config as integration_config
from core.integration.adapters.key_activities import KeyScriptRunner, specs
from core.integration.plans import make_plan
from core.integration.services import build_services
from core.integration.storage import IntegrationStore

_APP = QApplication.instance() or QApplication([])


class FakeClips:
    def ensure_all(self, specs_):
        return {k: f"/fake/{k}.mp3" for k in specs_}

    def samples(self, path):
        return np.concatenate([np.zeros(2400), 0.3 * np.ones(12000), np.zeros(2400)]).astype(np.float32)  # 0.1초 무음 + 0.5초 소리 + 0.1초 무음

    def duration_ms(self, path):
        return 700.0


class FakePlayer:
    def __init__(self):
        self.played = []

    def play(self, path, on_onset=None):
        self.played.append(path)
        if on_onset:
            on_onset(time.perf_counter())

    def stop(self):
        pass

    def reset(self):
        pass


def pump(seconds=0.05):
    end = time.time() + seconds
    while time.time() < end:
        _APP.processEvents()
        time.sleep(0.005)


def press(window, letter):
    code = ord(letter)
    window.keyPressEvent(QKeyEvent(QEvent.KeyPress, code, Qt.NoModifier, letter))
    window.keyReleaseEvent(QKeyEvent(QEvent.KeyRelease, code, Qt.NoModifier, letter))


def wait_for(cond, timeout=20.0):
    end = time.time() + timeout
    while time.time() < end:
        _APP.processEvents()
        if cond():
            return True
        time.sleep(0.01)
    return False


def make_runner(tmp_path, activity_id, session):
    spec = specs()[activity_id]
    plan = make_plan(activity_id, "DAY1", "TEST", 1)
    plan.block_count, plan.trials_per_block = session.blocks, session.per_block
    runner = KeyScriptRunner(spec, plan, build_services(), store=IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews"),
                             clip_store=FakeClips(), player=FakePlayer(), session=session)
    return runner, plan


def run_all_blocks(runner, on_script=None):
    done = []
    runner.finished.connect(done.append)
    blocks = []
    runner.block_completed.connect(lambda m, n: blocks.append((m, n)))
    runner.start()
    runner.begin()
    seen = 0
    while not done:
        if on_script:
            on_script(runner._window)
        assert wait_for(lambda: len(blocks) > seen or done), "블록이 끝나지 않았다"
        if done:
            break
        seen = len(blocks)
        runner.continue_after_block()
    return done[0], blocks


def test_cheongbaek_runs_scores_and_saves_trial_level_records(tmp_path, monkeypatch):
    monkeypatch.setattr(cbc, "LEAD_IN_MS", 30)
    params = {"negation_ratio": 0.25, "compound_ratio": 0.0, "interval_s": 0.4}
    session = CheongbaekSession(2, 4, params, seed=5, practice=False, level=1)
    runner, plan = make_runner(tmp_path, cbc.ACTIVITY_ID, session)
    window = runner.widget()

    def answer_correctly(w):
        """각 블록이 시작되면 지시마다 알맞은 키를 정해진 시각에 누르는 흔한 흐름을 흉내 낸다."""
        pump(0.02)
        script = w._script
        if script is None:
            return
        items = [session._item(i) for i in script.meta["items"]]
        for k, item in enumerate(items):
            while w.clock() * 1000 - w._t0 < script.events[k].t_ms + 120:
                pump(0.01)
            for action in item.expected:
                press(w, cbc.CHEONGBAEK_KEYS[action])
                pump(0.02)

    result, blocks = run_all_blocks(runner, answer_correctly)
    assert blocks == [(1, 2), (2, 2)] and result.status == "completed" and result.activity_id == "cheongbaek_flags"
    trials = json.loads(open(result.trials_path, encoding="utf-8").read())
    trials = trials["trials"] if isinstance(trials, dict) else trials
    assert len(trials) == 8 and all(t["activity_id"] == "cheongbaek_flags" and t["difficulty_level"] == 1 for t in trials)
    first = trials[0]["detail"]
    for key in ("onset_ms", "press_times_ms", "decision_ms", "decision_source", "expected", "result", "kind", "practice"):
        assert key in first
    assert first["decision_source"] == "estimate" and first["practice"] is False
    assert sum(1 for t in trials if t["outcome_label"] == "COR") >= 6  # 대부분 정답(타이밍 오차로 한두 개는 흔들릴 수 있다)
    assert result.allocation_score is not None and result.allocation_score >= 75
    assert runner.result_panel() is not None


def test_cheongbaek_practice_is_shown_flagged_and_excluded_from_every_score(tmp_path, monkeypatch):
    monkeypatch.setattr(cbc, "LEAD_IN_MS", 30)
    monkeypatch.setattr("ui.new_activities.scripted_window.FEEDBACK_MS", 50)
    params = {"negation_ratio": 0.25, "compound_ratio": 0.0, "interval_s": 0.3}
    session = CheongbaekSession(1, 3, params, seed=1, practice=True, level=1)
    runner, plan = make_runner(tmp_path, cbc.ACTIVITY_ID, session)
    result, blocks = run_all_blocks(runner)
    window = runner.widget()
    assert len(window.practice_records) == len(session.practice_items) == 4 and all(r["practice"] for r in window.practice_records)
    assert len(window.records) == 3 and not any(r.get("practice") for r in window.records)  # 연습은 본 기록에 없다
    trials = json.loads(open(result.trials_path, encoding="utf-8").read())
    trials = trials["trials"] if isinstance(trials, dict) else trials
    practice = [t for t in trials if t["invalid_reason"] == "연습"]
    assert len(practice) == 4 and all(t["invalid"] and t["detail"]["practice"] and t["trial_index"] < 0 for t in practice)  # 연습은 기록에 남지만 무효 문항으로 빠진다
    assert len([t for t in trials if not t["invalid"]]) == 3
    from core.constructs import indicators as ind
    from core.integration.schema import CommonTrial

    assert len(ind.details_of([CommonTrial.from_dict(t) for t in trials])) == 3  # 지표 계산에는 연습이 들어가지 않는다


def test_shape_direction_switch_runs_and_records_cue_and_rule_per_trial(tmp_path, monkeypatch):
    monkeypatch.setattr(sdc, "CUE_DURATION_MS", 50)
    monkeypatch.setattr(sdc, "RESPONSE_WINDOW_MS", (20, 120))
    params = {"prep_s": 0.05, "cue_interval": "fixed4", "iti_s": 0.05}
    session = ShapeSwitchSession(1, 8, params, seed=3, practice=False, level=1)
    runner, plan = make_runner(tmp_path, sdc.ACTIVITY_ID, session)
    result, blocks = run_all_blocks(runner)
    assert blocks == [(1, 1)] and result.status == "completed"
    trials = json.loads(open(result.trials_path, encoding="utf-8").read())
    trials = trials["trials"] if isinstance(trials, dict) else trials
    assert len(trials) == 8
    detail = trials[0]["detail"]
    for key in ("rule", "cue_type", "position", "stimulus", "correct_key", "result", "cue_rule", "stim_onset_ms", "params", "practice"):
        assert key in detail
    assert {t["detail"]["result"] for t in trials} <= {"OMI"}  # 아무 키도 누르지 않았으므로 전부 무반응
    assert trials[0]["difficulty_level"] == 1


def test_stop_in_the_middle_saves_a_partial_record(tmp_path, monkeypatch):
    monkeypatch.setattr(cbc, "LEAD_IN_MS", 30)
    params = {"negation_ratio": 0.15, "compound_ratio": 0.0, "interval_s": 0.2}
    session = CheongbaekSession(2, 3, params, seed=2, practice=False, level=1)
    runner, plan = make_runner(tmp_path, cbc.ACTIVITY_ID, session)
    ended = []
    runner.aborted.connect(ended.append)
    blocks = []
    runner.block_completed.connect(lambda m, n: blocks.append(m))
    runner.start()
    runner.begin()
    assert wait_for(lambda: blocks)
    runner.stop()
    assert ended and runner.result.status == "partial" and runner.result.completed_blocks == 1


def test_activity_list_wiring_for_the_new_activities():
    from core.integration.bootstrap import build_registry
    from core.integration.instructions import instruction_for

    registry = build_registry()
    for activity_id in ("cheongbaek_flags", "shape_direction_switch", "listening_in_noise"):
        assert registry.get(activity_id).manifest.enabled and instruction_for(activity_id)
        assert activity_id in integration_config.ACTIVITY_LISTS["test"] and activity_id in integration_config.ACTIVITY_LISTS["demo"]
        assert activity_id not in integration_config.ACTIVITY_LISTS["daily"]


# ------------------------------------------------------------------ 소음 속 듣기 (기억하고 답변하기 창 재사용)

class FakeNoisyTTS:
    def __init__(self):
        self.spoken = []
        self.mix_log = {}

    def speak(self, text):
        self.spoken.append(text)
        for story_id, passage in (("LIN_S01", "한빛택배"), ("LIN_S02", "푸른병원"), ("LIN_S03", "환승")):
            if passage in text:
                self.mix_log[story_id] = {"talkers": 4, "snr_db_target": 5, "snr_db_measured": 5.0, "seed": None, "talkers_info": []}


def test_listening_in_noise_runs_with_the_recall_flow_and_records_noise_and_new_error_types(tmp_path, monkeypatch):
    from PyQt5.QtCore import QCoreApplication
    from PyQt5.QtGui import QInputMethodEvent
    from PyQt5.QtTest import QTest

    from core.integration.adapters.listening_in_noise import ListeningInNoiseRunner

    monkeypatch.setattr("winsound.Beep", lambda frequency, duration: None)
    store = IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    plan = make_plan("listening_in_noise", "DAY1", "TEST", 1)
    plan.block_count, plan.trials_per_block = 1, 1
    tts = FakeNoisyTTS()
    runner = ListeningInNoiseRunner(plan, build_services(tts=tts), store=store, sessions_dir=tmp_path / "lin_sessions", noisy_tts=tts)
    window = runner.widget()
    window.audio_sequence._wait = lambda _seconds: None
    worker, screen = window.worker, window.activity_screen
    worker.block_completed.connect(lambda _m, _n: worker.continue_after_block())
    screen.response_submitted.connect(worker.submit_response)
    questions = window._ordered_questions()
    answers = iter(["엉뚱한말", "정답아님"])

    def on_window(_t0):
        event = QInputMethodEvent()
        event.setCommitString(next(answers))
        QApplication.sendEvent(screen.answer_input, event)
        QTest.keyClick(screen.answer_input, Qt.Key_Return)
        QCoreApplication.processEvents()

    worker.answer_window_started.connect(on_window)
    finished = []
    runner.finished.connect(finished.append)
    runner.start()
    worker.run()
    QCoreApplication.processEvents()
    assert finished and finished[0].activity_id == "listening_in_noise" and finished[0].status == "completed"
    assert all(r.activityid == "listening_in_noise" for r in window.records)
    from core.integration.storage import ReportRepository

    loaded = ReportRepository(store).load("TEST", "listening_in_noise", runner.session_id)
    assert len(loaded.trials) == 2 and all(t.activity_id == "listening_in_noise" for t in loaded.trials)
    t = loaded.trials[0]
    assert t.difficulty_level == 1 and t.condition["talkers"] == 2 and t.condition["snr_db"] == 10.0  # 레벨 1: 2명, +10 dB
    assert t.detail["noise"] is not None and finished[0].settings_snapshot["noise"]["talkers"] == 2
    assert tts.spoken[0].startswith("여보세요") or "택배" in tts.spoken[0] or "병원" in tts.spoken[0] or "환승" in tts.spoken[0]  # 첫 소리는 지문
    runner.stop()


def test_listening_scoring_distinguishes_pre_change_and_cross_info_in_the_window_scorer():
    from activities.listening_in_noise import scoring

    stories, questions = scoring.load_samples()
    q = next(x for x in questions if x.question_id == "LIN_S02Q3")  # 진료는 몇 시인가요? 정답 11시, 변경 전 9시
    s = next(x for x in stories if x.story_id == q.story_id)
    assert scoring.score_result(q, s, "아홉 시").error_type == "pre_change"
    assert scoring.score_result(q, s, "정형외과").error_type == "cross_info"
    assert scoring.score_result(q, s, "열한 시").status == "correct"


def test_babble_preview_dialog_renders_with_the_chosen_talkers_and_snr_without_changing_config(tmp_path):
    from activities.listening_in_noise import config as lin_config
    from ui.flow.babble_preview import BabblePreviewDialog

    calls, played = [], []

    class Out:
        def play(self, samples):
            played.append(len(samples))

        def stop(self):
            played.append("stop")

    def render(text, talkers, snr):
        calls.append((text, talkers, snr))
        return np.zeros(100, dtype=np.float32), {"snr_db_measured": snr}

    before = dict(lin_config.BABBLE)
    dialog = BabblePreviewDialog(render=render, out=Out())
    dialog.talkers.setValue(4)
    dialog.snr.setValue(5.0)
    dialog.play()
    assert wait_for(lambda: played and "끝났습니다" in dialog.status.text())
    assert calls[0][1:] == (4, 5.0) and calls[0][0] in dialog.passages.values() and played == [100]
    assert dict(lin_config.BABBLE) == before  # 미리듣기는 설정을 바꾸지 않는다
    dialog.stop_button.click()
    assert played[-1] == "stop"


def test_test_settings_screen_shows_the_preview_button_only_with_listening_in_noise():
    from ui.flow.screen_test_settings import TestSettingsScreen

    screen = TestSettingsScreen()
    screen.set_activities([("dictation", "받아 말하기", 1, 1, None)])
    assert screen.preview_button.isHidden()
    screen.set_activities([("listening_in_noise", "소음 속 듣기", 2, 1, None)])
    assert not screen.preview_button.isHidden()
    opened = []
    screen.preview_factory = lambda parent: type("D", (), {"show": lambda self: opened.append(1)})()
    screen.open_babble_preview()
    assert opened == [1]


def test_render_passage_uses_other_voices_for_babble_and_a_fresh_mix_each_time():
    from activities.listening_in_noise import audio, config as lin_config

    class Store:
        def __init__(self):
            self.ensured = []

        def ensure(self, clip_id, text, voice):
            self.ensured.append((clip_id, voice))
            return clip_id

        def samples(self, path):
            freq = 150 + (abs(hash(path)) % 400)
            t = np.arange(24000) / lin_config.SAMPLE_RATE
            return (0.3 * np.sin(2 * np.pi * freq * t)).astype(np.float32)

    store = Store()
    a, ma = audio.render_passage("여보세요, 한빛택배입니다.", store, 4, 5.0)
    b, mb = audio.render_passage("여보세요, 한빛택배입니다.", store, 4, 5.0)
    assert not np.array_equal(a, b) and abs(ma["snr_db_measured"] - 5.0) < 0.1
    babble_voices = {v for cid, v in store.ensured if cid.startswith("bab_")}
    assert babble_voices == set(lin_config.BABBLE["voices"]) and lin_config.PASSAGE_VOICE not in babble_voices
    assert ma["passage_voice"] == lin_config.PASSAGE_VOICE and all(t["voice"] != lin_config.PASSAGE_VOICE for t in ma["talkers"])
