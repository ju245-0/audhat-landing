from abc import ABC, abstractmethod

from core.models import ActivityResult, FunctionalDomain


class Activity(ABC):
    """모든 훈련 활동이 구현해야 하는 공통 인터페이스.

    새 활동(예: 노래 속 단어 찾기)을 추가할 때는 이 클래스를 상속하기만 하면
    UI, 데이터 저장, 분석 코드는 수정할 필요가 없다.
    """

    name: str
    domain: FunctionalDomain

    @abstractmethod
    def run(self) -> ActivityResult:
        """활동을 1회 수행하고 그 결과를 ActivityResult로 반환한다."""
        raise NotImplementedError
