import os
import tempfile

import sounddevice as sd
from openai import OpenAI
from scipy.io.wavfile import write

from speech.stt import SpeechToText

BASE_URL = "http://chat.xn--os5bwe.xn--hk3b17f.xn--3e0b707e/api/v1"
MODEL_NAME = "Qwen/Qwen3-ASR-0.6B"
SAMPLE_RATE = 16000  # Qwen3-ASR 권장 샘플레이트


class QwenSTT(SpeechToText):
    """Qwen3-ASR-0.6B 서버(vLLM, OpenAI 규격)를 사용하는 STT 구현체."""

    def __init__(self, record_seconds: int = 5, language: str = "ko"):
        api_key = os.environ.get("QWEN_API_KEY")
        if not api_key:
            raise RuntimeError("환경 변수 QWEN_API_KEY 가 설정되어 있지 않습니다.")

        self.client = OpenAI(api_key=api_key, base_url=BASE_URL)
        self.record_seconds = record_seconds
        self.language = language

    def listen(self) -> str:
        """마이크로 녹음한 뒤 텍스트로 변환해서 반환한다."""
        recording = sd.rec(
            int(self.record_seconds * SAMPLE_RATE),
            samplerate=SAMPLE_RATE,
            channels=1,
            dtype="int16",
        )
        sd.wait()

        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_path = tmp.name
            write(tmp_path, SAMPLE_RATE, recording)

        try:
            return self.transcribe_file(tmp_path)
        finally:
            os.remove(tmp_path)

    def transcribe_file(self, audio_path: str) -> str:
        """오디오 파일 경로를 받아 텍스트로 변환해서 반환한다."""
        with open(audio_path, "rb") as audio_file:
            transcript = self.client.audio.transcriptions.create(
                model=MODEL_NAME,
                file=audio_file,
                language=self.language,
            )
        return transcript.text
