from __future__ import annotations

import itertools
import random
import re
from dataclasses import dataclass, field

from activities.cheonggi_baekgi import config

SPACE = "␣"
_TOKEN = re.compile(r"^(~?)([FJ])([1-9])$")
_COUNT_WORDS = {1: "한", 2: "두", 3: "세"}
_KEY_NAMES = {"F": "세모", "J": "네모"}  # [v2] F → 세모(패드 5, t), J → 네모(패드 2, s). 내부 표기 F/J는 그대로


@dataclass(frozen=True)
class Instruction:
    key: str
    count: int
    neg: bool

    def token(self) -> str:
        return f"{'~' if self.neg else ''}{self.key}{self.count}"


@dataclass(frozen=True)
class Item:
    dsl: str
    instructions: tuple[Instruction, ...]
    # 음성 시작 기준 상대 ms. 구간 시각 추출(M4)이 채운다. 채점 테스트에서는 비어 있을 수 있다.
    clauses: tuple[dict, ...] = field(default=(), compare=False)

    @property
    def num_actions(self) -> int:
        return len(self.instructions)

    @property
    def num_negations(self) -> int:
        return sum(1 for ins in self.instructions if ins.neg)

    @property
    def num_positive_actions(self) -> int:
        return self.num_actions - self.num_negations

    @property
    def condition(self) -> str:
        return "positive" if self.num_negations == 0 else "negation"

    @property
    def target_segments(self) -> tuple[str, ...]:
        return tuple("" if ins.neg else ins.key * ins.count for ins in self.instructions)

    @property
    def target_events(self) -> str:
        return SPACE.join(self.target_segments)

    @property
    def target_keys(self) -> str:
        return "".join(self.target_segments)

    @property
    def num_keypresses(self) -> int:
        return len(self.target_keys)

    @property
    def sequence_length(self) -> int:
        return len(self.target_events)

    @property
    def num_unique_keys(self) -> int:
        return len(set(self.target_keys))

    @property
    def structure(self) -> str:
        """지시 수 + 긍정/부정 패턴. 예: 'P-N-P'."""
        return "-".join("N" if ins.neg else "P" for ins in self.instructions)

    @property
    def item_id(self) -> str:
        return item_id(self.dsl)

    def with_clauses(self, clauses) -> Item:
        return Item(self.dsl, self.instructions, tuple(clauses))


def item_id(dsl: str) -> str:
    return "cb_" + dsl.replace("~", "n").replace(",", "_")


def parse_dsl(dsl: str) -> Item:
    tokens = dsl.split(",")
    instructions = []
    for token in tokens:
        match = _TOKEN.fullmatch(token.strip())
        if not match:
            raise ValueError(f"invalid instruction {token!r} in DSL {dsl!r}")
        neg, key, count = match.group(1) == "~", match.group(2), int(match.group(3))
        if key not in config.KEYS or count not in config.REPEAT_COUNTS:
            raise ValueError(f"instruction {token!r} uses a key/count outside the configured range")
        instructions.append(Instruction(key, count, neg))
    item = Item(",".join(ins.token() for ins in instructions), tuple(instructions))
    return item


def is_valid_item(item: Item) -> bool:
    if item.num_actions not in config.ACTION_COUNTS:
        return False
    if item.num_positive_actions < 1:  # 모든 문장에 "눌러"(긍정) 지시가 1개 이상
        return False
    if item.num_negations and item.num_actions < 2:  # "누르지 마"(부정) 지시는 지시가 2개 이상인 문장에만 (부정 하나뿐인 문장은 없다)
        return False
    return item.num_negations <= config.MAX_NEGATIONS[item.num_actions]


def validate_item(dsl: str) -> Item:
    item = parse_dsl(dsl)
    if not is_valid_item(item):
        raise ValueError(f"DSL {dsl!r} violates the item constraints")
    return item


def practice_dsls() -> tuple[str, ...]:
    return tuple(config.PRACTICE_ITEMS)


def enumerate_pool(include_practice: bool = False) -> list[Item]:
    """제약을 만족하는 전수 풀(연습 문항 제외 시 1,618개)."""
    options = [
        Instruction(key, count, neg)
        for neg in (False, True)
        for key in config.KEYS
        for count in config.REPEAT_COUNTS
    ]
    excluded = set() if include_practice else {parse_dsl(d).dsl for d in practice_dsls()}
    pool = []
    for n in config.ACTION_COUNTS:
        for combo in itertools.product(options, repeat=n):
            item = Item(",".join(ins.token() for ins in combo), tuple(combo))
            if is_valid_item(item) and item.dsl not in excluded:
                pool.append(item)
    return pool


