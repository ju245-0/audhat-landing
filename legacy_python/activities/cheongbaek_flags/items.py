"""청기백기 지시 생성. 지시 4종(단일/복합/부정+동작/순수 부정), 4개 키가 같은 빈도로 나오게 한다.

지시 예: "청기 올려", "청기 올리고 백기 내려", "청기 올리지 말고 백기 내려", "백기 내리지 마".
깃발 상태는 추적하지 않는다(모든 지시는 독립 판정). 횟수("2번" 등)는 쓰지 않는다.
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field

from activities.cheongbaek_flags import config

FLAGS = ("blue", "white")
DIRS = ("up", "down")
ACTIONS = ("bu", "bd", "wu", "wd")  # 논리 키: 청기 올려/내려, 백기 올려/내려
_PARTS = {"bu": ("blue", "up"), "bd": ("blue", "down"), "wu": ("white", "up"), "wd": ("white", "down")}


def split_action(action: str) -> tuple[str, str]:
    return _PARTS[action]


@dataclass(frozen=True)
class Part:
    action: str  # 논리 키(bu, bd, wu, wd)
    negated: bool
    text: str  # 이 부분의 표기("청기 올리고")
    go_form: str  # 이 위치에서 '하라'는 어형("올리고"/"올려")
    nogo_form: str  # 이 위치에서 '하지 마라'는 어형("올리지 말고"/"올리지 마")
    decision_syllable: int  # 지시 전체에서 결정점이 되는 음절(공백 제외) 번호, 0부터. 두 어형이 처음 갈리는 음절
    decision_char: int  # 같은 지점의 문자 위치(공백 포함)


@dataclass(frozen=True)
class Item:
    item_id: str
    kind: str
    text: str
    parts: tuple[Part, ...]
    n_syllables: int

    @property
    def expected(self) -> list[str]:
        """눌러야 하는 키(순서대로). 순수 부정이면 빈 목록."""
        return [p.action for p in self.parts if not p.negated]

    @property
    def forbidden(self) -> list[str]:
        return [p.action for p in self.parts if p.negated]

    def to_dict(self) -> dict:
        return {
            "item_id": self.item_id, "kind": self.kind, "text": self.text, "expected": self.expected,
            "forbidden": self.forbidden, "n_syllables": self.n_syllables,
            "parts": [{"action": p.action, "negated": p.negated, "decision_syllable": p.decision_syllable, "decision_char": p.decision_char} for p in self.parts],
        }


def _forms(direction: str, final: bool) -> tuple[str, str]:
    stem = config.VERB_STEM[direction]
    if final:
        return config.FINAL_GO[direction], f"{stem}지 마"
    return f"{stem}고", f"{stem}지 말고"


def _common_prefix(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


def build_item(spec: list[tuple[str, bool]]) -> Item:
    """spec = [(action, negated), ...] 로 지시를 만든다(부분 1~2개)."""
    pieces: list[str] = []
    parts: list[Part] = []
    offset = 0
    for i, (action, negated) in enumerate(spec):
        flag, direction = split_action(action)
        final = i == len(spec) - 1
        go, nogo = _forms(direction, final)
        verb = nogo if negated else go
        head = f"{config.FLAG_WORD[flag]} "
        prefix_len = _common_prefix(go, nogo)  # 두 어형이 갈리기 전까지의 문자 수
        start = offset + len(head)
        decision_char = start + prefix_len
        text = head + verb
        pieces.append(text)
        parts.append(Part(action, negated, text, go, nogo, -1, decision_char))
        offset += len(text) + 1  # 부분 사이 공백 1칸
    full = " ".join(pieces)
    syllable_at: list[int] = []
    count = 0
    for ch in full:
        syllable_at.append(count)
        if ch != " ":
            count += 1
    parts = [
        Part(p.action, p.negated, p.text, p.go_form, p.nogo_form, syllable_at[p.decision_char], p.decision_char)
        for p in parts
    ]
    negs = [p.negated for p in parts]
    if len(parts) == 1:
        kind = "pure_neg" if negs[0] else "single"
    else:
        kind = "neg_action" if any(negs) else "compound"
    item_id = ";".join(("!" if p.negated else "") + p.action for p in parts)
    return Item(item_id, kind, full, tuple(parts), count)


def all_items() -> list[Item]:
    """가능한 모든 지시(고정된 목록)."""
    out = [build_item([(a, False)]) for a in ACTIONS] + [build_item([(a, True)]) for a in ACTIONS]
    for a in ACTIONS:
        for b in ACTIONS:
            if split_action(a)[0] != split_action(b)[0]:
                out.append(build_item([(a, False), (b, False)]))
                out.append(build_item([(a, True), (b, False)]))
    return out


def _kind_counts(n: int, negation_ratio: float, compound_ratio: float) -> dict[str, int]:
    """종류별 문항 수(최대 잉여 방식으로 반올림). 부정 비율은 neg_action과 pure_neg에 반반 나눈다."""
    neg = round(n * negation_ratio)
    compound = round(n * compound_ratio)
    neg_action = neg // 2
    pure_neg = neg - neg_action
    single = n - neg - compound
    if single < 0:
        raise ValueError("부정 비율과 복합 비율의 합이 1을 넘는다")
    return {"single": single, "compound": compound, "neg_action": neg_action, "pure_neg": pure_neg}


@dataclass
class SessionSpec:
    n: int
    negation_ratio: float
    compound_ratio: float
    interval_ms: int
    seed: int | None = None
    items: list[Item] = field(default_factory=list)


def generate(n: int, negation_ratio: float, compound_ratio: float, interval_ms: int, seed: int | None = None) -> SessionSpec:
    """n개 지시를 만든다. 4개 키(올/내 × 청/백)가 지시 안에서 같은 횟수로 나오도록 가장 적게 쓰인 키를 고른다."""
    rng = random.Random(seed)
    counts = _kind_counts(n, negation_ratio, compound_ratio)
    kinds = [k for k, c in counts.items() for _ in range(c)]
    rng.shuffle(kinds)
    used = {a: 0 for a in ACTIONS}

    def pick(exclude_flag: str | None = None) -> str:
        pool = [a for a in ACTIONS if exclude_flag is None or split_action(a)[0] != exclude_flag]
        low = min(used[a] for a in pool)
        choice = rng.choice([a for a in pool if used[a] == low])
        used[choice] += 1
        return choice

    items: list[Item] = []
    prev_text = None
    for kind in kinds:
        for _attempt in range(50):
            snapshot = dict(used)
            if kind == "single":
                spec = [(pick(), False)]
            elif kind == "pure_neg":
                spec = [(pick(), True)]
            else:
                first = pick()
                second = pick(exclude_flag=split_action(first)[0])
                spec = [(first, kind == "neg_action"), (second, False)]
            item = build_item(spec)
            if item.text != prev_text:
                break
            used.update(snapshot)  # 같은 지시가 연속되면 되돌리고 다시 뽑는다
        items.append(item)
        prev_text = item.text
    return SessionSpec(n, negation_ratio, compound_ratio, interval_ms, seed, items)


def practice_items() -> list[Item]:
    """연습용 고정 지시(단일·부정·복합을 한 번씩 보여 준다)."""
    base = [
        [("bu", False)],
        [("wd", True)],
        [("bd", False), ("wu", False)],
        [("bu", True), ("wd", False)],
    ]
    return [build_item(s) for s in base][: config.PRACTICE_TRIALS]
