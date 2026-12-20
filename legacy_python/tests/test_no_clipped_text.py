"""안내·지시 글자가 잘리지 않는다: 작은 창(800x600, 480x640)과 큰 글자(화면 배율 150%에 해당)에서 모든 안내 화면을 훑어 확인한다."""
import sys
from pathlib import Path

from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QApplication, QLabel, QStackedWidget

sys.path.insert(0, str(Path(__file__).parent))

_APP = QApplication.instance() or QApplication([])


def clipped(label):
    text = label.text()
    if not text or not label.isVisibleTo(label.window()) or label.pixmap() is not None:
        return None
    fm = label.fontMetrics()
    if label.wordWrap():
        need = fm.boundingRect(0, 0, max(label.width(), 1), 10000, Qt.TextWordWrap | int(label.alignment()), text).height()
        return f"wrap h={label.height()} need={need}" if label.height() < need - 1 else None
    if label.width() < max(fm.horizontalAdvance(line) for line in text.split("\n")) - 1:
        return f"nowrap width {label.width()}"
    return None


def sweep(window, sizes=((480, 640), (800, 600))):
    problems = []
    for width, height in sizes:
        window.resize(width, height)
        window.show()
        _APP.processEvents()
        for stack in window.findChildren(QStackedWidget):
            for index in range(stack.count()):
                stack.setCurrentIndex(index)
                _APP.processEvents()
                _APP.processEvents()
                for label in window.findChildren(QLabel):
                    message = clipped(label)
                    if message:
                        problems.append((f"{width}x{height}", index, label.text()[:30], message))
    return problems


def _with_big_font(callback):
    original = QApplication.font()
    big = QApplication.font()
    big.setPointSizeF(original.pointSizeF() * 1.5)
    QApplication.setFont(big)
    try:
        return callback()
    finally:
        QApplication.setFont(original)


def test_flow_and_activity_screens_are_not_clipped_with_large_fonts(tmp_path):
    from cheonggi_baekgi_helpers import make_window
    from activities.recall_answer.question_bank import load_question_bank
    from activities.song_word.pack import load_pack
    from core.integration.instructions import instruction_for
    from core.scoring.engine import load_config
    from ui.daily_flow.screen_login import LoginScreen
    from ui.dictation_user_window import DictationUserWindow
    from ui.flow.screens import (ActivityStartScreen, BlockEndScreen, DailyEvaluationScreen, InstructionScreen,
                                 ParticipationScreen, ResultsReadyScreen)
    from ui.recall_answer.recall_answer_window import RecallAnswerWindow
    from ui.song_word.song_word_window import SongWordWindow
    from ui.voice_reaction.voice_reaction_window import VoiceReactionWindow

    class TTS:
        def speak(self, text):
            pass

    def run():
        start = ActivityStartScreen()
        start.configure("dictation", "기억하고 답변하기", 3, 400, show_counselor_link=True)
        windows = {"start": start}
        for activity_id, name in (("dictation", "받아 말하기"), ("recall_answer", "기억하고 답변하기"), ("cheonggi_baekgi", "지시키 누르기"),
                                  ("voice_response", "목소리 반응하기"), ("song_word", "노래 속 단어 찾기")):
            screen = InstructionScreen()
            screen.configure(name, instruction_for(activity_id))
            windows[f"instruction_{activity_id}"] = screen
        block = BlockEndScreen()
        block.configure(2, 3)
        interest = ParticipationScreen()
        interest.configure("목소리 반응하기")
        windows.update({"block": block, "interest": interest, "evaluation": DailyEvaluationScreen(),
                        "results_ready": ResultsReadyScreen(), "login": LoginScreen(),
                        "cheonggi": make_window(tmp_path)[0],
                        "dictation": DictationUserWindow(tts=TTS(), stt=object(), user_id="clip", session_id="C"),
                        "recall": RecallAnswerWindow("u", "S", 1, tts=TTS(), sessions_dir=tmp_path / "s",
                                                     question_bank=load_question_bank()),
                        "voice": VoiceReactionWindow(tts=None),
                        "song": SongWordWindow(load_pack("dev_rabbit_play", load_config()))})
        found = {}
        for name, window in windows.items():
            try:
                found[name] = sweep(window)
            finally:
                window.close()
        return found

    problems = _with_big_font(run)
    assert problems == {name: [] for name in problems}, problems
