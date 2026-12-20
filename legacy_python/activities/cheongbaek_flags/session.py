"""청기백기 한 번의 실행(순수 파이썬): 지시 생성, 음원 준비, 결정점, 블록별 시간표, 채점 기록.

창(ui/new_activities/scripted_window.py)은 이 객체가 만든 Script를 재생하고, 누른 키와 소리가 실제로 나온 시각을 score()에 넘긴다.
결정점은 정렬 파일(source="aligned")이 있으면 그 값, 없으면 음절 비례 추정(source="estimate")이다. 어느 쪽인지 모든 시행 기록에 남는다.
"""
from __future__ import annotations

import re

from activities.clip_store import ClipStore, speech_bounds_ms
from activities.cheongbaek_flags import config, decision_points as dp, items as it, scoring as sc
from activities.scripted import Event, Script
from core import keypad


def clip_id(item: it.Item) -> str:
    return "cbf_" + re.sub(r"[^a-z_]", "-", item.item_id.replace("!", "n_").replace(";", "__"))


class CheongbaekSession:
    activity_id = config.ACTIVITY_ID

    def __init__(self, blocks: int, per_block: int, level_params: dict, seed: int | None = None, practice: bool | None = None,
                 points: dict | None = None, level: int | None = None):
        self.blocks, self.per_block = blocks, per_block
        self.level = level
        self.params = dict(level_params)
        self.interval_ms = float(level_params["interval_s"]) * 1000
        self.specs = [it.generate(per_block, level_params["negation_ratio"], level_params["compound_ratio"], self.interval_ms,
                                  None if seed is None else seed + b) for b in range(blocks)]
        use_practice = config.PRACTICE_ENABLED if practice is None else practice
        self.practice_items = it.practice_items() if use_practice else []
        self.key_map = {action: action for action in config.CHEONGBAEK_KEYS}  # 창이 논리 키를 그대로 넘긴다
        self.planned_items = blocks * per_block
        self._points = dp.load_points() if points is None else points
        self.paths: dict[str, str] = {}
        self.decisions: dict[str, dict] = {}

    # ------------------------------------------------------------ 음원 준비
    def all_items(self) -> list[it.Item]:
        seen = {}
        for item in self.practice_items + [i for spec in self.specs for i in spec.items]:
            seen.setdefault(item.item_id, item)
        return list(seen.values())

    def prepare(self, store: ClipStore) -> None:
        specs = {clip_id(i): (i.text, config.INSTRUCTION_VOICE) for i in self.all_items()}
        paths = store.ensure_all(specs)
        for item in self.all_items():
            path = paths[clip_id(item)]
            self.paths[item.item_id] = str(path)
            samples = store.samples(path)
            duration = len(samples) * 1000.0 / 24000
            if item.item_id in self._points:
                self.decisions[item.item_id] = self._points[item.item_id]
            else:
                lead, end = speech_bounds_ms(samples)
                self.decisions[item.item_id] = dp.estimate(item, duration, lead, duration - end)
        self.durations = {i.item_id: len(store.samples(self.paths[i.item_id])) * 1000.0 / 24000 for i in self.all_items()}

    # ------------------------------------------------------------ 시간표
    def _script(self, its: list[it.Item], block_index: int, practice: bool) -> Script:
        events, t = [], float(config.LEAD_IN_MS)
        for item in its:
            events.append(Event(t, self.paths.get(item.item_id), item.text if practice else "", "play"))
            t += self.interval_ms
        return Script(events, t, block_index, practice, {"items": [i.item_id for i in its], "n_items": len(its)})

    def practice_script(self) -> Script | None:
        return self._script(self.practice_items, 0, True) if self.practice_items else None

    def block_script(self, block: int) -> Script:
        return self._script(self.specs[block].items, block + 1, False)

    # ------------------------------------------------------------ 채점
    def score(self, script: Script, onsets_ms: list[float | None], presses: list[tuple[str, float]]) -> list[dict]:
        """onsets_ms: 지시별 소리가 실제로 나온 시각(스크립트 시작 기준, 모르면 None=예정 시각). presses: (키 글자, 시각ms)."""
        its = [self._item(i) for i in script.meta["items"]]
        stream = []
        for ev, item, onset in zip(script.events, its, onsets_ms):
            d = self.decisions.get(item.item_id)
            stream.append(sc.Presented(item, ev.t_ms if onset is None else onset, d["decision_ms"] if d else None, d["source"] if d else None,
                                       script.practice, self.level))
        actions = [(self.key_map[k], t) for k, t in presses if k in self.key_map]
        out = sc.score_stream(stream, actions, self.interval_ms)
        extra = [e for e in out["stream_extra"]]
        records = []
        for i, trial in enumerate(out["trials"]):
            d = self.decisions.get(trial["item_id"]) or {}
            records.append({
                **trial, "block": script.block_index, "index": i + 1, "stimulus": trial["text"], "response": " ".join(trial["pressed"]),
                "outcome": trial["result"], "decision_ms": d.get("decision_ms"), "item_duration_ms": self.durations.get(trial["item_id"]),
                "interval_ms": self.interval_ms, "params": self.params, "scoring_version": config.SCORING_VERSION,
                "stream_extra": extra if i == 0 else [],
            })
        return records

    def _item(self, item_id: str) -> it.Item:
        return next(i for i in self.all_items() if i.item_id == item_id)

    def practice_feedback(self, records: list[dict]) -> str:
        """연습 직후 정답을 보여 주는 문구(연습은 점수에 들어가지 않는다)."""
        names = {"bu": "청기 올려", "bd": "청기 내려", "wu": "백기 올려", "wd": "백기 내려"}
        lines = []
        for r in records:
            want = " → ".join(names[a] for a in r["expected"]) or "누르지 않기"
            lines.append(f"{r['text']}  →  {want}")
        return "\n".join(lines)

    def pad_labels(self) -> dict:
        """논리 키 -> 화면에 보이는 기호(이 활동이 쓰는 기호)."""
        return dict(keypad.SYMBOLS["flags"])
