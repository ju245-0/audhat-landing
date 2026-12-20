"""문항 음원 사전 생성(오프라인 CLI 전용). 세션 실행 코드는 이 모듈을 import하지 않는다.

흐름: edge-tts mp3 합성 -> wav 변환(24 kHz mono 16-bit) -> 구간 시각 추출(에너지+prefix) -> manifest.
"""
from __future__ import annotations

import asyncio
import subprocess
import wave
from datetime import datetime, timezone
from pathlib import Path
from typing import Awaitable, Callable

import numpy as np

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.items import Item, tts_sentence
from activities.cheonggi_baekgi.manifest import MANIFEST_VERSION, manifest_hash, sha256_file

FRAME_MS = 5
Synth = Callable[[str], Awaitable[bytes]]
Decode = Callable[[bytes], np.ndarray]


# ------------------------------------------------------------------ 합성/변환


async def synth_mp3(text: str) -> bytes:
    """edge-tts 합성. 네트워크 오류는 최대 BUILD_TTS_MAX_RETRIES회, 간격을 늘리며 재시도한다."""
    import edge_tts

    last_error: Exception | None = None
    for attempt in range(config.BUILD_TTS_MAX_RETRIES):
        try:
            communicate = edge_tts.Communicate(
                text, config.TTS_VOICE, rate=config.TTS_RATE, pitch=config.TTS_PITCH, boundary="SentenceBoundary"
            )
            audio = bytearray()
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    audio.extend(chunk["data"])
            if not audio:
                raise RuntimeError("edge-tts returned no audio")
            return bytes(audio)
        except Exception as error:  # 네트워크/서비스 오류
            last_error = error
            await asyncio.sleep(config.BUILD_TTS_RETRY_BASE_S * (attempt + 1))
    raise RuntimeError(f"TTS synthesis failed after {config.BUILD_TTS_MAX_RETRIES} attempts: {last_error}")


def decode_mp3(mp3: bytes) -> np.ndarray:
    from activities.voice_reaction.tts_prerender import _find_ffmpeg

    raw = subprocess.run(
        [_find_ffmpeg("ffmpeg"), "-v", "error", "-i", "pipe:0", "-f", "f32le", "-ac", "1",
         "-ar", str(config.BUILD_SAMPLE_RATE), "-"],
        input=mp3, check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32)


