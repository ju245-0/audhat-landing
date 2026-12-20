"""활동 분량(6-1): 파생값, 구조 검증, 실현 가능성 검사. 활동 코드는 수정하지 않고 읽기만 한다."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable

from core.integration import config as integration_config

ITEM_UNITS = {
    "dictation": "sentence",
    "voice_response": "problem",
    "recall_answer": "story",
    "cheonggi_baekgi": "trial",
    "cheongbaek_flags": "instruction",
    "shape_direction_switch": "trial",
    "listening_in_noise": "story",
}


class VolumeError(ValueError):
    pass


@dataclass(frozen=True)
class VolumeSpec:
    activity_id: str
    items_per_block: int
    blocks: int
    blocks_min: int
    blocks_max: int
    practice_items: int = 0

    @property
    def total_items(self) -> int:
        return self.items_per_block * self.blocks

    @property
    def block_weight(self) -> float:
        return integration_config.DAILY_BLOCK_WEIGHT_TOTAL / self.blocks

    @property
    def item_unit(self) -> str:
        return ITEM_UNITS.get(self.activity_id, "item")

    @property
    def est_block_seconds(self) -> float | None:
        override = integration_config.EST_BLOCK_SECONDS_OVERRIDE.get(self.activity_id)
        if override is not None:
            return float(override)
        per_item = integration_config.EST_ITEM_SECONDS.get(self.activity_id)
        return None if per_item is None else float(self.items_per_block * per_item)

    @property
    def est_session_seconds(self) -> float | None:
        block = self.est_block_seconds
        return None if block is None else block * self.blocks

    def to_dict(self) -> dict:
        return {
            "items_per_block": self.items_per_block, "blocks": self.blocks, "blocks_min": self.blocks_min,
            "blocks_max": self.blocks_max, "practice_items": self.practice_items, "total_items": self.total_items,
            "block_weight": self.block_weight,
        }


def _positive_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def volume_for(activity_id: str, volume_table: dict | None = None) -> VolumeSpec:
    """config(또는 주어진 표)에서 한 활동의 분량을 읽고 구조를 검증한다."""
    table = integration_config.ACTIVITY_VOLUME if volume_table is None else volume_table
    if activity_id not in table:
        raise VolumeError(f"volume for activity {activity_id!r} is not configured")
    raw = table[activity_id]
    unknown = set(raw) - {"items_per_block", "blocks", "blocks_min", "blocks_max", "practice_items"}
    if unknown:
        raise VolumeError(f"{activity_id}: unknown volume keys {sorted(unknown)}")
    for key in ("items_per_block", "blocks"):
        if not _positive_int(raw.get(key)):
            raise VolumeError(f"{activity_id}: {key} must be a positive integer (got {raw.get(key)!r})")
    blocks_min = raw.get("blocks_min", raw["blocks"])
    blocks_max = raw.get("blocks_max", raw["blocks"])
    if not (_positive_int(blocks_min) and _positive_int(blocks_max)):
        raise VolumeError(f"{activity_id}: blocks_min/blocks_max must be positive integers")
    if not (blocks_min <= raw["blocks"] <= blocks_max):
        raise VolumeError(f"{activity_id}: blocks must satisfy blocks_min <= blocks <= blocks_max")
    practice = raw.get("practice_items", 0)
    if not (isinstance(practice, int) and not isinstance(practice, bool) and practice >= 0):
        raise VolumeError(f"{activity_id}: practice_items must be an integer >= 0")
    return VolumeSpec(activity_id, raw["items_per_block"], raw["blocks"], blocks_min, blocks_max, practice)


def all_volumes(volume_table: dict | None = None) -> dict[str, VolumeSpec]:
    table = integration_config.ACTIVITY_VOLUME if volume_table is None else volume_table
    return {activity_id: volume_for(activity_id, table) for activity_id in table}


# ---------------------------------------------------------------- 실현 가능성 검사

Probe = Callable[[VolumeSpec], list[str]]


def _probe_dictation(volume: VolumeSpec) -> list[str]:
    from activities.dictation.question_bank import load_question_bank

    available = len(load_question_bank())
    if available < volume.total_items:
        return [f"dictation: question bank has {available} sentences but {volume.total_items} are required "
                f"({volume.items_per_block} per block x {volume.blocks} blocks)"]
    return []


def _probe_voice_response(volume: VolumeSpec) -> list[str]:
    from activities.voice_reaction.config import SCRIPT_IDS
    from activities.voice_reaction.scripts_loader import load_scripts

    scripts = load_scripts()
    usable = [script_id for script_id in dict.fromkeys(SCRIPT_IDS) if script_id in scripts]
    if len(usable) < volume.total_items:
        return [f"voice_response: {len(usable)} scripts available but {volume.total_items} problems are required"]
    return []


def _probe_recall_answer(volume: VolumeSpec) -> list[str]:
    from activities.recall_answer.config import QUESTIONS_PER_BLOCK
    from activities.recall_answer.question_bank import load_question_bank

    bank = load_question_bank()
    errors = []
    if len(bank.stories) < volume.total_items:
        errors.append(f"recall_answer: {len(bank.stories)} stories available but {volume.total_items} are required "
                      f"({volume.items_per_block} per block x {volume.blocks} blocks)")
    short = [s.story_id for s in bank.stories
             if sum(1 for q in bank.questions if q.story_id == s.story_id) < QUESTIONS_PER_BLOCK]
    if short:
        errors.append(f"recall_answer: stories with fewer than {QUESTIONS_PER_BLOCK} questions: {short}")
    return errors


def _probe_cheonggi_baekgi(volume: VolumeSpec) -> list[str]:
    """문항 구성 함수가 items_per_block x blocks개를 제약(결정 시트 2-3)을 지키며 만들 수 있는지 시험 조립한다."""
    from activities.cheonggi_baekgi import config as activity_config
    from activities.cheonggi_baekgi.items import assemble_session
    from activities.cheonggi_baekgi.manifest import load_manifest, pool_from_manifest

    try:
        manifest = load_manifest()
    except FileNotFoundError:
        return ["cheonggi_baekgi: item audio manifest is missing (run python -m activities.cheonggi_baekgi.build_pool)"]
    errors = []
    missing = [d for d in activity_config.PRACTICE_ITEMS
               if d not in manifest["items"] or not manifest["items"][d].get("timing_ok")]
    if missing:
        errors.append(f"cheonggi_baekgi: practice items are not in the audio manifest: {missing}")
    pool = pool_from_manifest(manifest)
    for seed in (0, 1, 2):
        try:
            assemble_session(seed, pool, volume.items_per_block, volume.blocks)
        except ValueError as error:
            errors.append(f"cheonggi_baekgi: {volume.items_per_block} items x {volume.blocks} blocks cannot be built "
                          f"within the constraints ({error})")
            break
    return errors


def _probe_song_word(volume: VolumeSpec) -> list[str]:
    """기본으로 쓰일 음원 팩이 있고 검증을 통과하는지(통과하지 못해도 활동은 열리지만 점수를 계산하지 않는다)."""
    from activities.song_word.pack import default_pack_id, load_pack
    from core.scoring.engine import load_config

    pack_id = default_pack_id()
    if pack_id is None:
        return ["song_word: no audio pack found under audio_packs/song_word"]
    return [f"song_word: pack {pack_id}: {error}" for error in load_pack(pack_id, load_config()).errors]


def _probe_always_feasible(volume: VolumeSpec) -> list[str]:
    return []  # 청기백기·모양 방향 바꾸기: 문항을 실행 때 생성하므로 부족할 일이 없다


def _probe_listening_in_noise(volume: VolumeSpec) -> list[str]:
    from activities.listening_in_noise import scoring

    stories, _ = scoring.load_samples()
    if len(stories) < volume.total_items:
        return [f"listening_in_noise: {len(stories)} sample passages available but {volume.total_items} are required"]
    return []


PROBES: dict[str, Probe | None] = {
    "cheongbaek_flags": _probe_always_feasible,
    "shape_direction_switch": _probe_always_feasible,
    "listening_in_noise": _probe_listening_in_noise,
    "dictation": _probe_dictation,
    "voice_response": _probe_voice_response,
    "recall_answer": _probe_recall_answer,
    "cheonggi_baekgi": _probe_cheonggi_baekgi,
    "song_word": _probe_song_word,
}


@dataclass
class FeasibilityReport:
    errors: list[str] = field(default_factory=list)
    unchecked: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors

    def raise_if_failed(self) -> None:
        if self.errors:
            raise VolumeError("; ".join(self.errors))


def check_feasibility(volume_table: dict | None = None, probes: dict[str, Probe | None] | None = None) -> FeasibilityReport:
    """앱 시작 시 호출. 구조 오류는 VolumeError, 자료 부족은 report.errors로 모아서 알려 준다."""
    report = FeasibilityReport()
    for activity_id, volume in all_volumes(volume_table).items():
        probe = (PROBES if probes is None else probes).get(activity_id)
        if probe is None:
            report.unchecked.append(activity_id)
            continue
        report.errors.extend(probe(volume))
    return report


def planned_items_for(activity_id: str, blocks: int, items_per_block: int) -> int:
    """이 실행에서 기록될 문항 수(중단 시 남은 문항을 "no record_중단"으로 채우는 기준). 문항의 단위는 활동 명세를 따른다:
    recall_answer는 문제 1개(지문 1개)에 질문이 QUESTIONS_PER_BLOCK개라 질문 수로 센다."""
    if activity_id == "recall_answer":
        from activities.recall_answer.config import QUESTIONS_PER_BLOCK

        return blocks * items_per_block * QUESTIONS_PER_BLOCK
    return blocks * items_per_block
