"""소음(babble) 만들기와 지문 합성. 순수 numpy 함수라 음원 파일 없이도 테스트할 수 있다.

흐름: 소음 화자마다 (지문과 다른 목소리의) 일상 문장 클립을 이어 붙임 → 화자들을 겹침 → 지문과 소음을 각각 RMS로 정규화 →
소음을 지문 RMS보다 snr_db 만큼 낮게 맞춰 합침 → 클리핑 방지는 전체를 같은 비율로 줄임(SNR 보존).
매번 새 소음: seed가 None이면 호출마다 다른 문장·구간을 쓴다.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass

import numpy as np

from activities.listening_in_noise import config


@dataclass
class Clip:
    clip_id: str
    voice: str
    samples: np.ndarray  # float32, -1..1, config.SAMPLE_RATE


def validate_babble(cfg: dict | None = None, passage_voice: str | None = None) -> None:
    cfg = cfg or config.BABBLE
    voice = passage_voice or config.PASSAGE_VOICE
    if voice in cfg["voices"]:
        raise ValueError(f"소음 목소리에 지문 목소리({voice})가 들어 있다")
    if not cfg["voices"]:
        raise ValueError("소음 목소리 목록이 비었다")
    if cfg["talkers"] < 1:
        raise ValueError("소음 화자 수는 1 이상이어야 한다")


def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x, dtype=np.float64)))) if x.size else 0.0


def normalize_rms(x: np.ndarray, target_dbfs: float | None = None) -> np.ndarray:
    target = 10 ** ((config.TARGET_RMS_DBFS if target_dbfs is None else target_dbfs) / 20)
    r = rms(x)
    return x if r == 0 else (x * (target / r)).astype(np.float32)


def _silence(ms: float) -> np.ndarray:
    return np.zeros(int(config.SAMPLE_RATE * ms / 1000), dtype=np.float32)


def build_talker(clips: list[Clip], length: int, rng: random.Random) -> tuple[np.ndarray, list[str]]:
    """한 화자: 같은 목소리의 클립을 무작위로 이어 length 샘플을 채운다(연속으로 같은 문장은 피함). 반환: (신호, 쓴 clip_id)."""
    parts, used, total, last = [], [], 0, None
    while total < length:
        pool = [c for c in clips if c.clip_id != last] or clips
        clip = rng.choice(pool)
        parts += [normalize_rms(clip.samples), _silence(rng.uniform(*config.BABBLE_GAP_MS))]
        used.append(clip.clip_id)
        total += len(parts[-2]) + len(parts[-1])
        last = clip.clip_id
    sig = np.concatenate(parts)
    start = rng.randrange(0, max(1, len(sig) - length + 1))  # 매번 다른 구간부터 쓴다
    return sig[start : start + length], used


def build_babble(clips: list[Clip], talkers: int, length: int, voices: list[str] | None = None, seed: int | None = None) -> tuple[np.ndarray, dict]:
    """talkers명이 동시에 말하는 소음. 화자마다 목소리를 돌려 배정한다(목소리 수보다 화자가 많으면 같은 목소리가 다른 문장으로 겹친다)."""
    voices = voices or config.BABBLE["voices"]
    rng = random.Random(seed)
    by_voice = {v: [c for c in clips if c.voice == v] for v in voices}
    missing = [v for v, cs in by_voice.items() if not cs]
    if missing:
        raise ValueError(f"소음 클립이 없는 목소리: {missing}")
    order = voices[:]
    rng.shuffle(order)
    layers, used = [], []
    for k in range(talkers):
        voice = order[k % len(order)]
        sig, ids = build_talker(by_voice[voice], length, rng)
        layers.append(normalize_rms(sig))
        used.append({"talker": k, "voice": voice, "clip_ids": ids})
    babble = np.sum(layers, axis=0).astype(np.float32)
    return babble, {"talkers": used}


def snr_db(passage: np.ndarray, noise: np.ndarray) -> float:
    return 20 * math.log10(rms(passage) / rms(noise))


def mix(passage: np.ndarray, clips: list[Clip], talkers: int, snr: float, seed: int | None = None, voices: list[str] | None = None,
        lead_in_ms: float | None = None, tail_ms: float | None = None) -> tuple[np.ndarray, dict]:
    """지문 + 소음. 소음은 지문 앞뒤로 조금 더 길다. 반환: (섞은 신호, 기록용 정보)."""
    validate_babble({**config.BABBLE, "voices": voices or config.BABBLE["voices"], "talkers": talkers})
    lead = _silence(config.BABBLE_LEAD_IN_MS if lead_in_ms is None else lead_in_ms)
    tail = _silence(config.BABBLE_TAIL_MS if tail_ms is None else tail_ms)
    speech = normalize_rms(passage)  # 지문은 정규화한 뒤 앞뒤에 무음을 붙인다
    speech_full = np.concatenate([lead, speech, tail])
    babble, info = build_babble(clips, talkers, len(speech_full), voices, seed)
    babble = normalize_rms(babble)
    babble = babble * (rms(speech) / rms(babble)) * (10 ** (-snr / 20))  # 지문 RMS보다 snr dB 낮게
    out = speech_full + babble
    peak = float(np.max(np.abs(out))) if out.size else 0.0
    gain = 1.0
    if peak > config.PEAK_LIMIT:
        gain = config.PEAK_LIMIT / peak
        out = out * gain
    meta = {"talkers": talkers, "snr_db_target": snr, "snr_db_measured": snr_db(speech, babble), "seed": seed, "peak_gain": gain,
            "lead_in_ms": len(lead) * 1000 / config.SAMPLE_RATE, "loudness_method": config.LOUDNESS_METHOD, **info}
    return out.astype(np.float32), meta
