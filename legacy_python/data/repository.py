from abc import ABC, abstractmethod

from core.models import Session


class SessionRepository(ABC):
    """수행 데이터 저장소 인터페이스. JSON -> DB 전환 시 이 계층만 교체하면 된다."""

    @abstractmethod
    def save(self, session: Session) -> None:
        raise NotImplementedError

    @abstractmethod
    def load(self, user_id: str) -> list[Session]:
        raise NotImplementedError


class JsonSessionRepository(SessionRepository):
    def __init__(self, base_dir: str = "data/sessions"):
        self.base_dir = base_dir

    def save(self, session: Session) -> None:
        raise NotImplementedError

    def load(self, user_id: str) -> list[Session]:
        raise NotImplementedError
