from dataclasses import dataclass
from typing import Literal, Optional

AlignmentOpType = Literal["equal", "omission", "insertion", "substitution", "transposition"]
TranspositionKind = Literal["adjacent", "non_adjacent"]


@dataclass
class AlignmentOp:
    op_type: AlignmentOpType
    orig_index: Optional[int] = None
    resp_index: Optional[int] = None
    paired_orig_index: Optional[int] = None  # transposition 상대방의 원문 인덱스
    transposition_kind: Optional[TranspositionKind] = None


def _damerau_levenshtein_ops(original: list[str], response: list[str]) -> list[tuple]:
    """OSA(Optimal String Alignment) 변형 Damerau-Levenshtein.

    인접한 두 단어의 위치 교환을 편집거리 1의 단일 연산("transpose")으로 인식한다.
    difflib.SequenceMatcher는 이 연산을 지원하지 않아 어순 도치를 누락+추가로
    잘못 쪼개므로 직접 구현한다.
    """
    n, m = len(original), len(response)
    d = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        d[i][0] = i
    for j in range(m + 1):
        d[0][j] = j

    for i in range(1, n + 1):
        for j in range(1, m + 1):
            cost = 0 if original[i - 1] == response[j - 1] else 1
            best = min(
                d[i - 1][j] + 1,  # 누락
                d[i][j - 1] + 1,  # 추가
                d[i - 1][j - 1] + cost,  # 정반응 / 변형
            )
            if (
                i > 1
                and j > 1
                and original[i - 1] == response[j - 2]
                and original[i - 2] == response[j - 1]
            ):
                best = min(best, d[i - 2][j - 2] + 1)  # 인접 도치
            d[i][j] = best

    ops: list[tuple] = []
    i, j = n, m
    while i > 0 or j > 0:
        if (
            i > 1
            and j > 1
            and original[i - 1] == response[j - 2]
            and original[i - 2] == response[j - 1]
            and d[i][j] == d[i - 2][j - 2] + 1
        ):
            ops.append(("transposition_adjacent", i - 2, i - 1, j - 2, j - 1))
            i -= 2
            j -= 2
        elif i > 0 and j > 0 and original[i - 1] == response[j - 1] and d[i][j] == d[i - 1][j - 1]:
            ops.append(("equal", i - 1, j - 1))
            i -= 1
            j -= 1
        elif i > 0 and d[i][j] == d[i - 1][j] + 1:
            # 비용이 같을 때 substitution보다 omission/insertion을 우선한다: 그래야 자리를
            # 옮긴 단어가 서로 다른 원문 단어와 억지로 짝지어지지 않고, 표면형이 같은
            # 누락+추가 쌍으로 남아 뒤에서(_promote_non_adjacent_transpositions) 어순
            # 도치로 정확히 재해석될 수 있다.
            ops.append(("omission", i - 1, None))
            i -= 1
        elif j > 0 and d[i][j] == d[i][j - 1] + 1:
            ops.append(("insertion", None, j - 1))
            j -= 1
        else:
            ops.append(("substitution", i - 1, j - 1))
            i -= 1
            j -= 1

    ops.reverse()
    return ops


def align_words(original_words: list[str], response_words: list[str]) -> list[AlignmentOp]:
    """원문 단어 시퀀스와 STT 최종 결과 단어 시퀀스를 정렬해 단어별 연산으로 변환한다.

    1단계: Damerau-Levenshtein(OSA)으로 인접 도치를 포함한 최적 정렬을 구한다.
    2단계: 1단계가 못 잡는 원거리(non-adjacent) 도치를 찾기 위해, 남은 누락/추가
    항목 중 표면형이 정확히 일치하는 쌍을 찾아 어순 도치로 재분류한다.
    """
    raw_ops = _damerau_levenshtein_ops(original_words, response_words)

    ops: list[AlignmentOp] = []
    for op in raw_ops:
        if op[0] == "transposition_adjacent":
            _, oi1, oi2, ri1, ri2 = op
            ops.append(AlignmentOp("transposition", oi1, ri1, oi2, "adjacent"))
            ops.append(AlignmentOp("transposition", oi2, ri2, oi1, "adjacent"))
        elif op[0] == "equal":
            _, oi, ri = op
            ops.append(AlignmentOp("equal", oi, ri))
        elif op[0] == "substitution":
            _, oi, ri = op
            ops.append(AlignmentOp("substitution", oi, ri))
        elif op[0] == "omission":
            _, oi, _ = op
            ops.append(AlignmentOp("omission", oi, None))
        else:  # insertion
            _, _, ri = op
            ops.append(AlignmentOp("insertion", None, ri))

    _promote_non_adjacent_transpositions(ops, original_words, response_words)
    return ops


def _promote_non_adjacent_transpositions(
    ops: list[AlignmentOp],
    original_words: list[str],
    response_words: list[str],
) -> None:
    """표면형이 같은 누락/추가 쌍을, 실제로는 자리를 옮긴 같은 단어 하나로 재해석해
    원거리 어순 도치로 재분류한다 (in-place).

    이 경우 원문 단어 하나가 다른 곳으로 이동했을 뿐, 짝이 되는 '또 다른 원문 단어'가
    함께 밀려난 것은 아니므로(스펙 9번 예시가 이 경우) 오류 항목은 1개만 만든다.
    paired_word_id는 "지금 이 단어가 원래 있던 자리(response 상 같은 인덱스)에
    대신 들어간 단어"로 정의해 상담가가 이동을 시각적으로 추적할 수 있게 한다.
    """
    omissions = [op for op in ops if op.op_type == "omission"]
    insertions = [op for op in ops if op.op_type == "insertion"]
    used_insertion_ids: set[int] = set()

    for omission_op in omissions:
        word = original_words[omission_op.orig_index]
        match = next(
            (
                ins
                for ins in insertions
                if id(ins) not in used_insertion_ids and response_words[ins.resp_index] == word
            ),
            None,
        )
        if match is None:
            continue
        used_insertion_ids.add(id(match))

        vacated_slot = omission_op.orig_index
        omission_op.op_type = "transposition"
        omission_op.resp_index = match.resp_index
        omission_op.transposition_kind = "non_adjacent"
        omission_op.paired_orig_index = _find_anchor_orig_index(ops, vacated_slot, exclude=omission_op)

        ops.remove(match)  # 이 추가(insertion)는 이동한 단어 자체였으므로 별도 오류로 남기지 않는다.


def _find_anchor_orig_index(
    ops: list[AlignmentOp],
    target_resp_index: int,
    exclude: AlignmentOp,
) -> Optional[int]:
    candidates = [
        op for op in ops if op is not exclude and op.orig_index is not None and op.resp_index is not None
    ]
    if not candidates:
        return None
    closest = min(candidates, key=lambda op: abs(op.resp_index - target_resp_index))
    return closest.orig_index
