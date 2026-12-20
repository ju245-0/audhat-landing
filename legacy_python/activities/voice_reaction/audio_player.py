import subprocess
import threading
import time
from typing import Callable, Optional

import numpy as np
import sounddevice as sd

from activities.voice_reaction.tts_prerender import _find_ffmpeg

SAMPLE_RATE = 24000  # edge-tts mp3 원본 샘플레이트
_MAX_PLAUSIBLE_DAC_DELTA_S = 1.0


def _read_plain_wav(path: str) -> Optional[np.ndarray]:
    """샘플레이트가 SAMPLE_RATE인 16bit PCM wav면 float32 모노로 읽는다. 그 밖의 파일(mp3 등)은 None(ffmpeg가 디코드)."""
    if not str(path).lower().endswith(".wav"):
        return None
    import wave

    try:
        with wave.open(str(path), "rb") as handle:
            if handle.getsampwidth() != 2 or handle.getframerate() != SAMPLE_RATE:
                return None
            channels = handle.getnchannels()
            data = np.frombuffer(handle.readframes(handle.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    except (wave.Error, EOFError, OSError):
        return None
    return data.reshape(-1, channels).mean(axis=1) if channels > 1 else data


class AudioPlayer:
    """발화 onset을 '오디오가 실제로 나오기 시작하는 시각'으로 얻기 위한 플레이어.
    mp3를 미리 PCM으로 디코드해 두고 sounddevice 콜백으로 재생하며, 첫 콜백의
    outputBufferDacTime(없으면 stream.latency)으로 첫 샘플이 스피커에 나오는 시각을
    perf_counter 시계로 환산한다."""

    def __init__(self):
        self._ffmpeg_path: Optional[str] = None
        self._cache: dict[str, np.ndarray] = {}
        self._stop = threading.Event()  # stop()이 켜면 지금 재생이 끊기고 reset()까지 새 재생도 바로 끝난다

    @property
    def _ffmpeg(self) -> str:
        if self._ffmpeg_path is None:
            self._ffmpeg_path = _find_ffmpeg("ffmpeg")  # 처음 디코드할 때 찾는다
        return self._ffmpeg_path

    def preload(self, path: str) -> None:
        if path in self._cache:
            return
        wav = _read_plain_wav(path)
        if wav is not None:  # 지시키 누르기 같은 16bit wav는 ffmpeg 없이 바로 읽는다
            self._cache[path] = wav
            return
        raw = subprocess.run(
            [self._ffmpeg, "-v", "error", "-i", path, "-f", "f32le", "-ac", "1", "-ar", str(SAMPLE_RATE), "-"],
            check=True, capture_output=True,
        ).stdout
        self._cache[path] = np.frombuffer(raw, dtype=np.float32).copy()

    def samples(self, path: str) -> np.ndarray:
        """디코드한 샘플(float32 모노, SAMPLE_RATE). 길이 계산과 소음 합성에 쓴다."""
        self.preload(path)
        return self._cache[path]

    def stop(self) -> None:
        """재생 중인 소리를 바로 끊는다(일시정지·Skip·중단용)."""
        self._stop.set()

    def reset(self) -> None:
        self._stop.clear()

    def play(self, path: str, on_onset: Optional[Callable[[float], None]] = None) -> tuple[float, float]:
        """재생이 끝날 때까지 블로킹. (onset_ts[perf_counter], 호출~onset 지연(초))를 반환한다."""
        self.preload(path)
        if self._stop.is_set():
            return time.perf_counter(), 0.0
        data = self._cache[path]
        position = [0]
        onset = [None]
        done = threading.Event()
        holder: dict = {}

        def callback(outdata, frames, time_info, _status) -> None:
            if self._stop.is_set():
                outdata[:, 0] = 0
                raise sd.CallbackStop
            if onset[0] is None:
                delta = time_info.outputBufferDacTime - time_info.currentTime
                if not (0 <= delta < _MAX_PLAUSIBLE_DAC_DELTA_S):
                    delta = holder["stream"].latency
                onset[0] = time.perf_counter() + delta
                if on_onset:
                    on_onset(onset[0])
            chunk = data[position[0] : position[0] + frames]
            outdata[: len(chunk), 0] = chunk
            if len(chunk) < frames:
                outdata[len(chunk) :, 0] = 0
                raise sd.CallbackStop
            position[0] += frames

        stream = sd.OutputStream(
            samplerate=SAMPLE_RATE, channels=1, dtype="float32", callback=callback, finished_callback=done.set
        )
        holder["stream"] = stream
        call_ts = time.perf_counter()
        with stream:
            done.wait()
        if onset[0] is None:  # 소리가 나기 전에 끊겼다
            return time.perf_counter(), 0.0
        return onset[0], onset[0] - call_ts
