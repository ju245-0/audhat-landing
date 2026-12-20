from core.models import ErrorType, Trial


def classify_trial(stimulus: str, response: str | None, reaction_time_ms: int | None) -> Trial:
    """문항/시행 단위 분석: 자극-반응 1건을 비교해 오류 유형을 판정한다."""
    raise NotImplementedError
