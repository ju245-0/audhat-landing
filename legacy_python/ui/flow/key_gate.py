"""키 입력 공통 규칙(모든 활동 공통).

- 입력 시점 = 키를 누르는 순간(keydown / key press).
- 키를 계속 누르고 있어도 한 번만 인식한다: 자동 반복(auto-repeat) 이벤트는 무시하고, 같은 키는 뗄 때까지 다시 입력되지 않는다.
- 반응 시간을 재는 활동은 accept()가 True를 준 그 눌림의 시각을 기준으로 계산한다.

KeyPressGate는 Qt에 의존하지 않는 순수 규칙이고, GlobalKeyFilter는 앱 전역 키 이벤트에 이 규칙을 적용해 콜백으로 넘긴다.
"""
from __future__ import annotations

import time
from typing import Callable, Optional

from PyQt5.QtCore import QEvent, QObject, Qt
from PyQt5.QtWidgets import QApplication, QWidget

MODIFIER_KEYS = {Qt.Key_Shift, Qt.Key_Control, Qt.Key_Alt, Qt.Key_Meta, Qt.Key_AltGr, Qt.Key_CapsLock, Qt.Key_NumLock}


class KeyPressGate:
    def __init__(self) -> None:
        self._down: set = set()

    def press(self, key, is_auto_repeat: bool = False) -> bool:
        """이 눌림을 입력으로 인정하면 True. 자동 반복이거나 아직 떼지 않은 같은 키면 False."""
        if is_auto_repeat:
            return False  # 자동 반복은 상태를 바꾸지 않고 무시한다
        if key in self._down:
            return False
        self._down.add(key)
        return True

    def release(self, key, is_auto_repeat: bool = False) -> None:
        if not is_auto_repeat:  # 일부 환경은 자동 반복 중에 가짜 release를 보낸다
            self._down.discard(key)

    def reset(self) -> None:
        self._down.clear()


class GlobalKeyFilter(QObject):
    """앱 전역 필터. 같은 물리 키 눌림당 on_press를 정확히 한 번 부른다(수신 위젯이 여러 겹이어도 중복 없음).

    on_press(key: int, text: str, ts: float[perf_counter 초]) -> bool  True를 돌려주면 이벤트를 소비한다.
    receiver: 이 위젯(또는 그 자손)이 받은 이벤트만 처리한다. None이면 앱 전체.
    """

    def __init__(self, on_press: Callable[[int, str, float], Optional[bool]], receiver=None, parent=None,
                 ignore_modifiers: bool = True):
        super().__init__(parent)
        self._on_press = on_press
        self._receiver = receiver
        self._ignore_modifiers = ignore_modifiers
        self.gate = KeyPressGate()
        self.enabled = True
        self._installed = False

    def install(self) -> None:
        app = QApplication.instance()
        if app is not None and not self._installed:
            app.installEventFilter(self)
            app.applicationStateChanged.connect(self._on_app_state)
            self._installed = True

    def _on_app_state(self, state) -> None:
        if state != Qt.ApplicationActive:
            self.gate.reset()  # 창이 비활성화되면 뗌 이벤트를 놓칠 수 있으니 눌림 상태를 비운다

    def remove(self) -> None:
        app = QApplication.instance()
        if app is not None and self._installed:
            app.removeEventFilter(self)
            try:
                app.applicationStateChanged.disconnect(self._on_app_state)
            except TypeError:
                pass
        self._installed = False
        self.gate.reset()

    def eventFilter(self, obj, event) -> bool:  # noqa: N802
        kind = event.type()
        if kind not in (QEvent.KeyPress, QEvent.KeyRelease):
            return False
        if kind == QEvent.KeyRelease:  # 뗌은 범위와 상관없이 항상 반영한다(포커스가 옮겨 가도 키가 눌린 채로 남지 않게)
            if not (self._ignore_modifiers and event.key() in MODIFIER_KEYS):
                self.gate.release(event.key(), event.isAutoRepeat())
            return False
        if not self.enabled or (self._ignore_modifiers and event.key() in MODIFIER_KEYS):
            return False
        # 앱 전역 필터는 같은 이벤트가 부모로 전파될 때 위젯마다 다시 불린다. 같은 눌림은 gate가 "이미 눌려 있음"으로 막으므로
        # 처음 받은 한 번만 처리된다. receiver는 처리 범위(이 위젯과 그 자손이 받은 이벤트만)를 정한다.
        if self._receiver is not None:
            if not (obj is self._receiver or (isinstance(obj, QWidget) and self._receiver.isAncestorOf(obj))):
                return False
        ts = time.perf_counter()
        if not self.gate.press(event.key(), event.isAutoRepeat()):
            return False
        return bool(self._on_press(event.key(), event.text(), ts))
