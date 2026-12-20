"""모양 방향 바꾸기 문항 생성. 단서(모양/방향) 뒤 2~5문항(또는 고정 4문항)은 새 단서 없이 같은 규칙으로 이어진다.

- 규칙이 바뀌는 단서("switch")와 같은 규칙을 다시 알리는 단서("repeat")가 섞인다. 세션 첫 단서는 "initial".
- 네 자극(네모 위/아래, 세모 위/아래)과 두 규칙을 고르게 맞춘다.
"""
from __future__ import annotations

import random
from dataclasses import asdict, dataclass

from activities.shape_direction_switch import config


@dataclass
class Trial:
    index: int
    rule: str  # shape | direction
    cue_rule: str | None  # 이 시행 앞에서 단서를 준 경우 단서가 말한 규칙
    cue_type: str | None  # initial | switch | repeat | None(새 단서 없음)
    position: int  # 단서 뒤 몇 번째 시행인지(0부터)
    shape: str
    direction: str
    practice: bool = False
    phase: str | None = None

    @property
    def stimulus_word(self) -> str:
        return f"{config.SHAPE_WORD[self.shape]} {config.DIRECTION_WORD[self.direction]}"

    @property
    def correct(self) -> str:
        """맞는 논리 키(t, s, wu, wd)."""
        return self.key_under(self.rule)

    def key_under(self, rule: str) -> str:
        return config.KEY_OF_SHAPE[self.shape] if rule == "shape" else config.KEY_OF_DIRECTION[self.direction]

    def to_dict(self) -> dict:
        d = asdict(self)
        d.update(stimulus_word=self.stimulus_word, correct=self.correct)
        return d


def _segment_lengths(total: int, mode: str, rng: random.Random) -> list[int]:
    out, left = [], total
    while left > 0:
        n = config.BETWEEN_CUES_FIXED if mode == "fixed4" else rng.randint(*config.BETWEEN_CUES_RANGE)
        n = min(n, left)
        out.append(n)
        left -= n
    return out


def _rules_for(segments: int, rng: random.Random, repeat_ratio: float) -> list[str]:
    rules = [rng.choice(config.RULES)]
    for _ in range(segments - 1):
        if rng.random() < repeat_ratio:
            rules.append(rules[-1])
        else:
            rules.append("direction" if rules[-1] == "shape" else "shape")
    return rules


def _stimulus_pool(rng: random.Random):
    """네 자극 조합을 한 바퀴씩 섞어 내보낸다(규칙마다 따로 호출해 자극 빈도를 맞춘다)."""
    combos = [(s, d) for s in config.SHAPES for d in config.DIRECTIONS]
    while True:
        rng.shuffle(combos)
        yield from combos


def generate(n_trials: int, cue_interval: str, seed: int | None = None, repeat_ratio: float | None = None) -> list[Trial]:
    """cue_interval = 'fixed4' | 'random2_5'. 조건(전환 횟수, 규칙 균형, 반복 단서 존재)을 만족할 때까지 다시 뽑는다."""
    rng = random.Random(seed)
    ratio = config.REPEAT_CUE_RATIO if repeat_ratio is None else repeat_ratio
    for _ in range(config.GENERATION_MAX_ATTEMPTS):
        lengths = _segment_lengths(n_trials, cue_interval, rng)
        rules = _rules_for(len(lengths), rng, ratio)
        switches = sum(1 for a, b in zip(rules, rules[1:]) if a != b)
        counts = {r: sum(n for n, rr in zip(lengths, rules) if rr == r) for r in config.RULES}
        repeats = sum(1 for a, b in zip(rules, rules[1:]) if a == b)
        need = min(config.MIN_SWITCHES, len(lengths) - 1)  # 문항이 너무 적어 단서가 2개 이하이면 가능한 만큼만(테스트 모드의 작은 설정)
        if switches < need or abs(counts["shape"] - counts["direction"]) > max(lengths):
            continue
        if len(lengths) >= 5 and repeats == 0:
            continue
        break
    else:
        raise RuntimeError("조건을 만족하는 문항열을 만들지 못했다")  # 이론상 도달하지 않는다(위 need가 가능한 최대 전환 수를 넘지 않는다)
    pools = {r: _stimulus_pool(rng) for r in config.RULES}
    trials: list[Trial] = []
    for si, (n, rule) in enumerate(zip(lengths, rules)):
        cue_type = "initial" if si == 0 else ("repeat" if rule == rules[si - 1] else "switch")
        for pos in range(n):
            shape, direction = next(pools[rule])
            trials.append(Trial(len(trials), rule, rule if pos == 0 else None, cue_type if pos == 0 else None, pos, shape, direction))
    return trials


def practice_trials(seed: int | None = None) -> list[Trial]:
    """연습: 모양 규칙만 → 방향 규칙만 → 섞어서. 연습 표시(practice=True)를 달고 점수에서 제외한다."""
    rng = random.Random(seed)
    out: list[Trial] = []

    def add(rule: str, n: int, phase: str, cue_type: str, pool) -> None:
        for pos in range(n):
            s, d = next(pool)
            out.append(Trial(len(out), rule, rule if pos == 0 else None, cue_type if pos == 0 else None, pos, s, d, True, phase))

    n1, n2, n3 = (config.PRACTICE_PHASE_TRIALS[k] for k in ("shape_only", "direction_only", "mixed"))
    pool = _stimulus_pool(rng)
    add("shape", n1, "shape_only", "initial", pool)
    add("direction", n2, "direction_only", "initial", pool)
    half = n3 // 2
    add("shape", half, "mixed", "initial", pool)
    add("direction", n3 - half, "mixed", "switch", pool)
    return out


def estimate_session_seconds(n_trials: int, cue_interval: str, prep_s: float, iti_s: float) -> float:
    """세션 길이 추정(초). 시행 1개 = 반응 창 끝(자극 시작 + RESPONSE_WINDOW_MS[1]) + 시행 간격. 단서마다 단서 음성 + 준비 시간이 더해진다.
    단서 간격이 무작위(random2_5)이면 평균 3.5문항마다 단서가 나온다고 본다."""
    per_trial = config.RESPONSE_WINDOW_MS[1] / 1000 + iti_s
    between = config.BETWEEN_CUES_FIXED if cue_interval == "fixed4" else sum(config.BETWEEN_CUES_RANGE) / 2
    cues = n_trials / between
    return n_trials * per_trial + cues * (config.CUE_DURATION_MS / 1000 + prep_s)
