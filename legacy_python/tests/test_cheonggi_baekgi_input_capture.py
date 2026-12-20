import pytest
from PyQt5.QtCore import QEvent, Qt
from PyQt5.QtGui import QFocusEvent, QInputMethodEvent, QKeyEvent
from PyQt5.QtWidgets import QApplication

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.keys import classify_key
from ui.cheonggi_baekgi.input_capture import KeyCaptureWidget, keyboard_info

_APP = QApplication.instance() or QApplication([])

F, J, SPACE = config.KEY_MAP["F"], config.KEY_MAP["J"], config.KEY_MAP["SPACE"]


class Clock:
    def __init__(self):
        self.value = 1000.0

    def __call__(self):
        self.value += 5
        return self.value


def _key(kind, qt_key, scan, vk, text="", autorepeat=False, modifiers=Qt.NoModifier):
    return QKeyEvent(kind, qt_key, modifiers, scan, vk, 0, text, autorepeat, 1)


def _press(widget, qt_key, scan, vk, **kwargs):
    QApplication.sendEvent(widget, _key(QEvent.KeyPress, qt_key, scan, vk, **kwargs))


def _release(widget, qt_key, scan, vk, **kwargs):
    QApplication.sendEvent(widget, _key(QEvent.KeyRelease, qt_key, scan, vk, **kwargs))


@pytest.fixture
def capture():
    widget = KeyCaptureWidget(clock_ms=Clock())
    log = {"keys": [], "other": 0, "repeat": 0, "lost": 0, "regained": 0}
    widget.key_event.connect(lambda *args: log["keys"].append(args))
    widget.other_key.connect(lambda: log.__setitem__("other", log["other"] + 1))
    widget.autorepeat_ignored.connect(lambda: log.__setitem__("repeat", log["repeat"] + 1))
    widget.focus_lost.connect(lambda: log.__setitem__("lost", log["lost"] + 1))
    widget.focus_regained.connect(lambda: log.__setitem__("regained", log["regained"] + 1))
    widget.show()
    yield widget, log
    widget.close()


@pytest.mark.parametrize(
    "scan, vk, expected",
    [(0x21, 0x46, "F"), (0x24, 0x4A, "J"), (0x39, 0x20, "SPACE"),
     (0x21, 0xE5, "F"), (0x24, 0xE5, "J"), (0x39, 0xE5, "SPACE"),  # 한글 모드 VK_PROCESSKEY
     (0, 0x46, "F"), (0, 0x4A, "J"), (0, 0x20, "SPACE"),  # scan code를 못 얻은 경우만 VK 보조
     (0x1E, 0x46, None), (0x1E, 0x41, None), (0, 0x41, None), (0x2A, 0x10, None)],
)
def test_scan_code_first_and_virtual_key_only_as_fallback(scan, vk, expected):
    assert classify_key(scan, vk) == expected


def test_ime_is_disabled_and_input_method_events_are_ignored(capture):
    widget, log = capture

    assert not widget.testAttribute(Qt.WA_InputMethodEnabled)
    event = QInputMethodEvent("ㅎ", [])
    QApplication.sendEvent(widget, event)
    assert log["keys"] == [] and not event.isAccepted()


def test_same_result_in_english_and_korean_modes(capture):
    widget, log = capture

    _press(widget, Qt.Key_5, F["scan"], F["vk"], text="f")  # 영문 모드
    _release(widget, Qt.Key_5, F["scan"], F["vk"])  # 같은 키는 뗄 때까지 다시 입력되지 않는다(공통 키 규칙)
    _press(widget, Qt.Key_5, F["scan"], 0xE5, text="")  # 한글 모드(가상 키 코드 0xE5)
    _release(widget, Qt.Key_5, F["scan"], 0xE5)
    _press(widget, Qt.Key_2, J["scan"], 0xE5)
    _release(widget, Qt.Key_2, J["scan"], 0xE5)
    _press(widget, Qt.Key_Space, SPACE["scan"], 0xE5, text=" ")

    assert [k[0] for k in log["keys"] if k[1] == "press"] == ["F", "F", "J", "SPACE"]


