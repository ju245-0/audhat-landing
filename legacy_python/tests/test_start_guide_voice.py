"""활동 안내문(2-2): 화면에 글자로 보이는 문장과 음성으로 읽는 문장이 같고, 음성이 실패해도 활동이 멈추지 않는다."""
import sys
from pathlib import Path

from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from flow_helpers import FakeSpeech, wait_until  # noqa: E402
from flow_host_helpers import FakeRunner, make_host  # noqa: E402

from core.integration.instructions import instruction_for  # noqa: E402
from core.integration.manifests import build_manifest  # noqa: E402

_APP = QApplication.instance() or QApplication([])
ACTIVITIES = ("dictation", "recall_answer", "cheonggi_baekgi", "voice_response", "song_word")


def test_every_activity_has_an_instruction_text():
    for activity_id in ACTIVITIES:
        assert instruction_for(activity_id).strip(), activity_id


def test_cheonggi_instruction_has_the_intro_sentences_but_no_practice_notice():
    from activities.cheonggi_baekgi.texts import load_texts

    texts = load_texts()
    text = instruction_for("cheonggi_baekgi")
    for sentence in texts["intro_sentences"]:
        assert sentence in text
    assert "연습" not in text and "Enter" in text and "practice_notice" not in texts


def test_instruction_is_shown_as_text_and_spoken_with_the_system_voice_before_the_activity_starts():
    for activity_id in ACTIVITIES:
        host, runner, speech = make_host(activity_id)
        try:
            host.start_screen.start_button.click()
            assert host.stack.currentWidget() is host.instruction_screen
            assert host.instruction_screen.text_label.text() == instruction_for(activity_id)  # 화면 글자
            assert wait_until(lambda: host.phase == "activity")
            assert speech.system_texts[0] == instruction_for(activity_id)  # 같은 문장을 시스템 음성으로
            assert runner.begin_calls == 1
        finally:
            host.shutdown()


def test_a_failing_voice_does_not_stop_the_activity_from_starting():
    host, runner, speech = make_host("dictation")

    def broken(text, role="system", voice=None):
        raise RuntimeError("tts down")

    speech.speak = broken
    try:
        host.start_screen.start_button.click()
        assert wait_until(lambda: host.phase == "activity") and runner.begin_calls == 1
    finally:
        host.shutdown()


def test_start_screen_is_silent():
    host, runner, speech = make_host("recall_answer")
    try:
        assert speech.spoken == [] and host.phase == "start"  # 시작 화면에서는 음성을 재생하지 않는다
    finally:
        host.shutdown()


def test_voice_reaction_instruction_is_the_new_sentence_managed_in_one_place():
    from activities.voice_reaction.config import CUE_TEXT, GUIDE_TEXT

    expected = ("먼저 목표 목소리를 들려드려요. 대화를 듣다가 목소리가 바뀔 때, 목표 목소리로 바뀌면 O, 다른 목소리로 바뀌면 X를 누르세요. "
                "목소리가 바뀌지 않으면 아무것도 누르지 마세요.")
    assert GUIDE_TEXT == expected and instruction_for("voice_response") == expected  # 한 곳(config.GUIDE_TEXT)에서 온다
    assert CUE_TEXT == "이번엔 내 목소리를 맞추면 돼"  # 문제마다 기준 화자 음성으로 나오는 문장은 그대로
    host, runner, speech = make_host("voice_response")
    try:
        host.start_screen.start_button.click()
        assert host.instruction_screen.text_label.text() == expected  # 화면 글자
        assert wait_until(lambda: host.phase == "activity") and speech.system_texts[0] == expected  # 시스템 음성
    finally:
        host.shutdown()


def test_the_prerendered_guide_audio_files_are_not_used_anywhere_at_runtime():
    import pathlib
    import re

    root = pathlib.Path(__file__).resolve().parents[1]
    hits = []
    for folder in ("activities", "ui", "core", "speech"):
        for path in (root / folder).rglob("*.py"):
            text = path.read_text(encoding="utf-8")
            if "voice_line(\"guide\"" in text or "voice_line('guide'" in text or "guide_ko-KR" in text:
                hits.append(path.relative_to(root).as_posix())
    assert hits == []  # 재생하는 코드가 없다(파일은 지우지 않고 남겨 둔다)
