"""새 하루 흐름(DailyFlowController + FlowHost) 테스트 공용 도우미(테스트 파일 아님)."""
import time

from PyQt5.QtWidgets import QApplication


class FakeSpeech:
    """공통 TTS 모듈(SpeechService) 대용. 말한 문장을 기록하고 바로 돌아온다. interrupt/resume 호출도 기록한다."""

    def __init__(self):
        self.spoken = []  # (음성 id 또는 None, 문장)
        self.events = []
        self.voices = {"system": "ko-KR-SunHiNeural", "dictation_sentence": "ko-KR-InJoonNeural", "recall_story": "ko-KR-InJoonNeural"}
        self.delay = 0.0

    def voice_for(self, role):
        return self.voices.get(role, self.voices["system"])

    def speak(self, text, role="system", voice=None):
        self.spoken.append((voice or self.voice_for(role), text))
        if self.delay:
            time.sleep(self.delay)

    def view(self, role="system"):
        return _View(self, self.voice_for(role))

    def voice_view(self, voice):
        return _View(self, voice)

    def interrupt(self):
        self.events.append("interrupt")

    def resume(self):
        self.events.append("resume")

    def play_file(self, path):
        self.spoken.append(("file", str(path)))

    @property
    def system_texts(self):
        return [t for v, t in self.spoken if v == self.voices["system"]]


class _View:
    def __init__(self, owner, voice):
        self.owner, self.voice = owner, voice

    def speak(self, text):
        self.owner.speak(text, voice=self.voice)


def wait_until(condition, timeout=5.0):
    end = time.time() + timeout
    app = QApplication.instance()
    while time.time() < end:
        app.processEvents()
        if condition():
            return True
        time.sleep(0.003)
    app.processEvents()
    return bool(condition())


def start_host(controller):
    """활동 시작 화면의 "시작하기"를 누르고, 안내문 음성이 끝나 활동이 시작될 때까지 기다린다."""
    host = controller._host
    host.start_screen.start_button.click()
    assert wait_until(lambda: host.phase not in ("start", "instruction")), "activity did not begin after the instruction"
    return host


def pass_block_end(controller, timeout=5.0):
    """블록 종료 화면에서 음성이 끝나기를 기다렸다가 계속하기를 누른다."""
    host = controller._host
    assert wait_until(lambda: host.phase == "block_end" and host.block_end_screen.continue_button.isEnabled(), timeout)
    host.block_end_screen.continue_button.click()


def finish_flow(controller, rating=4, evaluation="오늘 총평"):
    """마지막 활동의 흥미도 평가부터 오늘의 활동 평가, 결과 확인하기까지."""
    controller.participation_screen.submitted.emit(rating)
    controller.evaluation_screen.submitted.emit(evaluation)
    controller.results_ready_screen.confirmed.emit()


def login_and_start(controller, user="u1", choose=0):
    """로그인 -> 오늘의 활동(선호 선택)에서 활동 하나를 고르고 시작하기 -> 첫 활동의 시작 화면."""
    controller._on_login_succeeded(user)
    screen = controller.today_plan_screen
    assert controller.stack.currentWidget() is screen
    list(screen.preference_radios.values())[choose].setChecked(True)
    screen.start_button.click()
