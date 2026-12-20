"""모양 방향 바꾸기 한 번의 실행(순수 파이썬): 문항열, 음원 준비, 블록별 시간표, 채점 기록.

시행 시간표: [단서 음성] → 준비 시간 → 자극 음성 → 반응 창(150~2000 ms) → 시행 간격 → 다음 시행.
단서가 없는 시행은 앞 시행의 시행 간격이 끝나는 순간 바로 자극이 나온다.
"""
from __future__ import annotations

from activities.clip_store import ClipStore
from activities.scripted import Event, Script
from core import keypad
from activities.shape_direction_switch import config, scoring as sc, trials as tr

CUE_ID = {"shape": "sds_cue_shape", "direction": "sds_cue_direction"}


def stim_id(shape: str, direction: str) -> str:
    return f"sds_stim_{shape}_{direction}"


def word_onsets_estimate(samples, shape: str, direction: str) -> dict:
    """자극 "세모 위" 같은 두 낱말 소리에서 모양 낱말과 방향 낱말이 시작하는 시각(음원 시작 기준 ms). 말이 나는 구간을 음절 수로 나눠 추정한다."""
    from activities.clip_store import speech_bounds_ms

    lead, end = speech_bounds_ms(samples)
    shape_syll = len(config.SHAPE_WORD[shape])
    total = shape_syll + len(config.DIRECTION_WORD[direction])
    return {"shape_ms": lead, "direction_ms": lead + (end - lead) * shape_syll / total, "source": "estimate"}


class ShapeSwitchSession:
    activity_id = config.ACTIVITY_ID

    def __init__(self, blocks: int, per_block: int, level_params: dict, seed: int | None = None, practice: bool | None = None, level: int | None = None):
        self.blocks, self.per_block, self.level = blocks, per_block, level
        self.params = dict(level_params)
        self.prep_ms = float(level_params["prep_s"]) * 1000
        self.iti_ms = float(level_params["iti_s"]) * 1000
        self.block_trials = [tr.generate(per_block, level_params["cue_interval"], None if seed is None else seed + b) for b in range(blocks)]
        use_practice = config.PRACTICE_ENABLED if practice is None else practice
        self.practice_trials = tr.practice_trials(seed) if use_practice else []
        self.key_map = {key: key for key in config.SHAPE_DIRECTION_KEYS}
        self.planned_items = blocks * per_block
        self.paths: dict[str, str] = {}
        self.durations: dict[str, float] = {}

    def clip_specs(self) -> dict[str, tuple[str, str]]:
        specs = {CUE_ID[r]: (config.RULE_LABEL[r], config.CUE_VOICE) for r in config.RULES}
        for s in config.SHAPES:
            for d in config.DIRECTIONS:
                specs[stim_id(s, d)] = (f"{config.SHAPE_WORD[s]} {config.DIRECTION_WORD[d]}", config.STIMULUS_VOICE)
        return specs

    def prepare(self, store: ClipStore) -> None:
        paths = store.ensure_all(self.clip_specs())
        self.paths = {k: str(v) for k, v in paths.items()}
        self.durations = {k: store.duration_ms(v) for k, v in paths.items()}
        self.word_onsets = {}  # 자극 음원 시작 기준 (모양 낱말 시작, 방향 낱말 시작) ms. 음절 비례 추정(source="estimate")
        for shape in config.SHAPES:
            for direction in config.DIRECTIONS:
                sid = stim_id(shape, direction)
                self.word_onsets[sid] = word_onsets_estimate(store.samples(paths[sid]), shape, direction)

    # ------------------------------------------------------------ 시간표
    def _script(self, trials: list[tr.Trial], block_index: int, practice: bool) -> Script:
        events, t = [], 400.0
        windows, stim_t = [], []
        for trial in trials:
            start = t
            if trial.cue_rule:
                cue = CUE_ID[trial.cue_rule]
                events.append(Event(t, self.paths.get(cue), config.RULE_LABEL[trial.cue_rule], "cue"))
                t += self.durations.get(cue, config.CUE_DURATION_MS) + self.prep_ms
            sid = stim_id(trial.shape, trial.direction)
            events.append(Event(t, self.paths.get(sid), "", "stimulus"))
            stim_t.append(t)
            t += config.RESPONSE_WINDOW_MS[1] + self.iti_ms
            windows.append((start, t))
        return Script(events, t, block_index, practice, {"windows": windows, "stim_scheduled": stim_t, "trials": [x.index for x in trials], "n_items": len(trials)})

    def practice_script(self) -> Script | None:
        return self._script(self.practice_trials, 0, True) if self.practice_trials else None

    def block_script(self, block: int) -> Script:
        return self._script(self.block_trials[block], block + 1, False)

    def _trials_of(self, script: Script) -> list[tr.Trial]:
        pool = self.practice_trials if script.practice else self.block_trials[script.block_index - 1]
        return list(pool)

    # ------------------------------------------------------------ 채점
    def score(self, script: Script, onsets_ms: list[float | None], presses: list[tuple[str, float]]) -> list[dict]:
        """onsets_ms: 이벤트(단서와 자극)별 실제 소리 시작 시각(모르면 None). 자극 이벤트의 값만 쓴다."""
        trials = self._trials_of(script)
        stim_events = [i for i, e in enumerate(script.events) if e.kind == "stimulus"]
        stim_onsets = [script.meta["stim_scheduled"][n] if onsets_ms[i] is None else onsets_ms[i] for n, i in enumerate(stim_events)]
        named = [(self.key_map[k], t) for k, t in presses if k in self.key_map]
        inputs = [[(k, t) for k, t in named if a <= t < b] for a, b in script.meta["windows"]]
        words = [self.word_onsets.get(stim_id(t.shape, t.direction)) for t in trials] if getattr(self, "word_onsets", None) else [None] * len(trials)
        results = sc.score_session(trials, inputs, stim_onsets, words)
        for r, trial, onset in zip(results, trials, stim_onsets):
            r.update({"block": script.block_index, "stimulus": trial.stimulus_word, "response": r["pressed"] or "", "outcome": r["result"],
                      "cue_rule": trial.cue_rule, "rule_cue_type": trial.cue_type, "level": self.level, "params": self.params,
                      "prep_ms": self.prep_ms, "iti_ms": self.iti_ms, "scoring_version": config.SCORING_VERSION})
        return results

    def practice_feedback(self, records: list[dict]) -> str:
        names = {"square": "네모", "triangle": "세모", "up": "위", "down": "아래"}
        rules = {"shape": "모양", "direction": "방향"}
        return "\n".join(f"{rules[r['rule']]}: {r['stimulus']}  →  {names[r['correct_key']]}" for r in records)

    def pad_labels(self) -> dict:
        return dict(keypad.SYMBOLS["shape"])
