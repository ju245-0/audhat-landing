"""지시키 누르기 구간 시각 수동 검수 도구.

review_sample.json의 표본마다
  - 파형 PNG: 지시별 onset(초록)/predicate_onset(파랑)/offset(빨강) 세로선
  - 클릭음 wav: 원음 위에 각 시점에 짧은 클릭(onset 1200 Hz, predicate 800 Hz, offset 400 Hz)을 얹은 음원
을 data/cheonggi_baekgi/probe/review/ 에 만든다. 클릭이 해당 소리 경계와 ±50 ms 안에서 겹치는지 듣고 확인한다.

실행: python scripts/cheonggi_baekgi_review_tool.py [review_sample.json]
"""
import json
import sys
import wave
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = REPO_ROOT / "data" / "cheonggi_baekgi"
OUT_DIR = DATA_DIR / "probe" / "review"
CLICK_MS = 12
MARKERS = (("onset_ms", "#2E8B57", 1200, "onset"), ("predicate_onset_ms", "#2F5FA7", 800, "predicate"), ("offset_ms", "#C0392B", 400, "offset"))


def read_wav(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as wav_file:
        rate = wav_file.getframerate()
        samples = np.frombuffer(wav_file.readframes(wav_file.getnframes()), dtype="<i2").astype(np.float32) / 32768
    return samples, rate


def write_wav(path: Path, samples: np.ndarray, rate: int) -> None:
    with wave.open(str(path), "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(rate)
        wav_file.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())


def click(rate: int, hz: int) -> np.ndarray:
    t = np.arange(int(rate * CLICK_MS / 1000)) / rate
    return (0.8 * np.sin(2 * np.pi * hz * t) * np.hanning(len(t))).astype(np.float32)


def render(entry: dict) -> tuple[Path, Path]:
    samples, rate = read_wav(DATA_DIR / "audio" / entry["audio_file"])
    stem = Path(entry["audio_file"]).stem
    times = np.arange(len(samples)) / rate

    figure, axis = plt.subplots(figsize=(14, 3.4))
    axis.plot(times, samples, color="#888888", linewidth=0.4)
    for number, clause in enumerate(entry["clauses"], start=1):
        for field, color, _hz, label in MARKERS:
            axis.axvline(clause[field] / 1000, color=color, linewidth=1.2)
            axis.text(clause[field] / 1000, 0.92, f"{number}{label[0]}", color=color, fontsize=7, va="top")
    axis.set_xlabel("seconds (green=onset, blue=predicate, red=offset; number=clause)")
    axis.set_title(f"{entry['item']}  [{stem}]")
    axis.set_ylim(-1, 1)
    figure.tight_layout()
    png_path = OUT_DIR / f"{stem}.png"
    figure.savefig(png_path, dpi=110)
    plt.close(figure)

    mixed = samples.copy()
    for clause in entry["clauses"]:
        for field, _color, hz, _label in MARKERS:
            start = int(clause[field] / 1000 * rate)
            burst = click(rate, hz)
            mixed[start:start + len(burst)] += burst[: max(0, len(mixed) - start)]
    wav_path = OUT_DIR / f"{stem}_clicks.wav"
    write_wav(wav_path, mixed, rate)
    return png_path, wav_path


def main() -> None:
    sample_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DATA_DIR / "probe" / "review_sample.json"
    entries = json.loads(sample_path.read_text(encoding="utf-8"))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for entry in entries:
        png_path, wav_path = render(entry)
        print(f"{entry['item']:<16} {png_path.name}  {wav_path.name}")
    print(f"{len(entries)} items -> {OUT_DIR}")


if __name__ == "__main__":
    main()
