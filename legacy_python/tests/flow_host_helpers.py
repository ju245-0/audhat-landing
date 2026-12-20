"""FlowHost 테스트용 가짜 러너(테스트 파일 아님)."""
from PyQt5.QtWidgets import QPushButton, QVBoxLayout, QWidget

from core.integration.contracts import ActivityPlan
from core.integration.manifests import build_manifest
from core.integration.runner import ActivityRunner
from flow_helpers import FakeSpeech
from ui.flow.activity_host import FlowHost


class FakeRunner(ActivityRunner):
    def __init__(self, activity_id="dictation", blocks=3, shows_dot=False):
        plan = ActivityPlan(activity_id, "DAY", "u", 1, blocks, 2)
        super().__init__(plan)
        self._widget = QWidget()
        box = QVBoxLayout(self._widget)
        self.button = QPushButton("버튼", self._widget)
        box.addWidget(self.button)
        self.shows_input_dot = shows_dot
        self.begin_calls = 0
        self.continue_calls = 0
        self.pauses = 0
        self.resumes = 0
        self.skips = 0
        self.planned_items = blocks * 2

    def widget(self):
        return self._widget

    def _do_start(self):
        pass

    def begin(self):
        self.begin_calls += 1

    def continue_after_block(self):
        self.continue_calls += 1

    def pause(self):
        self.pauses += 1

    def resume(self):
        self.resumes += 1

    def skip_item(self):
        self.skips += 1


def make_host(activity_id="dictation", blocks=3, next_name="지시키 누르기", shows_dot=False, speech=None):
    runner = FakeRunner(activity_id, blocks, shows_dot)
    speech = speech or FakeSpeech()
    host = FlowHost(runner, build_manifest(activity_id) if activity_id != "song_word" else __import__(
        "core.integration.manifests", fromlist=["song_word_manifest"]).song_word_manifest(True),
        speech, next_activity_name=next_name)
    return host, runner, speech