def write_wav(path: Path, samples: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(config.BUILD_SAMPLE_RATE)
        wav_file.writeframes(pcm.tobytes())


def wav_duration_ms(path: Path) -> float:
    """재생 어댑터(AudioPlayer)와 같은 기준: 24 kHz mono로 디코딩했을 때의 샘플 수 / 24000 x 1000."""
    from activities.voice_reaction.tts_prerender import _find_ffmpeg

    raw = subprocess.run(
        [_find_ffmpeg("ffmpeg"), "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "1",
         "-ar", str(config.BUILD_SAMPLE_RATE), "-"],
        check=True, capture_output=True,
    ).stdout
    return len(raw) // 4 / config.BUILD_SAMPLE_RATE * 1000


# ------------------------------------------------------------------ 구간 시각


def speech_segments(samples: np.ndarray, min_pause_ms: float) -> list[tuple[float, float]]:
    """에너지 기반 발화 구간(ms). 피크 대비 임계값 이상 프레임을 발화로 보고 min_pause_ms 미만 휴지는 잇는다."""
    frame = int(config.BUILD_SAMPLE_RATE * FRAME_MS / 1000)
    count = len(samples) // frame
    if count == 0:
        return []
    rms = np.sqrt(np.mean(samples[: count * frame].reshape(count, frame) ** 2, axis=1))
    peak = float(rms.max())
    if peak <= 0:
        return []
    active = rms > peak * 10 ** (config.BUILD_TIMING_THRESHOLD_DB / 20)
    raw, start = [], None
    for index, on in enumerate(active):
        if on and start is None:
            start = index
        elif not on and start is not None:
            raw.append([start * FRAME_MS, index * FRAME_MS])
            start = None
    if start is not None:
        raw.append([start * FRAME_MS, count * FRAME_MS])
    merged: list[list[float]] = []
    for segment in raw:
        if merged and segment[0] - merged[-1][1] < min_pause_ms:
            merged[-1][1] = segment[1]
        else:
            merged.append(segment)
    return [(a, b) for a, b in merged]


def clause_words(item: Item) -> list[list[str]]:
    """문장을 지시(clause)별 어절 목록으로 나눈다(쉼표/마침표로 끝나는 어절에서 닫음)."""
    clauses, current = [], []
    for word in tts_sentence(item).split():
        current.append(word)
        if word.endswith((",", ".")):
            clauses.append(current)
            current = []
    return clauses


def _predicate_index(words: list[str]) -> int:
    return next(i for i, word in enumerate(words) if word.startswith("누르"))


def segment_clauses(item: Item, samples: np.ndarray) -> list[tuple[float, float]] | None:
    """지시 수와 같은 개수의 에너지 구간이 나오는 휴지 임계값을 순서대로 찾는다."""
    for min_pause in config.BUILD_TIMING_MIN_PAUSE_TRIES_MS:
        segments = speech_segments(samples, min_pause)
        if len(segments) == item.num_actions:
            return segments
    return None


async def extract_clause_timing(
    item: Item, samples: np.ndarray, synth: Synth, decode: Decode, prefix_cache: dict[str, np.ndarray]
) -> list[dict] | None:
    segments = segment_clauses(item, samples)
    if segments is None:
        return None
    full_first_onset = segments[0][0]
    clauses = clause_words(item)
    result = []
    for k, words in enumerate(clauses):
        before = " ".join(" ".join(c) for c in clauses[:k])
        prefix = (before + " " + " ".join(words[: _predicate_index(words)])).strip()
        if prefix not in prefix_cache:
            prefix_cache[prefix] = decode(await synth(prefix))
        prefix_segments = speech_segments(prefix_cache[prefix], config.BUILD_TIMING_MIN_PAUSE_TRIES_MS[0])
        if not prefix_segments:
            return None
        # 접두 음성의 첫 발화 시작과 전체 음성의 첫 발화 시작이 같아지도록 보정한다.
        predicate_onset = prefix_segments[-1][1] + (full_first_onset - prefix_segments[0][0])
        instruction = item.instructions[k]
        result.append(
            {
                "key": instruction.key,
                "count": instruction.count,
                "neg": instruction.neg,
                "onset_ms": segments[k][0],
                "offset_ms": segments[k][1],
                "predicate_onset_ms": predicate_onset,
            }
        )
    return result


# ------------------------------------------------------------------ 항목/풀 생성


async def build_item(
    item: Item, audio_dir: Path, synth: Synth = synth_mp3, decode: Decode = decode_mp3,
    prefix_cache: dict[str, np.ndarray] | None = None,
) -> dict:
    prefix_cache = prefix_cache if prefix_cache is not None else {}
    sentence = tts_sentence(item)
    samples = decode(await synth(sentence))
    audio_file = f"{item.item_id}.wav"
    path = audio_dir / audio_file
    write_wav(path, samples)
    clauses = await extract_clause_timing(item, samples, synth, decode, prefix_cache)
    return {
        "item_id": item.item_id,
        "text": sentence,
        "audio_file": audio_file,
        "duration_ms": wav_duration_ms(path) if decode is decode_mp3 else len(samples) / config.BUILD_SAMPLE_RATE * 1000,
        "sha256": sha256_file(path),
        "clauses": clauses or [],
        "timing_ok": clauses is not None,
        "timing_method": "energy+prefix",
    }


async def build_pool(
    items: list[Item], audio_dir: Path = config.AUDIO_DIR, synth: Synth = synth_mp3, decode: Decode = decode_mp3,
    on_progress: Callable[[int, int], None] | None = None,
) -> dict:
    semaphore = asyncio.Semaphore(config.BUILD_TTS_CONCURRENCY)
    prefix_cache: dict[str, np.ndarray] = {}
    entries: dict[str, dict] = {}
    failures: dict[str, str] = {}
    done = [0]

    async def work(item: Item) -> None:
        async with semaphore:
            try:
                entries[item.dsl] = await build_item(item, audio_dir, synth, decode, prefix_cache)
            except Exception as error:
                failures[item.dsl] = str(error)
            done[0] += 1
            if on_progress:
                on_progress(done[0], len(items))

    await asyncio.gather(*(work(item) for item in items))
    manifest = {
        "manifest_version": MANIFEST_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "timing_quality": "unverified",
        "tts": {"voice": config.TTS_VOICE, "rate": config.TTS_RATE, "pitch": config.TTS_PITCH,
                "edge_tts_version": _edge_tts_version()},
        "sample_rate": config.BUILD_SAMPLE_RATE,
        "items": entries,
        "failures": failures,
    }
    manifest["manifest_hash"] = manifest_hash({k: v for k, v in manifest.items() if k != "manifest_hash"})
    return manifest


def _edge_tts_version() -> str:
    try:
        from importlib.metadata import version

        return version("edge-tts")
    except Exception:
        return "unknown"


def review_sample(manifest: dict, fraction: float, seed: int) -> list[dict]:
    """수동 검수용 무작위 표본(문항의 fraction)과 그 구간 시각."""
    import random

    ok = sorted(dsl for dsl, entry in manifest["items"].items() if entry["timing_ok"])
    count = max(1, round(len(ok) * fraction))
    chosen = sorted(random.Random(seed).sample(ok, min(count, len(ok))))
    return [
        {"item": dsl, "audio_file": manifest["items"][dsl]["audio_file"], "text": manifest["items"][dsl]["text"],
         "clauses": [{k: v for k, v in c.items() if k.endswith("_ms")} for c in manifest["items"][dsl]["clauses"]]}
        for dsl in chosen
    ]
