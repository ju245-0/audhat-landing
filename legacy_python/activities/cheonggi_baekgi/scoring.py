"""지시키 누르기 채점 (S6). 순수 함수: 네트워크·파일·시각 조회·Qt 의존 없음."""
from __future__ import annotations

import statistics
from dataclasses import dataclass, field

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.items import SPACE, Item


@dataclass(frozen=True)
class ScoringConfig:
    marker_window_ms: float
    rt_correct_only: bool
    rtv_min_n: int
    min_response_s: float
    end_idle_ms: float
    max_response_s: float
    chatter_ms: float = 0.0

    @staticmethod
    def from_config(**overrides) -> ScoringConfig:
        values = dict(
            marker_window_ms=config.MARKER_WINDOW_MS,
            rt_correct_only=config.RT_CORRECT_ONLY,
            rtv_min_n=config.RTV_MIN_N,
            min_response_s=config.MIN_RESPONSE_S,
            end_idle_ms=config.END_IDLE_MS,
            max_response_s=config.MAX_RESPONSE_S,
            chatter_ms=config.CHATTER_MS,
        )
        unknown = set(overrides) - set(values)
        if unknown:
            raise ValueError(f"unknown scoring config keys: {sorted(unknown)}")
        values.update(overrides)
        return ScoringConfig(**values)


@dataclass
class ScoreResult:
    response_events: str
    response_keys: str
    aligned: bool
    alignment_failed: bool
    trial_accuracy: bool
    trial_accuracy_keys: bool
    trial_responded: bool
    sequence_accuracy: float
    space_count_ok: bool
    delimiter_accuracy: bool
    instruction_correct: list[bool] | None
    negation_correct: list[bool] | None
    labels: list[str] = field(default_factory=list)
    first_rt_onset_ms: float | None = None
    first_rt_offset_ms: float | None = None
    completion_time_ms: float | None = None
    iki: list[dict] = field(default_factory=list)
    early_response: bool = False
    key_phase: list[dict] | None = None
    rt_clause_onset_ms: list[float | None] | None = None
    rt_clause_offset_ms: list[float | None] | None = None
    space_latency_ms: list[float] | None = None
    violation_timing: list[dict] | None = None
    chatter_ignored: int = 0

    def to_dict(self) -> dict:
        return dict(vars(self))


_KEY_ALIASES = {"F": "F", "J": "J", "SPACE": "SPACE", SPACE: "SPACE", " ": "SPACE"}
_EVENT_CHAR = {"F": "F", "J": "J", "SPACE": SPACE}


def _levenshtein(left: str, right: str) -> int:
    previous = list(range(len(right) + 1))
    for i, a in enumerate(left, start=1):
        current = [i]
        for j, b in enumerate(right, start=1):
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a != b)))
        previous = current
    return previous[-1]


def trial_end(audio_offset_ms: float, last_press_ms: float | None, cfg: ScoringConfig) -> tuple[float, str]:
    """S3: t_end = min(offset+max, max(offset+min, t_last+idle)). 반환: (t_end, 'max'|'idle')."""
    t_last = audio_offset_ms if last_press_ms is None else last_press_ms
    max_end = audio_offset_ms + cfg.max_response_s * 1000
    t_end = min(max_end, max(audio_offset_ms + cfg.min_response_s * 1000, t_last + cfg.end_idle_ms))
    return t_end, ("max" if t_end == max_end else "idle")


def _presses(key_events, chatter_ms: float = 0.0) -> tuple[list[tuple[str, float]], int]:
    """누른(press) F/J/Space 입력을 시각순으로 돌려준다. 채터링(같은 키가 바로 앞 같은 키 입력 뒤 chatter_ms 이내에 다시 들어옴)은 판정 전에 뺀다.
    반환: (입력 목록, 뺀 개수)."""
    presses = []
    for key, t_ms, event in key_events:
        if event != "press":
            continue
        canonical = _KEY_ALIASES.get(key)
        if canonical is not None:
            presses.append((canonical, t_ms))
    presses.sort(key=lambda p: p[1])
    if chatter_ms and chatter_ms > 0:
        kept: list[tuple[str, float]] = []
        last: dict[str, float] = {}
        for key, t_ms in presses:
            if key in last and t_ms - last[key] <= chatter_ms:
                last[key] = t_ms
                continue
            last[key] = t_ms
            kept.append((key, t_ms))
        return kept, len(presses) - len(kept)
    return presses, 0


