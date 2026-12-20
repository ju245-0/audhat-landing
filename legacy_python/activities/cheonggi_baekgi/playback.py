"""문항 음원 재생 어댑터. play(item) -> started(onset ms) / finished() / error(str) 시그널.

기존 AudioPlayer(activities.voice_reaction.audio_player, 수정 없이 import)를 주입 가능한 형태로 감싼다.
시각은 time.perf_counter 기반(ms)이라 키 시각(perf_counter_ns)과 같은 시계다.
세션 실행 코드는 네트워크/TTS를 쓰지 않고, 사전 생성된 wav만 재생한다.
"""
from __future__ import annotations

import threading
from pathlib import Path

from PyQt5.QtCore import QObject, pyqtSignal

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.manifest import audio_path, duration_ms


class ItemPlayback(QObject):
    started = pyqtSignal(float)  # 실제 소리가 나오기 시작하는 시각(ms)
    finished = pyqtSignal()  # 재생 종료(play 1회당 정확히 1회). 종료 "시각"은 신호에 담지 않는다(null 저장 방침).
    error = pyqtSignal(str)

    def __init__(self, manifest: dict, audio_dir: Path = config.AUDIO_DIR, player=None, parent=None):
        super().__init__(parent)
        self._manifest = manifest
        self._audio_dir = audio_dir
        self._player = player
        self._thread: threading.Thread | None = None
        self._lock = threading.Lock()

    def _get_player(self):
        if self._player is None:
            from activities.voice_reaction.audio_player import AudioPlayer

            self._player = AudioPlayer()
        return self._player

    def duration_ms(self, dsl: str) -> float:
        return duration_ms(self._manifest, dsl)

    def path_for(self, dsl: str) -> Path:
        return audio_path(self._manifest, dsl, self._audio_dir)

    def preload(self, dsls) -> list[str]:
        """세션 시작 전에 디코딩해 둔다. 누락/오류가 있으면 해당 item 목록을 돌려준다."""
        failed = []
        for dsl in dsls:
            try:
                path = self.path_for(dsl)
                if not path.is_file():
                    raise FileNotFoundError(path.name)
                self._get_player().preload(str(path))
            except Exception:
                failed.append(dsl)
        return failed

    def play(self, dsl: str) -> None:
        """비동기 재생. 재생 중에 또 호출하면 에러."""
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                self.error.emit("playback already in progress")
                return
            try:
                path = self.path_for(dsl)
            except KeyError:
                self.error.emit(f"item not in manifest: {dsl}")
                return
            if not path.is_file():
                self.error.emit(f"audio file missing: {path.name}")
                return
            self._thread = threading.Thread(target=self._run, args=(str(path),), daemon=True)
            self._thread.start()

    def stop(self) -> None:
        """재생 중인 소리를 바로 끊는다(일시정지·Skip·중단용). 새로 play()하기 전에 reset()으로 풀어 준다."""
        player = self._player
        if player is not None and hasattr(player, "stop"):
            player.stop()

    def reset(self) -> None:
        player = self._player
        if player is not None and hasattr(player, "reset"):
            player.reset()

    def wait(self, timeout: float | None = None) -> None:
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def _run(self, path: str) -> None:
        try:
            self._get_player().play(path, on_onset=lambda onset_s: self.started.emit(onset_s * 1000))
        except Exception as exc:
            self.error.emit(f"playback failed: {exc}")
            return
        self.finished.emit()
