from abc import ABC, abstractmethod
from typing import Optional


class SemanticSimilarityJudge(ABC):
    """변형 오류의 '의미 유사' 등급(0~3)을 판정하는 인터페이스.

    0 = 무관, 1 = 부분적 의미 관련, 2 = 의미상 대체 가능, 3 = 거의 동일 의미.
    지금은 자동 판정하지 않으므로 항상 None(미정/상담가 입력 대기)을 반환하는
    스텁만 존재한다. 추후 자동 판정 로직이 생기면 이 인터페이스를 구현하는
    클래스로 교체하면 되고, 호출부(error_classification.py)는 수정할 필요가 없다.
    """

    @abstractmethod
    def judge(self, original_word: str, response_word: str) -> Optional[int]:
        raise NotImplementedError


class NullSemanticSimilarityJudge(SemanticSimilarityJudge):
    """항상 None을 반환하는 스텁 구현체. 상담가가 수동으로 등급을 매기기 전까지 사용된다."""

    def judge(self, original_word: str, response_word: str) -> Optional[int]:
        return None