def score_trial(
    item: Item,
    key_events,
    audio_onset_ms: float,
    audio_offset_ms: float,
    cfg: ScoringConfig,
) -> ScoreResult:
    presses, chatter_ignored = _presses(key_events, cfg.chatter_ms)
    response_events = "".join(_EVENT_CHAR[key] for key, _ in presses)
    response_keys = response_events.replace(SPACE, "")
    segments = response_events.split(SPACE)
    n = item.num_actions
    aligned = len(segments) == n
    target_segments = item.target_segments

    trial_accuracy = response_events == item.target_events
    trial_accuracy_keys = response_keys == item.target_keys
    trial_responded = len(response_keys) > 0
    longest = max(len(response_keys), len(item.target_keys))
    sequence_accuracy = 1 - _levenshtein(response_keys, item.target_keys) / longest if longest else 1.0

    space_count_ok = response_events.count(SPACE) == n - 1
    delimiter_accuracy = space_count_ok and [len(s) for s in segments[: n - 1]] == [len(s) for s in target_segments[: n - 1]]

    labels: list[str] = []
    instruction_correct = negation_correct = None
    if aligned:
        instruction_correct, negation_correct = [], []
        for k, (ins, response) in enumerate(zip(item.instructions, segments), start=1):
            target = "" if ins.neg else ins.key * ins.count
            instruction_correct.append(response == target)
            if ins.neg:
                violated = response.count(ins.key) > 0
                negation_correct.append(not violated)
                if violated:
                    labels.append(f"{k}:Negation violation")
                if any(ch != ins.key for ch in response):
                    labels.append(f"{k}:Insertion")
            else:
                n_key = response.count(ins.key)
                n_other = len(response) - n_key
                substitutions = min(n_other, max(0, ins.count - n_key))
                omissions = max(0, ins.count - n_key - substitutions)
                insertions = (n_other - substitutions) + max(0, n_key - ins.count)
                if substitutions > 0:
                    labels.append(f"{k}:Wrong key")
                if omissions > 0:
                    labels.append(f"{k}:Omission")
                if insertions > 0:
                    labels.append(f"{k}:Insertion")

    if response_events == "":
        labels.append("T:No response")
    elif not delimiter_accuracy:
        labels.append("T:Delimiter error")
    if sorted(response_keys) == sorted(item.target_keys) and response_keys != item.target_keys:
        labels.append("T:Order error")

    result = ScoreResult(
        response_events=response_events,
        response_keys=response_keys,
        aligned=aligned,
        alignment_failed=not aligned,
        trial_accuracy=trial_accuracy,
        trial_accuracy_keys=trial_accuracy_keys,
        trial_responded=trial_responded,
        sequence_accuracy=sequence_accuracy,
        space_count_ok=space_count_ok,
        delimiter_accuracy=delimiter_accuracy,
        instruction_correct=instruction_correct,
        negation_correct=negation_correct,
        labels=labels,
        chatter_ignored=chatter_ignored,
    )
    _fill_timing(result, item, presses, audio_onset_ms, audio_offset_ms, cfg)
    return result


