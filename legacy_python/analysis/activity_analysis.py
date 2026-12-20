from core.models import ActivityResult


def summarize_activity(result: ActivityResult) -> dict:
    """활동 단위 분석: 정답률, 오류율, 평균 반응시간 등 활동 1개에 대한 종합 지표."""
    raise NotImplementedError
