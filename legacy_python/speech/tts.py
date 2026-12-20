from abc import ABC, abstractmethod


class TextToSpeech(ABC):
    """TTS 엔진 인터페이스. 로컬/클라우드 엔진 교체 시 활동 로직에 영향 없음."""

    @abstractmethod
    def speak(self, text: str) -> None:
        raise NotImplementedError
