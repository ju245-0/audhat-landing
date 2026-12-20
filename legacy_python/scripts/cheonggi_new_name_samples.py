"""지시키 누르기 새 키 이름(세모/네모) 지시 샘플을 먼저 만든다(전체 재생성 전에 사용자가 두 이름이 잘 구분되는지 듣고 확인). 출력: content/samples_audio/cheonggi_new_names/"""
import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from activities.cheonggi_baekgi.items import parse_dsl  # noqa: E402
from activities.cheonggi_baekgi.tts_build import build_item  # noqa: E402

OUT = ROOT / "content" / "samples_audio" / "cheonggi_new_names"
DSLS = ["F2,~J1,J1", "J2,~F1", "F1,J1", "~F1,J3", "F3,J2", "J1,F2,~J1"]


async def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    lines = ["# 지시키 누르기 새 키 이름 샘플(세모 = 패드 5, 네모 = 패드 2)", "", "| 파일 | 문장 | 길이(ms) |", "|---|---|---|"]
    for dsl in DSLS:
        entry = await build_item(parse_dsl(dsl), OUT)
        lines.append(f"| {entry['audio_file']} | {entry['text']} | {entry['duration_ms']:.0f} |")
        print(entry["audio_file"], entry["text"], entry["duration_ms"])
    (OUT / "README.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


asyncio.run(main())