def tts_sentence(item: Item) -> str:
    parts = []
    last = item.num_actions - 1
    for index, ins in enumerate(item.instructions):
        head = f"{_KEY_NAMES[ins.key]}를 {_COUNT_WORDS[ins.count]} 번"
        if ins.neg:
            tail = "누르지 마세요." if index == last else "누르지 말고,"
        else:
            tail = "누르세요." if index == last else "누르고,"
        parts.append(f"{head} {tail}")
    return " ".join(parts)


def stratified_subset(n: int, seed: int, pool: list[Item] | None = None) -> list[Item]:
    """구성(structure)별로 균등하게 나눈 층화 부분집합. 층 안에서는 키·횟수 조합을 고르게 섞는다."""
    pool = pool if pool is not None else enumerate_pool()
    rng = random.Random(seed)
    strata: dict[str, list[Item]] = {}
    for item in pool:
        strata.setdefault(item.structure, []).append(item)
    names = sorted(strata)
    base, extra = divmod(n, len(names))
    chosen: list[Item] = []
    for index, name in enumerate(names):
        quota = min(base + (1 if index < extra else 0), len(strata[name]))
        members = strata[name][:]
        rng.shuffle(members)
        # 같은 (키,횟수) 서명이 한쪽으로 쏠리지 않게 서명별 라운드 로빈으로 뽑는다.
        by_signature: dict[tuple, list[Item]] = {}
        for item in members:
            signature = tuple((ins.key, ins.count) for ins in item.instructions)[:1]
            by_signature.setdefault(signature, []).append(item)
        queues = list(by_signature.values())
        picked: list[Item] = []
        while len(picked) < quota:
            progressed = False
            for queue in queues:
                if queue and len(picked) < quota:
                    picked.append(queue.pop())
                    progressed = True
            if not progressed:
                break
        chosen.extend(picked)
    return chosen


# ---------------------------------------------------------------- 세션 구성 (S4)


@dataclass(frozen=True)
class PlannedTrial:
    blockindex: int  # 0 = 연습
    trialindex: int  # 블록 안 순번(1부터)
    is_practice: bool
    item: Item
    is_example: bool = False  # 시연 모드 등에서 본 문제 앞에 한 번 보여 주는 예제(연습 trial처럼 점수·집계에서 빠지고 "예제" 표시가 붙는다)


def _structure_patterns(num_actions: int, num_neg: int) -> list[str]:
    patterns = []
    for positions in itertools.combinations(range(num_actions), num_neg):
        patterns.append("-".join("N" if i in positions else "P" for i in range(num_actions)))
    return patterns


def _neg_position_counts(structures: list[str]) -> list[int]:
    counts = [0] * max(config.ACTION_COUNTS)
    for structure in structures:
        for position, mark in enumerate(structure.split("-")):
            if mark == "N":
                counts[position] += 1
    return counts


def _spread(values: list[int]) -> int:
    return max(values) - min(values)


