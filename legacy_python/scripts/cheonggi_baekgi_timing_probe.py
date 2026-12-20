"""지시키 누르기 M4a: 구간 시각 추출 방식 probe. edge-tts 어절 경계(WordBoundary), prefix 방식,
오디오 에너지 기반 측정을 샘플 문장으로 비교한다. 결과는 콘솔과 data/cheonggi_baekgi/probe/timing_probe.json.

실행: python scripts/cheonggi_baekgi_timing_probe.py [문장 수=10]
"""
import asyncio
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

import edge_tts  # noqa: E402

from activities.cheonggi_baekgi import config  # noqa: E402
from activities.cheonggi_baekgi.items import enumerate_pool, stratified_subset, tts_sentence  # noqa: E402
from activities.voice_reaction.tts_prerender import _find_ffmpeg  # noqa: E402

SAMPLE_RATE = 24000
FRAME_MS = 5


async def synth(text: str, boundary: str = "WordBoundary") -> tuple[bytes, list[dict]]:
    communicate = edge_tts.Communicate(text, config.TTS_VOICE, rate=config.TTS_RATE, pitch=config.TTS_PITCH, boundary=boundary)
    audio, events = bytearray(), []
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            audio.extend(chunk["data"])
        elif chunk["type"] in ("WordBoundary", "SentenceBoundary"):
            events.append({"offset_ms": chunk["offset"] / 10000, "duration_ms": chunk["duration"] / 10000, "text": chunk["text"]})
    return bytes(audio), events


def decode(mp3: bytes) -> np.ndarray:
    raw = subprocess.run(
        [_find_ffmpeg("ffmpeg"), "-v", "error", "-i", "pipe:0", "-f", "f32le", "-ac", "1", "-ar", str(SAMPLE_RATE), "-"],
        input=mp3, check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32)


def speech_segments(samples: np.ndarray, min_pause_ms: float = 60, threshold_db: float = -38) -> list[tuple[float, float]]:
    """에너지 기반 발화 구간(ms). 피크 대비 threshold_db 이상인 프레임을 발화로 보고 min_pause_ms 미만 간격은 잇는다."""
    frame = int(SAMPLE_RATE * FRAME_MS / 1000)
    n = len(samples) // frame
    rms = np.sqrt(np.mean(samples[: n * frame].reshape(n, frame) ** 2, axis=1))
    peak = rms.max() if n else 0
    active = rms > peak * 10 ** (threshold_db / 20) if peak > 0 else np.zeros(n, dtype=bool)
    segments, start = [], None
    for i, on in enumerate(active):
        if on and start is None:
            start = i
        if not on and start is not None:
            segments.append([start * FRAME_MS, i * FRAME_MS])
            start = None
    if start is not None:
        segments.append([start * FRAME_MS, n * FRAME_MS])
    merged = []
    for seg in segments:
        if merged and seg[0] - merged[-1][1] < min_pause_ms:
            merged[-1][1] = seg[1]
        else:
            merged.append(seg)
    return [(a, b) for a, b in merged]


def clause_words(sentence: str) -> list[list[str]]:
    """어절 단위로 나누고 쉼표/마침표로 끝나는 어절에서 지시(clause)를 닫는다."""
    clauses, current = [], []
    for word in sentence.split():
        current.append(word)
        if word.endswith(",") or word.endswith("."):
            clauses.append(current)
            current = []
    return clauses


def boundary_timing(sentence: str, events: list[dict]) -> list[dict]:
    """WordBoundary 이벤트(어절)로 지시별 onset/offset/predicate_onset(ms, 음성 파일 시작 기준)."""
    words = [e for e in events if e["text"]]
    result, index = [], 0
    for clause in clause_words(sentence):
        chunk = words[index: index + len(clause)]
        index += len(clause)
        predicate_index = next(i for i, w in enumerate(clause) if w.startswith("누르"))
        result.append(
            {
                "onset_ms": chunk[0]["offset_ms"],
                "offset_ms": chunk[-1]["offset_ms"] + chunk[-1]["duration_ms"],
                "predicate_onset_ms": chunk[predicate_index]["offset_ms"],
            }
        )
    return result


async def prefix_timing(sentence: str) -> list[dict]:
    """prefix 방식: 지시 k까지의 접두 문장을 따로 합성해 그 발화 끝(= 지시 k의 offset)과, 술어 직전까지의
    접두 문장 끝(= predicate_onset 근사)을 구한다. onset_k는 직전 지시 offset 이후 첫 발화 시작으로 근사."""
    clauses = clause_words(sentence)
    result = []
    for k, clause in enumerate(clauses):
        before = " ".join(" ".join(c) for c in clauses[:k])
        upto = (before + " " + " ".join(clause)).strip()
        predicate_index = next(i for i, w in enumerate(clause) if w.startswith("누르"))
        pre_pred = (before + " " + " ".join(clause[:predicate_index])).strip()
        mp3, _ = await synth(upto, "SentenceBoundary")
        segs = speech_segments(decode(mp3))
        offset = segs[-1][1]
        mp3_p, _ = await synth(pre_pred, "SentenceBoundary")
        pred_segs = speech_segments(decode(mp3_p))
        result.append({"offset_ms": offset, "predicate_onset_ms": pred_segs[-1][1]})
    return result


def energy_timing(sentence: str, samples: np.ndarray) -> list[dict] | None:
    """전체 음성의 에너지 구간(쉼표 휴지로 나뉨)에서 지시별 onset/offset을 직접 측정한다."""
    segments = speech_segments(samples)
    clauses = clause_words(sentence)
    if len(segments) != len(clauses):
        return None
    return [{"onset_ms": a, "offset_ms": b} for a, b in segments]


async def main(count: int) -> None:
    pool = stratified_subset(count * 3, seed=11, pool=enumerate_pool())[::3][:count]
    rows = []
    for item in pool:
        sentence = tts_sentence(item)
        mp3, events = await synth(sentence)
        samples = decode(mp3)
        wb = boundary_timing(sentence, events)
        pf = await prefix_timing(sentence)
        en = energy_timing(sentence, samples)
        row = {"dsl": item.dsl, "sentence": sentence, "duration_ms": len(samples) / SAMPLE_RATE * 1000,
               "word_boundary": wb, "prefix": pf, "energy": en}
        if en:
            row["diff_wb_vs_energy_ms"] = [
                {"onset": w["onset_ms"] - e["onset_ms"], "offset": w["offset_ms"] - e["offset_ms"]} for w, e in zip(wb, en)
            ]
        row["diff_wb_vs_prefix_ms"] = [
            {"offset": w["offset_ms"] - p["offset_ms"], "predicate_onset": w["predicate_onset_ms"] - p["predicate_onset_ms"]}
            for w, p in zip(wb, pf)
        ]
        rows.append(row)
        print(item.dsl, sentence)
        print("  WB vs prefix :", [(round(d["offset"]), round(d["predicate_onset"])) for d in row["diff_wb_vs_prefix_ms"]])
        if en:
            print("  WB vs energy :", [(round(d["onset"]), round(d["offset"])) for d in row["diff_wb_vs_energy_ms"]])
        else:
            print("  energy segmentation did not match clause count:", speech_segments(samples))
    out = REPO_ROOT / "data" / "cheonggi_baekgi" / "probe"
    out.mkdir(parents=True, exist_ok=True)
    (out / "timing_probe.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    print("saved", out / "timing_probe.json")


if __name__ == "__main__":
    asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 10))
