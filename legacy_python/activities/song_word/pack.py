"""노래 속 단어 찾기 음원 팩 로더·검증.

팩 폴더: audio_packs/song_word/<pack_id>/ 아래 meta.json (+ 음원). meta.json 필드:
pack_id, version, duration_ms, target_word, target_onsets_ms(목표 단어가 들리기 시작하는 시각, t0 기준, 사람이 확인) 또는
timing_file(같은 폴더 안의 JSON 파일; target_onsets_ms 숫자 목록 또는 그 키를 가진 객체),
actual_count, verified, (audio_file: 팩 폴더 기준 상대 경로 또는 null).
비목표 기회(nontarget_opportunities_ms, nontarget_auto)는 더 이상 채점에 쓰지 않는다(옛 팩에 남아 있어도 무시한다).

두 정답 사이 간격이 hit 범위 + late 범위(config)보다 짧으면 범위가 겹치므로 경고를 낸다(점수는 그대로 계산한다:
입력은 아직 처리되지 않은 가장 이른 정답에 배정된다).
검증에 실패한 팩(errors가 있음)은 점수 계산에 쓰지 않고, 이유를 화면/로그에 보여 준다.
반응 창 길이와 늦은 구간 폭은 config에서 읽는다(여기서 값을 만들지 않는다).

[v2] Suno로 만든 새 곡과 사용자의 단어 시작 시각 도구(음원 + 가사 입력) 출력을 그대로 받는다. timing_file은 다음 중 하나:
  1) 숫자 목록 / {"target_onsets_ms": [...]}  (기존 형식)
  2) 가사 단어별 시작 시각 목록: [{"word": "사과", "onset_ms": 3580}, ...] 또는 {"words": [...], "duration_ms": ...}
     시각 키는 onset_ms / start_ms(밀리초) 또는 onset / start / time(초). meta의 timing_unit("ms" | "s")로 단위를 못 박을 수 있다.
     단어가 target_words(없으면 target_word)로 시작하면 정답 시각, similar_words로 시작하면 헷갈리는 소리 시각(참고용)으로 모은다.
meta.json 새 선택 필드: target_words(제시어 목록, 레벨 4~5는 2개), similar_words(비슷한 소리 단어), bpm, lyrics(가사 문자열), suno_prompt(참고).
timing_file에 actual_count, duration_ms, target_word가 없으면 meta에 빠진 값만 채운다(있으면 meta 값이 우선).
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
PACK_ROOT = REPO_ROOT / "audio_packs" / "song_word"
REQUIRED = ("pack_id", "version", "duration_ms", "target_word", "actual_count", "verified")
ONSET_MS_KEYS = ("onset_ms", "start_ms")
ONSET_S_KEYS = ("onset", "start", "time")
_PUNCT = " .,!?~'\"-"
PLACEHOLDER_NOTICE = "임시 값, 점수 의미 없음"
DEFAULT_PACK_PREFERENCE = ("dev_rabbit_play", "dev_placeholder")


class PackNotFound(FileNotFoundError):
    pass


@dataclass
class SongPack:
    pack_id: str
    version: str
    duration_ms: float
    target_word: str
    target_onsets_ms: list[float]
    actual_count: int
    verified: bool
    audio_path: Path | None
    placeholder: bool = False
    title: str = ""
    meta: dict = field(default_factory=dict)
    target_words: list[str] = field(default_factory=list)
    similar_words: list[str] = field(default_factory=list)
    similar_onsets_ms: list[float] = field(default_factory=list)
    target_onsets_by_word: dict = field(default_factory=dict)
    bpm: float | None = None
    lyrics: str = ""
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.errors

    @property
    def is_test_pack(self) -> bool:
        """사람이 확인하지 않은(verified: false) 팩의 기록은 테스트 세션이다."""
        return not self.verified

    def identity(self) -> dict:
        return {"id": self.pack_id, "version": self.version, "verified": self.verified, "placeholder": self.placeholder}


def _numbers(value) -> list[float] | None:
    if not isinstance(value, list) or any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in value):
        return None
    return [float(v) for v in value]


def validate(meta: dict, window_ms, tolerance_ms, audio_path: Path | None, audio_declared: bool) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    for key in REQUIRED:
        if key not in meta:
            errors.append(f"meta.json에 '{key}'가 없음")
    if errors:
        return errors, warnings
    duration = meta["duration_ms"]
    if isinstance(duration, bool) or not isinstance(duration, (int, float)) or duration <= 0:
        errors.append("duration_ms는 0보다 큰 숫자여야 함")
        return errors, warnings
    if not isinstance(meta["verified"], bool):
        errors.append("verified는 true/false여야 함")
    if not isinstance(meta["actual_count"], int) or isinstance(meta["actual_count"], bool) or meta["actual_count"] < 0:
        errors.append("actual_count는 0 이상의 정수여야 함")
    targets = _numbers(meta.get("target_onsets_ms"))
    if targets is None:
        errors.append("target_onsets_ms는 숫자 목록이어야 함")
    if errors:
        return errors, warnings
    if any(v < 0 or v > duration for v in targets):
        errors.append(f"target_onsets_ms의 시각은 0 이상 duration_ms({duration}) 이하여야 함")
    if any(b <= a for a, b in zip(targets, targets[1:])):
        errors.append("target_onsets_ms는 오름차순(중복 없음)으로 정렬돼 있어야 함")
    if not targets:
        errors.append("목표 단어 시각이 하나도 없음")
    if meta["actual_count"] != len(targets):
        warnings.append(f"actual_count({meta['actual_count']})가 target_onsets_ms 길이({len(targets)})와 다름")
    if audio_declared and (audio_path is None or not audio_path.is_file()):
        errors.append(f"음원 파일을 찾을 수 없음: {meta.get('audio_file')}")
    if window_ms is None or tolerance_ms is None:
        warnings.append("hit 범위 또는 late 범위 길이가 config에서 미확정(null)이라 정답 간격 검사를 건너뜀")
    elif not errors:
        reach = window_ms + tolerance_ms
        for a, b in zip(targets, targets[1:]):
            if b - a < reach:
                warnings.append(f"정답 {a:g} ms와 {b:g} ms의 간격({b - a:g} ms)이 hit+late 범위({reach:g} ms)보다 짧아 범위가 겹침"
                                " (v2 안전 규칙: 각 범위의 끝이 다음 정답 시각 - 마진까지로 줄어들어 입력은 가까운 정답에만 배정됨)")
    return errors, warnings


def _norm(text) -> str:
    return "".join(ch for ch in str(text) if ch not in _PUNCT).lower()


def _word_entries(data):
    """가사 단어별 시작 시각 목록이면 그 항목들, 아니면 None."""
    entries = data.get("words") if isinstance(data, dict) else data
    if isinstance(entries, list) and entries and all(isinstance(e, dict) and "word" in e for e in entries):
        return entries
    return None


def _entry_onset_ms(entry: dict, unit: str | None) -> float | None:
    for key in ONSET_MS_KEYS:
        if isinstance(entry.get(key), (int, float)) and not isinstance(entry.get(key), bool):
            return float(entry[key])
    for key in ONSET_S_KEYS:
        value = entry.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return float(value) if unit == "ms" else float(value) * 1000.0
    return None


def _read_timing_file(meta: dict, folder: Path) -> list[str]:
    timing_file = meta.get("timing_file")
    if timing_file is None:
        return []
    if not isinstance(timing_file, str) or not timing_file.strip():
        return ["timing_file은 팩 폴더 안 JSON 파일 경로여야 함"]
    path = (folder / timing_file).resolve()
    if folder.resolve() not in path.parents:
        return ["timing_file이 팩 폴더 밖을 가리킴"]
    if not path.is_file():
        return [f"정답 시간 파일을 찾을 수 없음: {timing_file}"]
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        return [f"정답 시간 파일을 읽을 수 없음: {timing_file} ({error})"]
    entries = _word_entries(data)
    if entries is not None:  # 가사 단어별 시작 시각(사용자의 도구 출력)
        targets_words = meta.get("target_words") or ([meta["target_word"]] if meta.get("target_word") else [])
        if not targets_words:
            return ["단어별 시작 시각 파일을 쓰려면 meta에 target_word 또는 target_words가 있어야 함"]
        similar = [_norm(w) for w in meta.get("similar_words") or []]
        unit = meta.get("timing_unit")
        by_word: dict[str, list[float]] = {w: [] for w in targets_words}
        similar_ms: list[float] = []
        for entry in entries:
            onset = _entry_onset_ms(entry, unit)
            if onset is None:
                return [f"단어 '{entry.get('word')}'의 시작 시각을 읽을 수 없음(onset_ms, start_ms 또는 초 단위 onset, start, time 필요)"]
            word = _norm(entry["word"])
            hit = next((t for t in targets_words if word.startswith(_norm(t))), None)
            if hit is not None:
                by_word[hit].append(onset)
            elif any(word.startswith(x) for x in similar if x):
                similar_ms.append(onset)
        merged = sorted(v for values in by_word.values() for v in values)
        meta["target_onsets_ms"] = merged
        meta["target_onsets_by_word"] = {w: sorted(v) for w, v in by_word.items()}
        meta["similar_onsets_ms"] = sorted(similar_ms)
        meta.setdefault("actual_count", len(merged))
        meta.setdefault("target_word", targets_words[0])
        if isinstance(data, dict) and "duration_ms" in data:
            meta.setdefault("duration_ms", data["duration_ms"])
        return []
    targets = data if isinstance(data, list) else data.get("target_onsets_ms") if isinstance(data, dict) else None
    if _numbers(targets) is None:
        return ["정답 시간 JSON은 숫자 목록, target_onsets_ms 숫자 목록을 포함한 객체, 또는 가사 단어별 시작 시각 목록이어야 함"]
    meta["target_onsets_ms"] = targets
    return []


def load_pack(pack_id: str, cfg: dict, root: Path | None = None) -> SongPack:
    """팩을 읽고 검증한다. meta.json이 없으면 PackNotFound, 검증 실패는 pack.errors에 담아 돌려준다(점수 계산 금지)."""
    root = Path(root) if root else PACK_ROOT
    folder = root / pack_id
    meta_path = folder / "meta.json"
    if not meta_path.is_file():
        raise PackNotFound(f"음원 팩 없음: {meta_path}")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    if not isinstance(meta, dict):
        raise ValueError(f"invalid song pack metadata: {meta_path}")
    timing_errors = _read_timing_file(meta, folder)
    act = cfg["activities"]["song_word"]
    window, tolerance = act.get("response_window_ms"), (act.get("late_hit") or {}).get("tolerance_ms")
    declared = meta.get("audio_file") is not None
    audio_path = None
    if declared:
        candidate = (folder / meta["audio_file"]).resolve()
        if root.resolve() in candidate.parents:  # 팩 폴더 밖(앱 코드 등)을 가리키는 경로는 허용하지 않는다
            audio_path = candidate
    errors, warnings = validate(meta, window, tolerance, audio_path, declared)
    errors = timing_errors + errors
    if declared and audio_path is None and not any("음원 파일" in e for e in errors):
        errors.append("audio_file이 audio_packs/song_word 밖을 가리킴")
    return SongPack(
        pack_id=str(meta.get("pack_id", pack_id)), version=str(meta.get("version", "")), duration_ms=float(meta.get("duration_ms") or 0),
        target_word=str(meta.get("target_word", "")), target_onsets_ms=[float(v) for v in (_numbers(meta.get("target_onsets_ms")) or [])],
        actual_count=meta.get("actual_count") if isinstance(meta.get("actual_count"), int) else 0, verified=meta.get("verified") is True,
        audio_path=audio_path, placeholder=bool(meta.get("placeholder")), title=str(meta.get("title", "")), meta=meta,
        target_words=list(meta.get("target_words") or [meta.get("target_word", "")]), similar_words=list(meta.get("similar_words") or []),
        similar_onsets_ms=[float(v) for v in (_numbers(meta.get("similar_onsets_ms")) or [])], target_onsets_by_word=dict(meta.get("target_onsets_by_word") or {}),
        bpm=meta.get("bpm") if isinstance(meta.get("bpm"), (int, float)) and not isinstance(meta.get("bpm"), bool) else None,
        lyrics=str(meta.get("lyrics") or ""), errors=errors, warnings=warnings)


def available_pack_ids(root: Path | None = None) -> list[str]:
    root = Path(root) if root else PACK_ROOT
    return sorted(p.name for p in root.iterdir() if p.is_dir() and (p / "meta.json").is_file()) if root.is_dir() else []


def default_pack_id(root: Path | None = None) -> str | None:
    """사용할 팩을 정하는 기본 순서: 개발용 음원이 있으면 그것, 없으면 임시 팩."""
    ids = available_pack_ids(root)
    for preferred in DEFAULT_PACK_PREFERENCE:
        if preferred in ids:
            return preferred
    return ids[0] if ids else None


def load_playlist(cfg: dict, root: Path | None = None, pack_id: str | None = None) -> list[SongPack]:
    """출제할 곡 목록. pack_id를 주면 그 팩 하나. 주지 않으면 audio_packs/song_word/ 아래의 쓸 수 있는 팩 전부
    (개발용 선호 순서 먼저, 나머지는 이름순; 임시 팩·검증 실패 팩은 쓸 수 있는 팩이 하나도 없을 때만). 폴더를 추가하면 코드 수정 없이 늘어난다."""
    if pack_id:
        return [load_pack(pack_id, cfg, root)]
    loaded = []
    for candidate in available_pack_ids(root):
        try:
            loaded.append(load_pack(candidate, cfg, root))
        except (PackNotFound, ValueError, OSError):
            continue
    usable = [p for p in loaded if p.ok and not p.placeholder]
    chosen = usable or loaded
    order = {name: i for i, name in enumerate(DEFAULT_PACK_PREFERENCE)}
    chosen.sort(key=lambda p: (order.get(p.pack_id, len(order)), p.pack_id))
    if not chosen:
        raise PackNotFound("음원 팩이 하나도 없음: audio_packs/song_word/")
    return chosen
