"""voice_response 테스트 보조: 실제 소리·장치 없이 활동 워커를 돌리는 가짜 재생기와 입력 대본."""
import json
import random
import time
from pathlib import Path

from PyQt5.QtWidgets import QApplication

from cheonggi_baekgi_helpers import RecordingTTS
from core.integration.plans import make_plan
from core.integration.services import build_services
from core.integration.storage import IntegrationStore

_REPO_ROOT = Path(__file__).resolve().parents[1]


class FakeAudio:
    """AudioPlayer 대용. 워커가 만든 문제의 발화를 순서대로 '재생'하며, 정해진 입력을 워커에 넣는다.

    policy(problem_index, utterance) -> [(key, rt_ms), ...]. 기본은 화자 전환마다 정답 키를 400ms에 누른다."""

    def __init__(self, window, problems_log, policy=None):
        self.window = window
        self.problems_log = problems_log
        self.calls = 0
        self.clock = None  # 가상 시간(초): 발화 길이 + 간격만큼 앞으로 간다(실제로 기다리지 않는다)
        self.policy = policy or self.correct_policy

    @staticmethod
    def correct_policy(problem_index, utterance):
        return [(utterance.correct_key, 400.0)] if utterance.is_transition else []

    def preload(self, path):
        pass

    def play(self, path, on_onset=None):
        flat = [(i, u) for i, problem in enumerate(self.problems_log) for u in problem.utterances]
        problem_index, utterance = flat[self.calls]
        self.calls += 1
        if self.clock is None or utterance.is_first and utterance.index == 0:
            self.clock = max(self.clock or 0.0, time.perf_counter()) + 5.0  # 문제 사이 간격
        onset = self.clock
        self.clock += (utterance.duration_ms + 500) / 1000
        if on_onset:
            on_onset(onset)
        for key, rt_ms in self.policy(problem_index, utterance):
            self.window.worker.record_key(key, onset + rt_ms / 1000, "KeyPress", False)
        return onset, 0.001


import ui.voice_reaction.session_worker as _sw

_ORIGINAL_BUILD = _sw.build_problem  # 여러 번 감싸도 로그가 겹치지 않게 원본을 한 번만 잡아 둔다


def patch_worker(monkeypatch, window_holder, policy=None, hold_in_cue=False):
    """session_worker 모듈의 시간 상수·난수·무거운 의존성을 바꿔 끼운다. 반환: 문제 로그."""
    import ui.voice_reaction.session_worker as sw

    log = []
    original_build = _ORIGINAL_BUILD

    def build(script_id, script, manifest, seed):
        problem = original_build(script_id, script, manifest, seed)
        log.append(problem)
        return problem

    monkeypatch.setattr(sw, "build_problem", build)
    monkeypatch.setattr(sw, "random", random.Random(5))
    monkeypatch.setattr(sw, "BETWEEN_PROBLEMS_S", 0)
    monkeypatch.setattr(sw, "GAP_MS", 1)
    return log


def make_runner(tmp_path, monkeypatch, policy=None, plan=None, now=None, volume_table=None, store=None, services=None):
    from datetime import datetime

    from core.integration.adapters.voice_response import VoiceResponseRunner

    holder = {}
    log = patch_worker(monkeypatch, holder)
    store = store or IntegrationStore(tmp_path / "data", tmp_path / "notes", tmp_path / "reviews")
    tts = RecordingTTS() if services is None else services.tts
    audio_box = {}

    class Proxy:  # 윈도가 만들어지기 전에 주입해야 하므로 창을 나중에 연결한다
        def __init__(self):
            self.inner = None

        def preload(self, path):
            pass

        def stop(self):
            pass

        def reset(self):
            pass

        def play(self, path, on_onset=None):
            return self.inner.play(path, on_onset)

    proxy = Proxy()
    plays = []
    runner = VoiceResponseRunner(
        plan or make_plan("voice_response", "DAY1", "u1", 1), services or build_services(tts=tts), store=store,
        sessions_dir=tmp_path / "vr", now=now or datetime.now, volume_table=volume_table,
        window_kwargs=dict(worker_kwargs=dict(audio_player=proxy, play_sound=plays.append, beep=lambda f, d: None)))
    proxy.inner = FakeAudio(runner.widget(), log, policy)
    return runner, runner.widget(), store, log, tts, plays


def drive(runner, window, timeout=15.0):
    """시작 버튼을 누르고, 안내 선택(바로 시작)을 대신 눌러 세션이 끝날 때까지 이벤트를 돈다."""
    runner.start()
    runner.block_completed.connect(lambda _m, _n: runner.continue_after_block())  # 블록 종료 화면의 계속하기를 대신 누른다
    runner.begin()  # 시작 화면·안내문은 FlowHost가 맡는다
    app = QApplication.instance()
    end = time.time() + timeout
    while time.time() < end and runner.result is None:
        app.processEvents()
        if window._awaiting_cue_choice:
            window._on_cue_choice(False)
        time.sleep(0.002)
    app.processEvents()
    if runner.result is None:
        raise AssertionError("session did not finish in time")


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))
