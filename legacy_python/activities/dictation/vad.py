from typing import Callable, Optional, Protocol

import webrtcvad

# webrtcvad는 8000/16000/32000/48000Hz, 10/20/30ms 프레임만 지원한다.
FRAME_DURATION_MS = 20
VAD_AGGRESSIVENESS = 1  # 0(관대)~3(엄격). 실기기 테스트에서 2는 실제 발화도 놓쳐서 1로 낮춤
SPEECH_END_SILENCE_SEC = 1.3  # 스펙 2-4: 1.2~1.5초 사이, 상수로 분리해 조정 가능
MIN_VOICED_FRAMES_TO_START = 2  # 순간 잡음으로 인한 오탐지를 막는 디바운스
MIN_SPEECH_DURATION_SEC = 0.3  # 이보다 짧게 말하고 바로 무음이 오면 실제 발화가 아닌 잡음으로 보고 계속 대기


class VoiceActivityDetector(Protocol):
    """webrtcvad.Vad 와 동일한 시그니처. 테스트에서 가짜 구현으로 교체하기 위한 프로토콜."""

    def is_speech(self, frame: bytes, sample_rate: int) -> bool: ...


class StreamingVAD:
    """실시간 마이크 청크를 받아 발화 시작/종료를 이벤트로 통지하는 독립 모듈 (스펙 2-2, 2-4, 2-6).

    STT 엔진과 완전히 분리되어 있어, STT를 교체하거나 VAD 파라미터(민감도, 무음 판정
    시간)를 조정해도 이 모듈만 바꾸면 된다. 오디오는 100~300ms 단위 청크(PCM16LE, mono)로
    feed()에 흘려주면 내부적으로 20ms 프레임으로 잘라 처리한다.
    """

    def __init__(
        self,
        sample_rate: int = 16000,
        on_speech_start: Optional[Callable[[float], None]] = None,
        on_speech_end: Optional[Callable[[float], None]] = None,
        vad_engine: Optional[VoiceActivityDetector] = None,
        aggressiveness: int = VAD_AGGRESSIVENESS,
        end_silence_sec: float = SPEECH_END_SILENCE_SEC,
        min_voiced_frames_to_start: int = MIN_VOICED_FRAMES_TO_START,
        min_speech_duration_sec: float = MIN_SPEECH_DURATION_SEC,
    ):
        self.sample_rate = sample_rate
        self.vad = vad_engine or webrtcvad.Vad(aggressiveness)
        self.end_silence_sec = end_silence_sec
        self.min_voiced_frames_to_start = min_voiced_frames_to_start
        self.min_speech_duration_sec = min_speech_duration_sec
        self.on_speech_start = on_speech_start
        self.on_speech_end = on_speech_end

        self.frame_len_samples = int(sample_rate * FRAME_DURATION_MS / 1000)
        self._byte_buffer = b""
        self._voiced_run = 0
        self._silence_run = 0
        self._voiced_frames_since_start = 0
        self.speech_started = False
        self.speech_start_time: Optional[float] = None
        self.ended = False

    def feed(self, chunk: bytes, chunk_start_time: float) -> None:
        """chunk: PCM16LE mono 오디오 바이트. chunk_start_time: 캡처 시각(perf_counter 등)."""
        if self.ended:
            return

        self._byte_buffer += chunk
        frame_bytes = self.frame_len_samples * 2  # int16 = 2바이트
        frame_offset = 0

        while len(self._byte_buffer) >= frame_bytes:
            frame = self._byte_buffer[:frame_bytes]
            self._byte_buffer = self._byte_buffer[frame_bytes:]
            frame_time = chunk_start_time + frame_offset * FRAME_DURATION_MS / 1000
            frame_offset += 1
            self._process_frame(frame, frame_time)
            if self.ended:
                return

    def _process_frame(self, frame: bytes, frame_time: float) -> None:
        is_speech = self.vad.is_speech(frame, self.sample_rate)

        if is_speech:
            self._voiced_run += 1
            self._silence_run = 0
            if not self.speech_started and self._voiced_run >= self.min_voiced_frames_to_start:
                self.speech_started = True
                self.speech_start_time = frame_time
                if self.on_speech_start:
                    self.on_speech_start(frame_time)
            if self.speech_started:
                self._voiced_frames_since_start += 1
        else:
            self._silence_run += 1
            self._voiced_run = 0
            silence_duration = self._silence_run * FRAME_DURATION_MS / 1000
            if self.speech_started and silence_duration >= self.end_silence_sec:
                speech_duration = self._voiced_frames_since_start * FRAME_DURATION_MS / 1000
                if speech_duration >= self.min_speech_duration_sec:
                    self.ended = True
                    if self.on_speech_end:
                        self.on_speech_end(frame_time)
                else:
                    # 너무 짧게 끊긴 소리(숨소리 등 잡음)로 보고 새 발화 시작을 다시 기다린다.
                    self.speech_started = False
                    self.speech_start_time = None
                    self._voiced_frames_since_start = 0

    def reset(self) -> None:
        self._byte_buffer = b""
        self._voiced_run = 0
        self._silence_run = 0
        self._voiced_frames_since_start = 0
        self.speech_started = False
        self.speech_start_time = None
        self.ended = False
