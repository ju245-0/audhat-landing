"""문제 세트 전환: 일반(기존 문제은행) / 시연(시연 전용 문제은행).

시연 모드에 들어가면 하루 흐름이 set_current(DEMO)를 부르고, 나오면 NORMAL로 되돌린다. 문제은행·대본·음원을 읽는 각 활동의 로더가
이 모듈의 current()를 보고 경로를 고른다. 시연용 파일은 기존 문제 파일과 섞이지 않게 프로젝트의 demo_content/ 아래 따로 둔다
(data/question_bank.d 같은 자동 합침 폴더에 넣지 않는다). 일반 모드와 테스트 모드(0000)는 항상 NORMAL이라 기존 문제만 나온다.
"""
from __future__ import annotations

from pathlib import Path

NORMAL = "normal"
DEMO = "demo"

REPO_ROOT = Path(__file__).resolve().parents[2]
DEMO_ROOT = REPO_ROOT / "demo_content"
DEMO_DICTATION_BANK = DEMO_ROOT / "dictation" / "question_bank.json"
DEMO_RECALL_BANK = DEMO_ROOT / "recall_answer" / "question_bank.json"
DEMO_VOICE_SCRIPTS = "demo_content/voice_reaction/voice_scripts.json"   # 저장소 루트 기준 상대 경로(목소리 반응하기 로더 규칙)
DEMO_VOICE_MANIFEST = "demo_content/voice_reaction/manifest.json"
DEMO_CHEONGGI_MANIFEST = DEMO_ROOT / "cheonggi_baekgi" / "manifest.json"    # 지시키 누르기 예제 문제(기존 manifest와 같은 형식, 기존 풀에 없는 문제만)
DEMO_CHEONGGI_AUDIO_DIR = DEMO_ROOT / "cheonggi_baekgi" / "audio"
DEMO_SONG_WORD_PACK_ROOT = DEMO_ROOT / "song_word"
DEMO_SPEECH_INDEX = DEMO_ROOT / "speech_index.json"                     # (음성, 문장) -> 미리 만든 음원 파일(받아 말하기 문장, 기억하고 답변하기 지문·질문)

_current = NORMAL


def set_current(name: str) -> None:
    global _current
    if name not in (NORMAL, DEMO):
        raise ValueError(f"unknown question set: {name!r}")
    _current = name


def current() -> str:
    return _current


def is_demo() -> bool:
    return _current == DEMO