def _fill_timing(result: ScoreResult, item: Item, presses, audio_onset_ms, audio_offset_ms, cfg: ScoringConfig) -> None:
    segment_index = 0
    fj: list[tuple[str, float, int]] = []  # (key, t, segment index)
    spaces: list[float] = []
    for key, t_ms in presses:
        if key == "SPACE":
            spaces.append(t_ms)
            segment_index += 1
        else:
            fj.append((key, t_ms, segment_index))

    if fj:
        result.first_rt_onset_ms = fj[0][1] - audio_onset_ms
        result.first_rt_offset_ms = fj[0][1] - audio_offset_ms
        result.completion_time_ms = fj[-1][1] - audio_onset_ms
    result.iki = [
        {"dt_ms": b[1] - a[1], "same_segment": a[2] == b[2]} for a, b in zip(fj, fj[1:])
    ]
    result.early_response = any(t < audio_offset_ms for _, t, _ in fj)

    clauses = item.clauses
    if not result.aligned or len(clauses) != item.num_actions:
        return

    def absolute(k: int, name: str) -> float:
        return audio_onset_ms + clauses[k][name]

    first_in_segment: dict[int, float] = {}
    for _key, t_ms, seg in fj:
        first_in_segment.setdefault(seg, t_ms)

    rt_onset: list[float | None] = []
    rt_offset: list[float | None] = []
    for k, ins in enumerate(item.instructions):
        if not ins.neg and k in first_in_segment:
            rt_onset.append(first_in_segment[k] - absolute(k, "onset_ms"))
            rt_offset.append(first_in_segment[k] - absolute(k, "offset_ms"))
        else:
            rt_onset.append(None)
            rt_offset.append(None)
    result.rt_clause_onset_ms = rt_onset
    result.rt_clause_offset_ms = rt_offset
    result.space_latency_ms = [t - absolute(k, "offset_ms") for k, t in enumerate(spaces)]

    result.key_phase = []
    for key, t_ms, seg in fj:
        if t_ms < absolute(seg, "onset_ms"):
            phase = "before_clause"
        elif t_ms < absolute(seg, "offset_ms"):
            phase = "during_clause"
        else:
            phase = "after_clause"
        result.key_phase.append({"k": seg + 1, "key": key, "phase": phase})

    result.violation_timing = []
    for key, t_ms, seg in fj:
        ins = item.instructions[seg]
        if ins.neg and key == ins.key:
            rel = t_ms - absolute(seg, "predicate_onset_ms")
            if rel < 0:
                phase = "before_predicate"
            elif rel < cfg.marker_window_ms:
                phase = "marker_window"
            else:
                phase = "after_marker"
            result.violation_timing.append({"k": seg + 1, "rel_ms": rel, "phase": phase})


def _ratio(numerator: int, denominator: int) -> float | None:
    return numerator / denominator if denominator else None


def aggregate_session(trials, cfg: ScoringConfig) -> dict:
    """practice와 invalid는 제외. trials: is_practice, invalid, num_actions 및 score_trial 산출 필드를 가진 객체."""
    scored = [t for t in trials if not t.is_practice and not t.invalid]
    aligned = [t for t in scored if t.aligned]

    instruction_total = sum(len(t.instruction_correct) for t in aligned)
    instruction_right = sum(sum(t.instruction_correct) for t in aligned)
    negation = [flag for t in aligned for flag in t.negation_correct]
    negation_responded = [flag for t in aligned if t.trial_responded for flag in t.negation_correct]

    rts: list[float] = []
    positions: dict[str, dict] = {}
    for t in aligned:
        rt_list = t.rt_clause_onset_ms or [None] * len(t.instruction_correct)
        for k, correct in enumerate(t.instruction_correct):
            entry = positions.setdefault(f"{k + 1}/{t.num_actions}", {"right": 0, "n": 0, "rts": []})
            entry["n"] += 1
            entry["right"] += 1 if correct else 0
            rt = rt_list[k]
            if rt is not None and (correct or not cfg.rt_correct_only):
                rts.append(rt)
                entry["rts"].append(rt)

    rt_sd = rt_cv = None
    if len(rts) >= cfg.rtv_min_n and len(rts) >= 2:
        rt_sd = statistics.stdev(rts)
        mean = statistics.fmean(rts)
        rt_cv = rt_sd / mean if mean else None

    label_counts: dict[str, int] = {}
    for t in scored:
        for label in t.labels:
            name = label.split(":", 1)[1]
            label_counts[name] = label_counts.get(name, 0) + 1

    return {
        "n_trials": len(scored),
        "trial_accuracy": _ratio(sum(1 for t in scored if t.trial_accuracy), len(scored)),
        "trial_responded_rate": _ratio(sum(1 for t in scored if t.trial_responded), len(scored)),
        "n_alignable": len(aligned),
        "alignment_failure_rate": _ratio(len(scored) - len(aligned), len(scored)),
        "instruction_accuracy": _ratio(instruction_right, instruction_total),
        "negation_accuracy": _ratio(sum(negation), len(negation)),
        "negation_accuracy_responded": _ratio(sum(negation_responded), len(negation_responded)),
        "rt_n": len(rts),
        "rt_mean": statistics.fmean(rts) if rts else None,
        "rt_median": statistics.median(rts) if rts else None,
        "rt_sd": rt_sd,
        "rt_cv": rt_cv,
        "by_position": {
            key: {
                "acc": entry["right"] / entry["n"],
                "n": entry["n"],
                "rt_mean": statistics.fmean(entry["rts"]) if entry["rts"] else None,
            }
            for key, entry in sorted(positions.items())
        },
        "label_counts": dict(sorted(label_counts.items())),
    }
