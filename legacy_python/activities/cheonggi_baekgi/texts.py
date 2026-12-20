import json
from pathlib import Path

TEXTS_PATH = Path(__file__).with_name("texts.json")


def load_texts(path: Path = TEXTS_PATH) -> dict:
    texts = json.loads(path.read_text(encoding="utf-8"))
    required = {"intro_sentences", "practice_input_label", "practice_target_label", "complete_voice", "start_title", "start_button",
                "result_title"}  # 연습 안내·본 활동 안내·"창을 클릭" 문구는 더 이상 없다
    missing = required - set(texts)
    if missing:
        raise ValueError(f"texts.json is missing keys: {sorted(missing)}")
    if not texts["intro_sentences"]:
        raise ValueError("intro_sentences must not be empty")
    return texts
