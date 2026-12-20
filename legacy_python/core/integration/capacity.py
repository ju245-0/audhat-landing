"""활동별 "출제 가능한 문제 수"(문제은행 크기). 설정한 문제 수가 이보다 많으면 시작 전에 경고하고 가능한 만큼만 출제한다.

문제 1개의 단위: 받아 말하기 = 문장 1개, 기억하고 답변하기 = 지문 1개(+질문 2개), 노래 속 단어 찾기 = 노래 1곡(+사후 보고),
목소리 반응하기 = 대본 1개, 지시키 누르기 = 문항 풀에서 균형 있게 뽑는 문항(사실상 제한 없음 -> None).
"""
from __future__ import annotations


def activity_capacity(activity_id: str, *, demo_mode: bool = False) -> int | None:
    try:
        if activity_id == "dictation":
            from activities.dictation.question_bank import load_question_bank

            return len(load_question_bank())
        if activity_id == "recall_answer":
            from activities.recall_answer.question_bank import load_question_bank

            return len(load_question_bank().stories)
        if activity_id == "song_word":
            from activities.song_word.pack import load_playlist
            from core.integration import question_sets
            from core.scoring.engine import load_config

            root = question_sets.DEMO_SONG_WORD_PACK_ROOT if demo_mode else None
            if demo_mode and not root.is_dir():
                return 0
            return len(load_playlist(load_config(), root))
        if activity_id == "voice_response":
            from activities.voice_reaction.manifest import load_manifest
            from activities.voice_reaction.scripts_loader import load_scripts
            from ui.voice_reaction.session_worker import available_script_ids

            return len(available_script_ids(load_scripts(), load_manifest()))
    except Exception:  # noqa: BLE001 - 문제은행을 못 읽어도 설정 화면은 열려야 한다(실행할 때 해당 활동이 오류를 알린다)
        return None
    return None


def shortfall_message(display_name: str, requested: int, capacity: int | None) -> str | None:
    if capacity is None or requested <= capacity:
        return None
    return f"{display_name}: 문제은행에 {capacity}개뿐이라 요청한 {requested}문제 중 {capacity}문제만 출제됩니다."