def block_composition(items_per_block: int) -> tuple[tuple[str, int, int, int], ...]:
    """블록당 문항 수에서 구성 (condition, num_actions, num_negations, trial 수)을 만든다.

    - 긍정/부정을 가능한 한 반반(긍정 = n // 2, 부정 = 나머지).
    - 긍정은 2-action이 3-action보다 같거나 하나 많게(10문항: 3 + 2).
    - 부정은 [2-action 부정1, 3-action 부정1, 3-action 부정2]에 돌아가며 균등 배분(10문항: 5 -> 2 + 2 + 1).
    블록당 10일 때는 기존 고정 구성((2,0,3), (3,0,2), (2,1,2), (3,1,2), (3,2,1))과 같다.
    """
    if not isinstance(items_per_block, int) or items_per_block < 1:
        raise ValueError("items_per_block must be a positive integer")
    positives = items_per_block // 2
    negations = items_per_block - positives
    base, remainder = divmod(negations, 3)
    neg_counts = [base + (1 if i < remainder else 0) for i in range(3)]
    rows = [
        ("positive", 2, 0, (positives + 1) // 2),
        ("positive", 3, 0, positives // 2),
        ("negation", 2, 1, neg_counts[0]),
        ("negation", 3, 1, neg_counts[1]),
        ("negation", 3, 2, neg_counts[2]),
    ]
    return tuple(row for row in rows if row[3] > 0)


def _plan_structures(rng: random.Random, composition, blocks_count: int) -> list[list[str]] | None:
    blocks = []
    for _ in range(blocks_count):
        structures = []
        for condition, actions, negations, count in composition:
            patterns = _structure_patterns(actions, negations)
            for _ in range(count):
                structures.append(rng.choice(patterns))
        blocks.append(structures)
    per_block = [_neg_position_counts(b) for b in blocks]
    for position in range(max(config.ACTION_COUNTS)):
        if _spread([counts[position] for counts in per_block]) > config.NEG_POSITION_MAX_DIFF:
            return None
    return blocks


def _order_block(rng: random.Random, structures: list[str], previous: str | None) -> list[str] | None:
    for _ in range(200):
        order = structures[:]
        rng.shuffle(order)
        chain = ([previous] if previous else []) + order
        if all(a != b for a, b in zip(chain, chain[1:])):
            return order
    return None


def _balance_ok(blocks: list[list[Item]]) -> bool:
    for metric in (
        lambda items: sum(1 for i in items for ins in i.instructions if ins.key == "F") - sum(1 for i in items for ins in i.instructions if ins.key == "J"),
    ):
        values = [metric(items) for items in blocks]
        if _spread(values) > config.BALANCE_MAX_DIFF:
            return False
    for count in config.REPEAT_COUNTS:
        values = [sum(1 for i in items for ins in i.instructions if ins.count == count) for items in blocks]
        if _spread(values) > config.BALANCE_MAX_DIFF:
            return False
    return True


def assemble_session(seed: int, pool: list[Item] | list[str], items_per_block: int | None = None,
                     blocks: int | None = None) -> list[PlannedTrial]:
    """연습 문항(blockindex=0) + blocks x items_per_block 본 trial. pool(= manifest에 있는 item)에서만 고른다.
    items_per_block/blocks를 주지 않으면 activity config(TRIALS_PER_BLOCK, BLOCKS)를 쓴다. 연습 trial은 문항 수에 넣지 않는다."""
    items_per_block = config.TRIALS_PER_BLOCK if items_per_block is None else items_per_block
    blocks_count = config.BLOCKS if blocks is None else blocks
    composition = block_composition(items_per_block)
    items = [parse_dsl(p) if isinstance(p, str) else p for p in pool]
    practice = {parse_dsl(d).dsl for d in practice_dsls()}
    by_structure: dict[str, list[Item]] = {}
    for item in items:
        if item.dsl not in practice and is_valid_item(item):
            by_structure.setdefault(item.structure, []).append(item)

    rng = random.Random(seed)
    known = {item.dsl: item for item in items}
    practice_items = [known.get(parse_dsl(d).dsl, parse_dsl(d)) for d in practice_dsls()]  # 구간 시각이 있으면 사용
    last_practice = practice_items[-1].structure if practice_items else None

    for _ in range(config.ASSEMBLY_MAX_ATTEMPTS):
        plan = _plan_structures(rng, composition, blocks_count)
        if plan is None:
            continue
        needed: dict[str, int] = {}
        for block in plan:
            for structure in block:
                needed[structure] = needed.get(structure, 0) + 1
        if any(len(by_structure.get(s, [])) < n for s, n in needed.items()):
            raise ValueError("pool does not contain enough items for the required block structures")
        ordered, previous = [], last_practice
        for block in plan:
            order = _order_block(rng, block, previous)
            if order is None:
                break
            ordered.append(order)
            previous = order[-1]
        if len(ordered) != blocks_count:
            continue
        for _ in range(50):
            used: set[str] = set()
            blocks_items: list[list[Item]] = []
            for order in ordered:
                chosen = []
                for structure in order:
                    candidates = [i for i in by_structure[structure] if i.dsl not in used]
                    item = rng.choice(candidates)
                    used.add(item.dsl)
                    chosen.append(item)
                blocks_items.append(chosen)
            if _balance_ok(blocks_items):
                trials = [
                    PlannedTrial(0, index, True, item) for index, item in enumerate(practice_items, start=1)
                ]
                for block_number, chosen in enumerate(blocks_items, start=1):
                    trials.extend(
                        PlannedTrial(block_number, index, False, item) for index, item in enumerate(chosen, start=1)
                    )
                return trials
    raise ValueError("could not assemble a session that satisfies the constraints")
