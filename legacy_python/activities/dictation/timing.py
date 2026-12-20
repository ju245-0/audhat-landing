import time
from typing import Optional


class SessionTimer:
    """세션/문항 2단계 시간 측정(스펙 6-1)을 담당한다."""

    def __init__(self):
        self._session_start = time.perf_counter()
        self._trial_start: Optional[float] = None

    def session_elapsed_sec(self) -> float:
        """세션 시작부터 지금까지의 누적 경과 시간."""
        return time.perf_counter() - self._session_start

    def start_trial(self) -> None:
        self._trial_start = time.perf_counter()

    @property
    def trial_start(self) -> float:
        if self._trial_start is None:
            raise RuntimeError("start_trial()을 먼저 호출해야 합니다.")
        return self._trial_start

    def trial_elapsed_sec(self) -> float:
        """문항 제시 시작부터 지금까지 걸린 시간."""
        return time.perf_counter() - self.trial_start
