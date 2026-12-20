from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Optional


@dataclass
class FinalTranscript:
    text: str
    confidence: Optional[float]  # 문항 전체 신뢰도 (엔진이 지원할 때만)
    word_confidences: Optional[list[float]]  # 응답 단어 순서와 대응하는 신뢰도 (엔진이 지원할 때만)


class StreamingSpeechToText(ABC):
    """실시간 스트리밍 STT 엔진 인터페이스 (스펙 2-6: VAD/스트리밍은 독립 모듈로 분리).

    호출 순서: start_stream() -> feed_chunk() 반복 -> (VAD가 발화 종료를 감지하면) end_stream().

    엔진이 진짜 스트리밍/단어별 confidence를 지원하지 않는 경우(예: 현재 QwenSTT는 배치
    전용 REST 엔드포인트라 confidence를 전혀 주지 않음), 이 인터페이스를 만족하는 어댑터를
    만들어 근사하되 FinalTranscript.confidence=None 등으로 한계를 정직하게 드러낸다.
    나중에 진짜 스트리밍/confidence 지원 엔진으로 교체할 때는 이 인터페이스를 구현하는
    새 어댑터만 만들면 되고, pipeline.py 이하는 수정할 필요가 없다.
    """

    @abstractmethod
    def start_stream(self) -> None:
        raise NotImplementedError

    @abstractmethod
    def feed_chunk(self, chunk: bytes) -> Optional[str]:
        """오디오 청크(PCM16LE mono)를 흘려보내고, 지원 시 partial 텍스트를 반환한다(없으면 None)."""
        raise NotImplementedError

    @abstractmethod
    def end_stream(self) -> FinalTranscript:
        """스트림을 종료하고 최종 인식 결과를 반환한다."""
        raise NotImplementedError
