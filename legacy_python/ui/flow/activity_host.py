"""활동 1개를 감싸는 공통 화면 흐름(FlowHost).

  시작 화면(음성 없음) -> [시작하기] -> 안내문(글자 + 같은 문장을 시스템 음성으로) -> 활동 본체
  -> (블록이 끝날 때마다) 블록 종료 화면(체크, "M / N", 계속하기; 보상 메시지는 음성으로만)
  -> 활동의 마지막 블록이 끝나면 보상 메시지 대신 활동 종료 안내만 음성으로 재생

활동 5개가 모두 같은 훅(ActivityRunner.begin / continue_after_block / pause / resume / skip_item과
block_completed / item_recorded 신호)으로 이 호스트에 연결되므로, 화면 전환·음성·입력 표시는 활동마다 따로 구현하지 않는다.
점수·정답 여부는 어느 화면에도 나오지 않는다.
"""
from __future__ import annotations

import threading

from PyQt5.QtCore import QEvent, QObject, Qt, QTimer, pyqtSignal
from PyQt5.QtWidgets import QAbstractButton, QApplication, QStackedWidget, QVBoxLayout, QWidget

from core.flow.rewards import RewardPicker, activity_end_message
from core.integration.instructions import instruction_for
from core.integration.korean import to_spoken
from ui.flow.input_dot import InputDot
from ui.flow.key_gate import GlobalKeyFilter
from ui.flow.screens import ActivityStartScreen, BlockEndScreen, InstructionScreen


class _ButtonClickWatcher(QObject):
    """활동 위젯 안의 버튼을 눌렀을 때 콜백(입력 표시용)."""

    def __init__(self, scope: QWidget, callback, parent=None):
        super().__init__(parent)
        self._scope = scope
        self._callback = callback
        self.enabled = False

    def eventFilter(self, obj, event) -> bool:  # noqa: N802
        if (self.enabled and event.type() == QEvent.MouseButtonRelease and isinstance(obj, QAbstractButton)
                and obj.isEnabled() and (obj is self._scope or self._scope.isAncestorOf(obj))):
            self._callback()
        return False


