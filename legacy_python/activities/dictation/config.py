import math

# 블록(체크포인트) 하나에 포함되는 문항 수. UI와 백엔드가 이 값을 공유해서
# 블록 경계 판단 기준이 어긋나지 않도록 한다.
BATCH_SIZE = 5


def compute_block_index(trial_index: int, batch_size: int = BATCH_SIZE) -> int:
    """1부터 시작하는 블록 번호. 예: batch_size=5일 때 1~5번 문항은 block_index=1."""
    return ((trial_index - 1) // batch_size) + 1


def compute_total_blocks(total_trials: int, batch_size: int = BATCH_SIZE) -> int:
    """전체 블록 수. 나누어떨어지지 않으면 마지막 블록은 batch_size보다 적은 문항을 갖고,
    올림 처리한다 (예: 22문항/batch_size=5 -> 5블록, 마지막 블록은 2문항)."""
    return math.ceil(total_trials / batch_size) if total_trials else 0


def is_block_boundary(trial_index: int, batch_size: int = BATCH_SIZE) -> bool:
    return trial_index % batch_size == 0
