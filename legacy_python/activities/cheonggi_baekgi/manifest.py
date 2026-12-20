from __future__ import annotations

import hashlib
import json
from pathlib import Path

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.items import Item, parse_dsl

MANIFEST_VERSION = 1


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as audio_file:
        for block in iter(lambda: audio_file.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def manifest_hash(manifest: dict) -> str:
    """생성 시각을 뺀 내용 해시(같은 음원·설정이면 같은 해시)."""
    stable = {k: v for k, v in manifest.items() if k != "generated_at"}
    return hashlib.sha256(json.dumps(stable, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def write_manifest(manifest: dict, path: Path = config.MANIFEST_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8")


def load_manifest(path: Path = config.MANIFEST_PATH) -> dict:
    if not path.exists():
        raise FileNotFoundError(f"manifest not found: {path.name}")
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if manifest.get("manifest_version") != MANIFEST_VERSION or "items" not in manifest:
        raise ValueError("unsupported or malformed manifest")
    return manifest


def verify_manifest(manifest: dict, audio_dir: Path = config.AUDIO_DIR) -> list[str]:
    """파일 누락·sha256 불일치를 문자열 목록으로 돌려준다(빈 목록 = 통과)."""
    problems = []
    for dsl, entry in sorted(manifest["items"].items()):
        path = audio_dir / entry["audio_file"]
        if not path.is_file():
            problems.append(f"{dsl}: audio file missing ({entry['audio_file']})")
        elif sha256_file(path) != entry["sha256"]:
            problems.append(f"{dsl}: sha256 mismatch ({entry['audio_file']})")
    return problems


def pool_from_manifest(manifest: dict) -> list[Item]:
    """manifest에 있고 구간 시각 추출에 성공한(timing_ok) item만 clauses를 붙여 돌려준다."""
    pool = []
    for dsl, entry in sorted(manifest["items"].items()):
        if not entry.get("timing_ok"):
            continue
        pool.append(parse_dsl(dsl).with_clauses(entry["clauses"]))
    return pool


def audio_path(manifest: dict, dsl: str, audio_dir: Path = config.AUDIO_DIR) -> Path:
    return audio_dir / manifest["items"][dsl]["audio_file"]


def duration_ms(manifest: dict, dsl: str) -> float:
    return manifest["items"][dsl]["duration_ms"]
