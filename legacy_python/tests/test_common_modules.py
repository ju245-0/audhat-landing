"""공통 모듈: 키 입력 규칙(KeyPressGate), 공통 TTS 모듈(SpeechService), planner 무작위 순서, 활동 설정(config)."""
import random
import re
import threading
import time

import pytest
from PyQt5.QtCore import QEvent, Qt
from PyQt5.QtGui import QKeyEvent
from PyQt5.QtWidgets import QApplication, QWidget

from core.integration import config
from core.integration.planner import Planner, shuffle_order
from core.integration.storage import IntegrationStore
from speech.service import SpeechService, default_service
from ui.flow.key_gate import GlobalKeyFilter, KeyPressGate

_APP = QApplication.instance() or QApplication([])


# ------------------------------------------------------------------ 키 입력 규칙
def test_gate_accepts_a_press_once_and_ignores_auto_repeat_and_held_duplicates_until_release():
    gate = KeyPressGate()
    assert gate.press("F") is True
    assert gate.press("F", is_auto_repeat=True) is False
    assert gate.press("F") is False  # 뗀 적 없는 같은 키
    assert gate.press("J") is True  # 다른 키는 그대로 입력된다
    gate.release("F", is_auto_repeat=True)  # 일부 환경의 가짜 release는 무시
    assert gate.press("F") is False
    gate.release("F")
    assert gate.press("F") is True
    gate.reset()
    assert gate.press("J") is True


def test_global_filter_reports_each_physical_press_exactly_once_with_the_press_timestamp():
    seen = []
    widget = QWidget()
    widget.show()
    filt = GlobalKeyFilter(lambda key, text, ts: seen.append((key, ts)) and False, receiver=widget)
    filt.install()
    try:
        def send(kind, auto=False):
            QApplication.sendEvent(widget, QKeyEvent(kind, Qt.Key_Space, Qt.NoModifier, " ", auto, 1))

        before = time.perf_counter()
        send(QEvent.KeyPress)
        after = time.perf_counter()
        for _ in range(5):
            send(QEvent.KeyPress, auto=True)  # 키를 계속 누르고 있는 동안
        send(QEvent.KeyPress)
        assert len(seen) == 1 and before <= seen[0][1] <= after  # 누르는 순간(keydown)의 시각
        send(QEvent.KeyRelease)
        send(QEvent.KeyPress)
        assert len(seen) == 2
    finally:
        filt.remove()
        widget.close()


def test_global_filter_ignores_modifier_keys_and_keys_outside_its_scope():
    seen = []
    inside, outside = QWidget(), QWidget()
    filt = GlobalKeyFilter(lambda key, text, ts: seen.append(key) and False, receiver=inside)
    filt.install()
    try:
        QApplication.sendEvent(inside, QKeyEvent(QEvent.KeyPress, Qt.Key_Shift, Qt.ShiftModifier))
        QApplication.sendEvent(outside, QKeyEvent(QEvent.KeyPress, Qt.Key_F, Qt.NoModifier, "f"))
        assert seen == []
    finally:
        filt.remove()


# ------------------------------------------------------------------ 공통 TTS 모듈
class _Backend:
    def __init__(self, fail=False):
        self.calls, self.fail, self.stopped = [], fail, 0

    def speak(self, text, voice, cancelled):
        if self.fail:
            raise RuntimeError("403")
        self.calls.append((voice, text))

    def play_file(self, path, cancelled):
        self.calls.append(("file", path))

    def stop(self):
        self.stopped += 1


def test_voice_settings_live_in_one_config_place_with_sunhi_as_the_system_voice():
    assert config.TTS_VOICES["system"] == "ko-KR-SunHiNeural"
    assert config.TTS_VOICES["dictation_sentence"] == "ko-KR-InJoonNeural"  # 받아 말하기 문장은 남성 음성
    assert "recall_story" in config.TTS_VOICES and config.TTS_FALLBACK["enabled"] is True
    assert SpeechService().voice_for("system") == "ko-KR-SunHiNeural"


def test_roles_pick_their_configured_voice_and_unknown_roles_fall_back_to_the_system_voice():
    backend = _Backend()
    service = SpeechService(voices={"system": "S", "dictation_sentence": "M"}, primary=backend, fallback_backend=_Backend())
    service.view("dictation_sentence").speak("문장")
    service.view("system").speak("안내")
    service.view("nonexistent").speak("기타")
    service.voice_view("ko-KR-HyunsuMultilingualNeural").speak("화자")
    assert backend.calls == [("M", "문장"), ("S", "안내"), ("S", "기타"), ("ko-KR-HyunsuMultilingualNeural", "화자")]