class FlowHost(QWidget):
    started = pyqtSignal()
    item_recorded = pyqtSignal(dict)
    block_ended = pyqtSignal(int, int)
    counselor_requested = pyqtSignal()
    _speech_done = pyqtSignal(int)

    def __init__(self, runner, manifest, speech, *, next_activity_name: str | None = None, reward_picker: RewardPicker | None = None,
                 show_counselor_link: bool = False, instruction_text: str | None = None, parent=None):
        super().__init__(parent)
        self.runner = runner
        self.manifest = manifest
        self.speech = speech
        self.next_activity_name = next_activity_name
        self.reward_picker = reward_picker or RewardPicker()
        self.instruction_text = instruction_for(manifest.activity_id) if instruction_text is None else instruction_text
        self.paused = False
        self.phase = "start"  # start | instruction | activity | block_end | done
        self.spoken: list[str] = []  # 이 호스트가 시스템 음성으로 말한 문장(점검·테스트용)
        self._speech_token = 0
        self._pending_speech: tuple[str, object] | None = None  # (문장, 끝난 뒤 할 일) - 일시정지로 끊기면 다시 읽는다
        self._block_end_voice_done = True
        self._last_block = False

        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        self.stack = QStackedWidget()
        layout.addWidget(self.stack)
        self.start_screen = ActivityStartScreen()
        self.instruction_screen = InstructionScreen()
        self.block_end_screen = BlockEndScreen()
        self.activity_widget = runner.widget()
        for page in (self.start_screen, self.instruction_screen, self.activity_widget, self.block_end_screen):
            self.stack.addWidget(page)

        spec = manifest.block_spec
        blocks = runner.plan.block_count
        seconds = (spec.est_block_seconds * blocks) if spec.est_block_seconds else spec.est_session_seconds
        device_text, numlock = self._device_notice(manifest.activity_id)
        self.start_screen.configure(manifest.activity_id, manifest.display_name, blocks, seconds, show_counselor_link, device_text, numlock)
        self.instruction_screen.configure(manifest.display_name, self.instruction_text)
        self.stack.setCurrentWidget(self.start_screen)

        self.input_dot = InputDot(self)
        self._key_watcher = GlobalKeyFilter(self._on_any_key, receiver=self.activity_widget, parent=self)
        self._button_watcher = _ButtonClickWatcher(self.activity_widget, self.input_dot.flash, self)

        self.start_screen.start_clicked.connect(self._on_start_clicked)
        self.start_screen.counselor_clicked.connect(self.counselor_requested.emit)
        self.block_end_screen.continue_clicked.connect(self._on_continue_clicked)
        self._speech_done.connect(self._on_speech_done)
        runner.block_completed.connect(self._on_block_completed)
        runner.item_recorded.connect(self.item_recorded.emit)

    @staticmethod
    def _device_notice(activity_id: str) -> tuple[str, str]:
        """시작 화면의 입력 장치 안내와, 패드 활동에서 Num Lock이 꺼져 있을 때의 경고(기록에도 남긴다)."""
        import logging

        from core import keypad
        from core.integration import config as integration_config

        text = integration_config.INPUT_DEVICE_TEXT.get(activity_id, "")
        kind = integration_config.PAD_ACTIVITY_KIND.get(activity_id)
        warning = ""
        if kind:
            text += "\n" + keypad.hint_text(kind)
            if keypad.numlock_warning_needed():
                warning = keypad.NUMLOCK_MESSAGE
                logging.getLogger("audhat.pad").warning("Num Lock off at start screen of %s", activity_id)
        return text, warning

    # ------------------------------------------------------------ 음성(시스템 음성, 공통 TTS 모듈)
    def _speak(self, text: str, then=None) -> None:
        """시스템 음성은 모두 여기를 거친다: 순서를 나타내는 말은 "첫 번째, 두 번째"로 읽히게 바꾼다(화면 글자는 그대로)."""
        self.spoken.append(text)
        text = to_spoken(text)
        self._pending_speech = (text, then)
        self._speech_token += 1
        token = self._speech_token

        def run() -> None:
            try:
                self.speech.speak(text)
            except Exception:  # noqa: BLE001 - 음성 실패가 흐름을 막으면 안 된다(글자 안내는 화면에 있다)
                pass
            self._speech_done.emit(token)

        threading.Thread(target=run, daemon=True).start()

    def _on_speech_done(self, token: int) -> None:
        if token != self._speech_token or self.paused or self._pending_speech is None:
            return  # 일시정지로 끊긴 음성은 resume 때 다시 읽는다
        _text, then = self._pending_speech
        self._pending_speech = None
        if then is not None:
            then()

    # ------------------------------------------------------------ 시작 -> 안내문 -> 활동
    def _on_start_clicked(self) -> None:
        if self.phase != "start":
            return
        self.start_screen.start_button.setEnabled(False)
        self.phase = "instruction"
        self.stack.setCurrentWidget(self.instruction_screen)
        if self.instruction_text:
            self._speak(self.instruction_text, self._begin_activity)
        else:
            self._begin_activity()

    def _begin_activity(self) -> None:
        if self.phase != "instruction":
            return
        self.phase = "activity"
        self.stack.setCurrentWidget(self.activity_widget)
        if self.runner.shows_input_dot:
            self._key_watcher.install()
            self._button_watcher.enabled = True
            QApplication.instance().installEventFilter(self._button_watcher)
        self.runner.start()
        self.runner.begin()
        self._focus_activity()
        self.started.emit()

    def _on_any_key(self, key: int, _text: str, _ts: float) -> bool:
        if key in (Qt.Key_Return, Qt.Key_Enter):
            return False  # Enter는 응답이 아니라 "다음으로" 신호라서 입력 표시를 하지 않는다
        if self.phase == "activity" and not self.paused:
            self.input_dot.flash()  # 정답·오답과 무관하게 "입력이 들어갔다"만 보여 준다
        return False

    # ------------------------------------------------------------ 블록 종료
    def _on_block_completed(self, completed: int, total: int) -> None:
        self.phase = "block_end"
        self._last_block = completed >= total
        self.block_end_screen.configure(completed, total)
        self.block_end_screen.continue_button.setEnabled(False)  # 음성이 끝난 뒤에 누를 수 있다(다음 블록 자극과 겹치지 않게)
        self.stack.setCurrentWidget(self.block_end_screen)
        if self._last_block:
            text = activity_end_message(self.manifest.display_name, self.next_activity_name)
        else:
            text = self.reward_picker.pick(completed)
        self._block_end_voice_done = False
        self._speak(text, self._on_block_voice_done)
        self.block_ended.emit(completed, total)

    def _on_block_voice_done(self) -> None:
        self._block_end_voice_done = True
        self.block_end_screen.continue_button.setEnabled(True)

    def _on_continue_clicked(self) -> None:
        if self.phase != "block_end" or not self._block_end_voice_done or self.paused:
            return
        self.phase = "done" if self._last_block else "activity"
        if not self._last_block:
            self.stack.setCurrentWidget(self.activity_widget)
        self.runner.continue_after_block()
        if not self._last_block:
            self._focus_activity()

    def _focus_activity(self) -> None:
        """키보드 포커스를 활동이 키를 받을 위젯으로 준다(창 활성화 포함). 클릭 없이 바로 키 입력이 들어가게 한다."""
        window = self.window()
        if window is not None:
            window.activateWindow()
        self.runner.focus_widget().setFocus(Qt.OtherFocusReason)

    # ------------------------------------------------------------ 일시정지 / 이어하기
    def pause(self) -> None:
        """재생 중인 음성·타이머·녹음·입력을 모두 멈춘다."""
        if self.paused:
            return
        self.paused = True
        self.speech.interrupt()
        if self.phase == "activity" or self.phase == "block_end":
            self.runner.pause()

    def resume(self) -> None:
        if not self.paused:
            return
        self.paused = False
        self.speech.resume()
        if self.phase == "activity" or self.phase == "block_end":
            self.runner.resume()
        pending = self._pending_speech
        if pending is not None:  # 끊긴 음성(안내문·보상 메시지)을 처음부터 다시 읽는다
            text, then = pending
            self._speak(text, then)
        if self.phase == "activity":
            self._focus_activity()

    def skip_item(self) -> None:
        """테스트 모드 Skip."""
        if self.phase == "activity" and not self.paused:
            self.runner.skip_item()

    def shutdown(self) -> None:
        """호스트가 더 필요 없을 때(활동이 끝났거나 중단됐을 때) 전역 필터를 정리한다."""
        self._key_watcher.remove()
        self._button_watcher.enabled = False
        app = QApplication.instance()
        if app is not None:
            app.removeEventFilter(self._button_watcher)
        self.phase = "done"
