import random
from collections import defaultdict
from typing import Optional

from activities.dictation.schema import Sentence


def build_balanced_session_order(sentences: list[Sentence], rng: Optional[random.Random] = None) -> list[Sentence]:
    """난이도가 세션 전반에 고르게 섞이도록 라운드로빈으로 문항 순서를 만든다 (스펙 4번).

    난이도별로 묶어서 각각 셔플한 뒤, 난이도를 순서대로 한 문항씩 번갈아 뽑는다.
    특정 난이도의 문항이 먼저 소진되면 남은 난이도들만으로 라운드로빈을 계속한다.
    """
    rng = rng or random.Random()

    groups: dict[int, list[Sentence]] = defaultdict(list)
    for sentence in sentences:
        groups[sentence.difficulty_level].append(sentence)
    for group in groups.values():
        rng.shuffle(group)

    levels = sorted(groups.keys())
    ordered: list[Sentence] = []
    while any(groups[level] for level in levels):
        for level in levels:
            if groups[level]:
                ordered.append(groups[level].pop())

    return ordered