def test_held_key_without_autorepeat_flag_is_recognised_once_until_released(capture):
    widget, log = capture

    _press(widget, Qt.Key_5, F["scan"], F["vk"])
    _press(widget, Qt.Key_5, F["scan"], F["vk"])  # 뗀 적 없는 같은 키(자동 반복 표시가 없는 환경)
    _press(widget, Qt.Key_5, F["scan"], F["vk"])
    assert [k[1] for k in log["keys"]] == ["press"] and log["repeat"] == 2
    _release(widget, Qt.Key_5, F["scan"], F["vk"])
    _press(widget, Qt.Key_5, F["scan"], F["vk"])
    assert [k[1] for k in log["keys"]] == ["press", "release", "press"]


def test_press_and_release_are_both_emitted_with_monotonic_timestamps(capture):
    widget, log = capture

    _press(widget, Qt.Key_5, F["scan"], F["vk"])
    _release(widget, Qt.Key_5, F["scan"], F["vk"])

    assert [(k[0], k[1]) for k in log["keys"]] == [("F", "press"), ("F", "release")]
    assert log["keys"][0][2] < log["keys"][1][2]
    assert isinstance(log["keys"][0][3], int)


def test_autorepeat_is_ignored_and_counted_once_per_repeated_press(capture):
    widget, log = capture

    _press(widget, Qt.Key_5, F["scan"], F["vk"])
    for _ in range(3):
        _release(widget, Qt.Key_5, F["scan"], F["vk"], autorepeat=True)
        _press(widget, Qt.Key_5, F["scan"], F["vk"], autorepeat=True)
    _release(widget, Qt.Key_5, F["scan"], F["vk"])

    assert [(k[0], k[1]) for k in log["keys"]] == [("F", "press"), ("F", "release")]
    assert log["repeat"] == 3 and log["other"] == 0


def test_other_keys_are_counted_without_content(capture):
    widget, log = capture

    _press(widget, Qt.Key_A, 0x1E, 0x41, text="a")
    _press(widget, Qt.Key_Shift, 0x2A, 0x10, modifiers=Qt.ShiftModifier)
    _release(widget, Qt.Key_A, 0x1E, 0x41)

    assert log["keys"] == [] and log["other"] == 2


def test_enter_is_reported_separately_and_is_neither_a_response_nor_an_other_key(capture):
    widget, log = capture
    enters = []
    widget.enter_pressed.connect(enters.append)

    _press(widget, Qt.Key_Return, 0x1C, 0x0D)
    _release(widget, Qt.Key_Return, 0x1C, 0x0D)
    _press(widget, Qt.Key_Enter, 0x1C, 0x0D)

    assert len(enters) == 2 and log["keys"] == [] and log["other"] == 0


def test_all_key_events_are_accepted_so_space_cannot_trigger_other_widgets(capture):
    widget, _log = capture
    event = _key(QEvent.KeyPress, Qt.Key_Space, SPACE["scan"], SPACE["vk"], text=" ")
    event.ignore()

    QApplication.sendEvent(widget, event)
    assert event.isAccepted()


def test_focus_loss_and_regain_signals_fire_once_per_transition(capture):
    widget, log = capture
    widget.start_monitoring()

    QApplication.sendEvent(widget, QFocusEvent(QEvent.FocusOut, Qt.OtherFocusReason))
    QApplication.sendEvent(widget, QFocusEvent(QEvent.FocusOut, Qt.OtherFocusReason))
    assert log["lost"] == 1
    QApplication.sendEvent(widget, QFocusEvent(QEvent.FocusIn, Qt.OtherFocusReason))
    assert log["regained"] == 1

    _APP.applicationStateChanged.emit(Qt.ApplicationInactive)  # 다른 창으로 전환
    assert log["lost"] == 2
    _APP.applicationStateChanged.emit(Qt.ApplicationActive)
    assert log["regained"] == 2


def test_no_focus_signals_when_not_monitoring(capture):
    widget, log = capture

    _APP.applicationStateChanged.emit(Qt.ApplicationInactive)
    assert log["lost"] == 0

    widget.start_monitoring()
    widget.stop_monitoring()
    _APP.applicationStateChanged.emit(Qt.ApplicationInactive)
    assert log["lost"] == 0


def test_key_log_contains_no_key_text(capture):
    widget, log = capture

    _press(widget, Qt.Key_5, F["scan"], F["vk"], text="f")

    assert all(not isinstance(value, str) or value in ("F", "press") for value in log["keys"][0])


def test_keyboard_info_has_no_key_content():
    info = keyboard_info()

    assert info["input_method_disabled"] is True and set(info) == {"input_method_disabled", "layout_id"}
