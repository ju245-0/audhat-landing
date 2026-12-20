from core.models import FunctionalDomain, Session


def score_domains(session: Session) -> dict[FunctionalDomain, float]:
    """기능 영역 단위 분석: 활동 결과들을 5개 기능적 평가 영역 점수로 종합한다."""
    raise NotImplementedError