def test_edge_failure_switches_to_the_offline_fallback_and_stays_there():
    primary, fallback = _Backend(fail=True), _Backend()
    service = SpeechService(voices={"system": "S"}, primary=primary, fallback_backend=fallback)
    service.speak("a")
    service.speak("b")
    assert [t for _v, t in fallback.calls] == ["a", "b"] and service.primary_failed and "RuntimeError" in service.last_error


def test_interrupt_stops_current_playback_and_blocks_new_speech_until_resume():
    backend = _Backend()
    service = SpeechService(voices={"system": "S"}, primary=backend, fallback_backend=_Backend())
    service.interrupt()
    assert backend.stopped == 1 and service.interrupted
    service.speak("멈춘 동안")
    assert backend.calls == []  # 일시정지 중에는 소리가 나지 않는다
    service.resume()
    service.speak("이어서")
    assert backend.calls == [("S", "이어서")]


def test_interrupt_cuts_a_blocking_speak_that_is_running_in_another_thread():
    class Slow(_Backend):
        def speak(self, text, voice, cancelled):
            cancelled.wait(5)  # 취소되기 전까지 재생 중

    service = SpeechService(voices={"system": "S"}, primary=Slow(), fallback_backend=_Backend())
    done = threading.Event()
    threading.Thread(target=lambda: (service.speak("긴 문장"), done.set()), daemon=True).start()
    time.sleep(0.05)
    started = time.time()
    service.interrupt()
    assert done.wait(1) and time.time() - started < 1


def test_play_file_goes_through_the_same_module_and_the_default_service_is_shared():
    backend = _Backend()
    service = SpeechService(primary=backend, fallback_backend=_Backend())
    service.play_file("x.wav")
    assert backend.calls == [("file", "x.wav")]
    assert default_service() is default_service()


def test_no_activity_code_calls_edge_tts_playsound_or_pyttsx3_directly():
    """공통 TTS 모듈(speech/service.py)과 미리 음원을 만드는 빌드 스크립트 말고는 합성·재생 라이브러리를 직접 부르지 않는다."""
    import pathlib

    root = pathlib.Path(__file__).resolve().parents[1]
    allowed = {"speech/service.py", "activities/cheonggi_baekgi/tts_build.py"}  # 지시키 누르기 wav 빌드는 단어 경계 정보가 필요해 따로 둔다
    offenders = []
    for folder in ("activities", "ui", "core", "speech"):
        for path in (root / folder).rglob("*.py"):
            rel = path.relative_to(root).as_posix()
            if rel in allowed:
                continue
            text = path.read_text(encoding="utf-8")
            if any(re.search(r"^\s*(import|from) " + name + r"", text, re.M) for name in ("edge_tts", "playsound3", "pyttsx3")):
                offenders.append(rel)
    assert offenders == [], offenders


# ------------------------------------------------------------------ planner 무작위 순서
def test_shuffle_order_is_random_but_never_starts_with_yesterdays_last_activity():
    firsts = set()
    for seed in range(60):
        order = shuffle_order(["a", "b", "c"], ["x", "c"], random.Random(seed))
        assert sorted(order) == ["a", "b", "c"] and order[0] != "c"
        firsts.add(order[0])
    assert firsts == {"a", "b"}
    orders = {tuple(shuffle_order(["a", "b", "c"], [], random.Random(seed))) for seed in range(60)}
    assert len(orders) == 6  # 순서가 무작위로 모두 나온다


def test_plan_today_stores_the_shuffled_order_and_returns_the_same_one_for_the_same_day(tmp_path):
    store = IntegrationStore(tmp_path / "data", tmp_path / "n", tmp_path / "r")
    ids = ["dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word"]
    orders = set()
    for seed in range(15):
        planner = Planner(IntegrationStore(tmp_path / f"d{seed}", tmp_path / "n", tmp_path / "r"), rng=random.Random(seed))
        day = planner.plan_today("u", "2026-10-08", ids)
        assert len(day.activities) == 3
        orders.add(tuple(day.activities))
        assert planner.plan_today("u", "2026-10-08", ids).activities == day.activities
    assert len(orders) > 4  # 같은 선정 규칙이라도 실행 순서는 날마다 무작위
    first = Planner(store, rng=random.Random(1)).plan_today("u", "2026-10-08", ids)
    again = Planner(store, rng=random.Random(2)).plan_today("u", "2026-10-08", ids)
    assert first.activities == again.activities


# ------------------------------------------------------------------ 설정
def test_volume_table_and_flow_settings_are_in_the_single_config_file():
    assert set(config.ACTIVITY_VOLUME) == {"dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word",
                                           "cheongbaek_flags", "shape_direction_switch", "listening_in_noise"}  # v2: 새 활동 3개 포함
    assert config.DAILY_ACTIVITY_COUNT == 3 and config.INPUT_DOT_MS == 200 and config.TEST_MODE_PASSWORD == "0000"
    assert len(config.BLOCK_REWARD_MESSAGES) == 5
