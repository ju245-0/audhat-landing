"""지시키 누르기 입력 캡처 위젯 (S2). 컨트롤러에는 시그널로만 전달한다.

- 물리 키(scan code 우선)로 F/J/Space 판정, IME 비활성화(WA_InputMethodEnabled=False)
- auto-repeat 무시(press만 횟수), press/release 모두 전달, F/J/Space 외 키는 내용 없이 신호만
- 시각은 time.perf_counter_ns 기반 ms(핸들러 진입 시점)와 Qt event timestamp를 함께 전달
- 포커스/앱 활성 상태 이탈 시 focus_lost, 복귀 시 focus_regained
"""
from __future__ import annotations

import ctypes
import time
from typing import Callable

from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QApplication, QWidget

from activities.cheonggi_baekgi.keys import classify_key
from core import keypad
from ui.flow.key_gate import KeyPressGate


def perf_counter_ms() -> float:
    return time.perf_counter_ns() / 1_000_000


class KeyCaptureWidget(QWidget):
    key_event = pyqtSignal(str, str, float, int)  # key(F|J|SPACE), event(press|release), t_ms, qt_event_ts
    other_key = pyqtSignal()
    numlock_suspected = pyqtSignal()  # Num Lock이 꺼진 숫자 키패드(방향키 등으로 도착): 패드 입력이 아니다
    enter_pressed = pyqtSignal(float)  # Enter를 누른 순간(ms). 응답으로 기록하지 않고 "다른 키" 횟수에도 넣지 않는다
    autorepeat_ignored = pyqtSignal()
    focus_lost = pyqtSignal()
    focus_regained = pyqtSignal()

    def __init__(self, parent=None, *, clock_ms: Callable[[], float] = perf_counter_ms):
        super().__init__(parent)
        self._clock_ms = clock_ms
        self._gate = KeyPressGate()  # 공통 키 규칙: 누르는 순간 1회, 뗄 때까지 같은 키 재입력 불가
        self._monitoring = False
        self._focused = False
        self.setAttribute(Qt.WA_InputMethodEnabled, False)  # 한글·영문 모드 모두 같은 결과
        self.setFocusPolicy(Qt.StrongFocus)
        app = QApplication.instance()
        if app is not None:
            app.applicationStateChanged.connect(self._on_application_state)

    # ------------------------------------------------------------ 키 이벤트
    def keyPressEvent(self, event) -> None:
        self._handle(event, "press")

    def keyReleaseEvent(self, event) -> None:
        self._handle(event, "release")

    def inputMethodEvent(self, event) -> None:
        event.ignore()  # IME 조합 입력은 쓰지 않는다

    def _handle(self, event, phase: str) -> None:
        t_ms = self._clock_ms()  # 이벤트 핸들러 진입 시점
        event.accept()
        if event.isAutoRepeat():
            if phase == "press":
                self.autorepeat_ignored.emit()
            return
        if phase == "release":
            self._gate.release(event.key())
        elif not self._gate.press(event.key()):  # 자동 반복 표시 없이 들어온 "뗀 적 없는 같은 키" 눌림
            self.autorepeat_ignored.emit()
            return
        if event.key() in (Qt.Key_Return, Qt.Key_Enter):
            if phase == "press":
                self.enter_pressed.emit(t_ms)
            return
        # [v2] 입력은 6키 패드(또는 숫자 키패드): 5(△ 세모) → 내부 표기 F, 2(□ 네모) → J. 키보드의 F/J 글쇠는 더 이상 반응 키가 아니다. Space는 그대로.
        logical, numlock_suspect = keypad.classify_event(event)
        if numlock_suspect:
            if phase == "press":
                import logging

                logging.getLogger("audhat.pad").warning("Num Lock appears off during 지시키 누르기")
                self.numlock_suspected.emit()
            return
        if logical is not None:
            key = {"t": "F", "s": "J"}.get(logical)
        else:
            key = classify_key(event.nativeScanCode(), event.nativeVirtualKey())
            if key in ("F", "J"):
                key = None
        if key is None:
            if phase == "press":
                self.other_key.emit()
            return
        self.key_event.emit(key, phase, t_ms, int(event.timestamp()))

    # ------------------------------------------------------------ 포커스
    def start_monitoring(self) -> None:
        """trial 시작 때 포커스를 맞추고 이탈 감시를 시작한다."""
        self._focused = True  # setFocus가 동기로 부르는 focusInEvent가 복귀 신호를 내지 않도록 먼저 켠다
        self._monitoring = True
        self.setFocus(Qt.OtherFocusReason)

    def stop_monitoring(self) -> None:
        self._monitoring = False
        self._gate.reset()

    def _lose(self) -> None:
        if self._monitoring and self._focused:
            self._focused = False
            self.focus_lost.emit()

    def _gain(self) -> None:
        if self._monitoring and not self._focused:
            self._focused = True
            self.focus_regained.emit()

    def focusOutEvent(self, event) -> None:
        super().focusOutEvent(event)
        self._lose()

    def focusInEvent(self, event) -> None:
        super().focusInEvent(event)
        self._gain()

    def _on_application_state(self, state) -> None:
        if state == Qt.ApplicationActive:
            self.setFocus(Qt.OtherFocusReason)
            self._gain()
        else:
            self._lose()


def keyboard_info() -> dict:
    """세션 기록용 키보드 정보(키 내용 아님): 포그라운드 키보드 레이아웃 언어 ID 등."""
    info: dict = {"input_method_disabled": True}
    try:
        user32 = ctypes.windll.user32
        thread_id = user32.GetWindowThreadProcessId(user32.GetForegroundWindow(), None)
        info["layout_id"] = f"0x{user32.GetKeyboardLayout(thread_id) & 0xFFFF:04X}"
    except Exception:
        info["layout_id"] = None
    return info
