from abc import ABC, abstractmethod


class SpeechToText(ABC):
    """STT 엔진 인터페이스. 로컬/클라우드 엔진 교체 시 활동 로직에 영향 없음."""

    @abstractmethod
    def listen(self) -> str:
        raise NotImplementedError

    @abstractmethod
    def transcribe_file(self, audio_path: str) -> str:
        """이미 녹음된 오디오 파일을 텍스트로 변환한다.

        받아 말하기 파이프라인은 발화 시작/종료 시점(VAD)을 직접 계산해야 하므로
        녹음을 직접 수행한 뒤 이 메서드로 변환만 위임한다.
        """
        raise NotImplementedError
