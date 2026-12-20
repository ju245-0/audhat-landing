"""일시정지 상태. 워커 스레드와 GUI 스레드가 함께 본다.

pause()를 부르면 generation이 올라가고 resume 대기 상태가 된다. 워커는 문항 하나를 시작할 때 generation을 기억해 두었다가
문항이 끝났을 때 값이 달라졌으면(그 사이 일시정지가 있었으면) 그 문항 기록을 버리고, resume될 때까지 기다린 뒤 문항을 처음부터 다시 한다.
다시 한 문항에는 "재시작" 태그를 남긴다(반응 시간은 다시 재생한 시점부터 잰다).
"""
from __future__ import annotations

import threading


class PauseControl:
    def __init__(self) -> None:
        self._resume = threading.Event()
        self._resume.set()
        self._generation = 0
        self._lock = threading.Lock()

    @property
    def generation(self) -> int:
        return self._generation

    @property
    def paused(self) -> bool:
        return not self._resume.is_set()

    def pause(self) -> None:
        with self._lock:
            self._generation += 1
            self._resume.clear()

    def resume(self) -> None:
        self._resume.set()

    def changed_since(self, generation: int) -> bool:
        return self._generation != generation

    def wait_resume(self, stop_event: threading.Event | None = None, poll_s: float = 0.05) -> bool:
        """resume될 때까지 기다린다. stop_event가 먼저 켜지면 False."""
        while not self._resume.wait(poll_s):
            if stop_event is not None and stop_event.is_set():
                return False
        return not (stop_event is not None and stop_event.is_set())
