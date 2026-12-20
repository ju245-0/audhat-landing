"""새 활동 3개의 음성 클립을 미리 만든다(인터넷이 되는 곳에서 한 번 실행). 이미 있는 클립은 다시 만들지 않는다.

    python scripts/prebuild_new_activity_audio.py

만들어진 파일은 data/<활동>/audio/ 에 저장되어, 이후에는 인터넷 없이도 활동이 실행된다.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from activities.clip_store import ClipStore  # noqa: E402
from activities.cheongbaek_flags import config as cb_config, items as cb_items  # noqa: E402
from activities.cheongbaek_flags.session import clip_id as cb_clip_id  # noqa: E402
from activities.listening_in_noise import audio as lin_audio, config as lin_config, scoring as lin_scoring  # noqa: E402
from activities.shape_direction_switch.session import ShapeSwitchSession  # noqa: E402


def main() -> int:
    total = failed = 0

    def run(label: str, store: ClipStore, specs: dict) -> None:
        nonlocal total, failed
        for clip_id, (text, voice) in specs.items():
            total += 1
            try:
                store.ensure(clip_id, text, voice)
            except Exception as error:  # noqa: BLE001
                failed += 1
                print(f"[실패] {label} {clip_id}: {error}")
        print(f"[{label}] {len(specs)}개 확인")

    cb_specs = {}
    for item in cb_items.all_items() + cb_items.practice_items():
        cb_specs[cb_clip_id(item)] = (item.text, cb_config.INSTRUCTION_VOICE)
    run("청기백기", ClipStore(ROOT / "data" / "cheongbaek_flags" / "audio"), cb_specs)

    session = ShapeSwitchSession(1, 1, {"prep_s": 0.1, "cue_interval": "fixed4", "iti_s": 0.1}, seed=1, practice=False)
    run("모양 방향 바꾸기", ClipStore(ROOT / "data" / "shape_direction_switch" / "audio"), session.clip_specs())

    store = ClipStore(lin_audio.AUDIO_DIR)
    run("소음 속 듣기(소음 문장)", store, lin_audio.babble_specs())
    stories, _questions = lin_scoring.load_bank()
    run("소음 속 듣기(샘플 지문)", store, {lin_audio.passage_clip_id(s.difficulty_metadata.get("tts_text", s.text)): (s.difficulty_metadata.get("tts_text", s.text), lin_config.PASSAGE_VOICE) for s in stories})
    print(f"합계 {total}개, 실패 {failed}개")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
