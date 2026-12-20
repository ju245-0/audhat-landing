"""구어체 표현이 TTS로 어떻게 들리는지 확인하는 샘플 몇 개만 만든다(전체 음원은 사용자 검토 뒤에 만든다).

  python scripts/make_tts_samples.py
출력: content/samples_audio/*.mp3 + README.md(어떤 파일이 어떤 문장인지). 네트워크(edge-tts)가 필요하다.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from activities.listening_in_noise import config  # noqa: E402
from speech.service import default_service  # noqa: E402

OUT = ROOT / "content" / "samples_audio"
COLL = json.loads((ROOT / "content" / "listening_in_noise_v2" / "passages.json").read_text(encoding="utf-8"))
full = next(s for s in COLL["stories"] if s["story_id"] == "LIN2-delivery-2")
SAMPLES = [
    ("s01_cue_wait", "아, 잠시만요. 물건이 많아서 4시쯤 도착할 것 같아요.", "'아, 잠시만요.' 변경 단서"),
    ("s02_cue_no", "아니다, 잠깐만요. 제가 잘못 말씀드렸어요. 장소는 미술관으로 바꿔야겠어요.", "'아니다, 잠깐만요.' 변경 단서"),
    ("s03_cue_sorry", "아, 죄송해요. 제가 잘못 말씀드렸어요. 공사 때문에 4층으로 옮겼어요.", "'아, 죄송해요.' 변경 단서"),
    ("s04_car_hyphen", "갈아타기 편한 3-2칸에서 내리세요.", "칸 번호를 하이픈으로 쓴 문장(TTS가 어떻게 읽는지 확인)"),
    ("s05_car_ui", "갈아타기 편한 3의 2칸에서 내리세요.", "같은 문장을 '3의 2칸'으로 바꾼 것(지문 파일의 tts_text 방식)"),
    ("s06_announce_fix", "죄송합니다. 정정해 드리겠습니다. 칸 번호가 바뀌었습니다. 8의 3칸에서 내리세요.", "안내 방송 말투의 정정"),
    ("s07_full_passage", full["difficulty_metadata"]["tts_text"], "구어체 지문 1개 전체(" + full["story_id"] + ")"),
]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    service = default_service()
    lines = ["# TTS 샘플 (구어체 표현 확인용)", "", f"목소리: {config.PASSAGE_VOICE}. 전체 음원은 검토 후에 만듭니다.", "", "| 파일 | 문장 | 확인할 것 |", "|---|---|---|"]
    for name, text, note in SAMPLES:
        path = OUT / f"{name}.mp3"
        service.synthesize_to_file(text, config.PASSAGE_VOICE, str(path))
        lines.append(f"| {name}.mp3 | {text} | {note} |")
        print("made", path.name, path.stat().st_size)
    (OUT / "README.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
