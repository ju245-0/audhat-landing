import json
from pathlib import Path

from activities.voice_reaction.config import SCRIPTS_PATH
from activities.voice_reaction.schema import ScriptUtterance

_REPO_ROOT = Path(__file__).resolve().parents[2]


def load_scripts(path: str | None = None) -> dict[str, list[ScriptUtterance]]:
    """대본을 읽는다. path가 없으면 지금 문제 세트의 대본 파일(일반 = data/voice_scripts.json, 시연 = demo_content/)."""
    if path is None:
        from core.integration import question_sets

        path = question_sets.DEMO_VOICE_SCRIPTS if question_sets.is_demo() else SCRIPTS_PATH
    with open(_REPO_ROOT / path, encoding="utf-8") as f:
        raw = json.load(f)

    scripts: dict[str, list[ScriptUtterance]] = {}
    for script_id, lines in raw.items():
        utterances = []
        prev_speaker = None
        for i, (speaker, text) in enumerate(lines):
            is_first = prev_speaker is None
            # 새 채점 설계(AUDHAT_채점표_설계안): 첫 발화는 화자가 "바뀐" 것이 아니므로 누르지 않아야 하는 발화(비전환 시행)다.
            # (이전에는 신호음 -> 첫 화자도 전환으로 보아 첫 발화에서도 반응을 받았다.)
            is_transition = (not is_first) and speaker != prev_speaker
            utterances.append(
                ScriptUtterance(
                    index=i,
                    speaker=speaker,
                    text=text,
                    prev_speaker=prev_speaker,
                    is_first=is_first,
                    is_transition=is_transition,
                )
            )
            prev_speaker = speaker
        scripts[script_id] = utterances
    return scripts
