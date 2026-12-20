from PyQt5.QtWidgets import QApplication

from ui.voice_reaction.voice_reaction_window import VoiceReactionWindow


class _FakeWorkerFactory:
    started = []


def test_session_starts_only_when_the_flow_host_calls_begin(monkeypatch):
    """시작 화면은 FlowHost가 맡는다: 창은 flow_begin() 전에는 워커를 만들지 않고, 여러 번 불러도 한 번만 시작한다."""
    app = QApplication.instance() or QApplication([])
    import ui.voice_reaction.voice_reaction_window as module

    started = []

    class Worker:
        def __init__(self, *args, **kwargs):
            self.kwargs = kwargs
            self.planned_problems = 2
            from PyQt5.QtCore import QObject, pyqtSignal

            class Signals(QObject):
                s = pyqtSignal()

            for name in ("cue_stage_started", "cue_playback_done", "beep_started", "problem_ended", "block_completed",
                         "problem_recorded", "session_completed"):
                setattr(self, name, type("S", (), {"connect": lambda self_, f: None})())

        def start(self):
            started.append(self)

    monkeypatch.setattr(module, "VoiceReactionSessionWorker", Worker)
    window = VoiceReactionWindow(tts=object(), block_count=2, problems_per_block=3)
    try:
        assert started == [] and window.worker is None
        window.flow_begin()
        window.flow_begin()
        assert len(started) == 1
        assert started[0].kwargs["blocks"] == 2 and started[0].kwargs["problems_per_block"] == 3
    finally:
        window.worker = None
        window.close()
        app.processEvents()
