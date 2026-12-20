import os
import tempfile

from scipy.io.wavfile import write

from speech.qwen_stt import QwenSTT
from speech.streaming_stt import FinalTranscript, StreamingSpeechToText


class QwenStreamingSTT(StreamingSpeechToText):
    """QwenSTT(배치 전용 REST 엔드포인트)를 StreamingSpeechToText 인터페이스에 맞춘 어댑터.

    한계(정직하게 문서화): Qwen3-ASR 서버는 스트리밍도, confidence score도 지원하지
    않는다(실측 확인됨 - verbose_json/timestamp_granularities/logprobs 요청 모두 null).
    그래서 이 어댑터는:
    - feed_chunk()에서 partial 텍스트를 절대 주지 못한다 (항상 None).
    - end_stream()에서 지금까지 쌓인 오디오 전체를 한 번만 배치 호출한다.
    - FinalTranscript.confidence / word_confidences는 항상 None이다.

    노트북 사양 문제로 현재는 이 어댑터를 쓰고, 나중에 로컬 faster-whisper 등 진짜
    스트리밍/confidence 지원 엔진으로 교체할 때는 StreamingSpeechToText를 구현하는
    새 어댑터로 갈아끼우면 되고 pipeline.py는 수정할 필요가 없다.
    """

    def __init__(self, qwen_stt: QwenSTT, sample_rate: int = 16000):
        self.qwen_stt = qwen_stt
        self.sample_rate = sample_rate
        self._chunks: list[bytes] = []

    def start_stream(self) -> None:
        self._chunks = []

    def feed_chunk(self, chunk: bytes) -> None:
        self._chunks.append(chunk)
        return None  # 배치 엔진이라 partial 결과를 줄 수 없음

    def end_stream(self) -> FinalTranscript:
        audio_bytes = b"".join(self._chunks)
        tmp_path = self._save_temp_wav(audio_bytes)
        try:
            text = self.qwen_stt.transcribe_file(tmp_path)
        finally:
            os.remove(tmp_path)

        return FinalTranscript(text=text, confidence=None, word_confidences=None)

    def _save_temp_wav(self, audio_bytes: bytes) -> str:
        import numpy as np

        samples = np.frombuffer(audio_bytes, dtype=np.int16)
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            write(tmp.name, self.sample_rate, samples)
            return tmp.name
