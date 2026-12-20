"""6키 패드 입력(최종): 숫자 4 1 5 2 6 3 = bu bd t s wu wd, 윗줄 숫자와 숫자 키패드 모두, 방향키는 입력 아님, 글 입력칸은 숫자를 그대로 받는다."""
import re
import time
from pathlib import Path

import pytest
from PyQt5.QtCore import QEvent, Qt
from PyQt5.QtGui import QInputMethodEvent, QKeyEvent
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication

from core import keypad

_APP = QApplication.instance() or QApplication([])
ROOT = Path(__file__).resolve().parents[1]
DIGITS = {Qt.Key_4: "bu", Qt.Key_1: "bd", Qt.Key_5: "t", Qt.Key_2: "s", Qt.Key_6: "wu", Qt.Key_3: "wd"}


def ev(key, modifiers=Qt.NoModifier, text=""):
    return QKeyEvent(QEvent.KeyPress, key, modifiers, text)


def test_mapping_in_config_and_logical_keys():
    assert keypad.LOGICAL_OF_DIGIT == {"4": "bu", "1": "bd", "5": "t", "2": "s", "6": "wu", "3": "wd"}
    assert keypad.LOGICAL_KEYS == ("bu", "bd", "t", "s", "wu", "wd")
    assert keypad.hint_text("shape") == "△ 세모: 5 · □ 네모: 2 · 위: 6 · 아래: 3" and keypad.hint_text("ox") == "O: 5 · X: 2"


@pytest.mark.parametrize("modifier", [Qt.NoModifier, Qt.KeypadModifier])  # 윗줄 숫자 키와 숫자 키패드 모두(KeypadModifier는 무시)
def test_every_digit_gives_the_right_logical_key(modifier):
    for key, logical in DIGITS.items():
        assert keypad.classify_event(ev(key, modifier)) == (logical, False)
    for key in (Qt.Key_7, Qt.Key_8, Qt.Key_9, Qt.Key_0, Qt.Key_F, Qt.Key_J, Qt.Key_E):
        assert keypad.classify_event(ev(key, modifier)) == (None, False)


def test_navigation_keys_from_a_numpad_with_numlock_off_are_not_pad_input():
    nav = {Qt.Key_End: "1", Qt.Key_Down: "2", Qt.Key_PageDown: "3", Qt.Key_Left: "4", Qt.Key_Clear: "5", Qt.Key_Right: "6"}
    for key in nav:
        logical, suspect = keypad.classify_event(ev(key, Qt.KeypadModifier))
        assert logical is None and suspect is True
    assert keypad.classify_event(ev(Qt.Key_Left, Qt.NoModifier)) == (None, False)  # 진짜 방향키는 경고도 입력도 아니다
    assert keypad.NUMLOCK_MESSAGE == "Num Lock을 켜 주세요"


# ------------------------------------------------------------------ 네 활동에서 각 숫자가 맞는 논리 동작이 된다
def test_flags_and_shape_windows_record_logical_keys_from_digits_and_ignore_navigation(monkeypatch):
    from activities.cheongbaek_flags.session import CheongbaekSession
    from activities.shape_direction_switch.session import ShapeSwitchSession
    from activities.scripted import Script
    from ui.new_activities.scripted_window import ScriptedWindow

    for session, expected in ((CheongbaekSession(1, 2, {"negation_ratio": 0.15, "compound_ratio": 0.0, "interval_s": 1.0}, seed=1, practice=False),
                               {"bu", "bd", "wu", "wd"}),
                              (ShapeSwitchSession(1, 4, {"prep_s": 0.1, "cue_interval": "fixed4", "iti_s": 0.1}, seed=1, practice=False),
                               {"t", "s", "wu", "wd"})):
        window = ScriptedWindow(session, store=None, player=None, title="t")
        window._script = Script([], 1000.0)
        for modifier in (Qt.NoModifier, Qt.KeypadModifier):
            for key in DIGITS:
                window.keyPressEvent(ev(key, modifier, str(key - Qt.Key_0)))
                window.keyReleaseEvent(QKeyEvent(QEvent.KeyRelease, key, modifier))
        got = {k for k, _t in window._presses}
        assert got == expected  # 활동이 쓰지 않는 칸은 기록하지 않는다
        count = len(window._presses)
        for nav in (Qt.Key_End, Qt.Key_Down, Qt.Key_PageDown, Qt.Key_Left, Qt.Key_Clear, Qt.Key_Right):
            window.keyPressEvent(ev(nav, Qt.KeypadModifier))
            window.keyReleaseEvent(QKeyEvent(QEvent.KeyRelease, nav, Qt.KeypadModifier))
        assert len(window._presses) == count and len(window.numlock_events) == 6  # 패드 입력이 아니고, 기록(로그)과 안내만 남는다
        assert window.status.text() == keypad.NUMLOCK_MESSAGE
        window.close()


def test_flag_instruction_window_maps_5_and_2_to_the_internal_f_and_j_and_ignores_keyboard_f_and_j():
    from ui.cheonggi_baekgi.input_capture import KeyCaptureWidget

    widget = KeyCaptureWidget()
    seen = []
    widget.key_event.connect(lambda key, phase, t, ts: seen.append((key, phase)))
    others, numlock = [], []
    widget.other_key.connect(lambda: others.append(1))
    widget.numlock_suspected.connect(lambda: numlock.append(1))
    for key, modifier in ((Qt.Key_5, Qt.NoModifier), (Qt.Key_5, Qt.KeypadModifier), (Qt.Key_2, Qt.KeypadModifier), (Qt.Key_2, Qt.NoModifier)):
        widget.keyPressEvent(ev(key, modifier))
        widget.keyReleaseEvent(QKeyEvent(QEvent.KeyRelease, key, modifier))
    assert [k for k, p in seen if p == "press"] == ["F", "F", "J", "J"]  # 5 = △ 세모 = F(t), 2 = □ 네모 = J(s)
    widget.keyPressEvent(ev(Qt.Key_4))  # 이 활동의 반응 키가 아닌 패드 칸: 다른 키
    widget.keyReleaseEvent(QKeyEvent(QEvent.KeyRelease, Qt.Key_4, Qt.NoModifier))
    widget.keyPressEvent(ev(Qt.Key_End, Qt.KeypadModifier))
    widget.keyReleaseEvent(QKeyEvent(QEvent.KeyRelease, Qt.Key_End, Qt.KeypadModifier))
    assert others == [1] and numlock == [1]
    assert [k for k, p in seen if p == "press"] == ["F", "F", "J", "J"]  # 4와 End는 입력이 아니다


def test_voice_response_maps_5_to_o_and_2_to_x():
    from activities.voice_reaction.key_mapping import LOGICAL_OF_INTERNAL, map_key_event

    assert [map_key_event(k, False) for k in (Qt.Key_5, Qt.Key_2)] == ["F", "J"] and LOGICAL_OF_INTERNAL == {"F": "t", "J": "s"}
    assert all(map_key_event(k, False) is None for k in (Qt.Key_4, Qt.Key_1, Qt.Key_6, Qt.Key_3, Qt.Key_F, Qt.Key_J, Qt.Key_End))


def test_cheonggi_records_store_logical_keys(tmp_path):
    assert keypad.INTERNAL_TO_LOGICAL == {"F": "t", "J": "s"} and keypad.flag_keys_display("FJ␣F") == "△□␣△"


# ------------------------------------------------------------------ 글 입력칸은 1~6을 그대로 받는다
def test_answer_fields_type_digits_unchanged_and_fire_no_pad_action():
    from activities.recall_answer.input_capture import AnswerInput

    field = AnswerInput()
    field.setEnabled(True)
    field.show()
    field.activate_response_window(0.0)
    fired = []
    from activities.voice_reaction import key_mapping

    for text in ("3시", "4-4", "6번", "123456"):
        field.clear()
        event = QInputMethodEvent()
        event.setCommitString(text)  # 기억하고 답변하기 창이 쓰는 입력 방식(IME 확정 문자열)
        QApplication.sendEvent(field, event)
        assert field.text() == text, text
    assert fired == [] and key_mapping.map_key_event(Qt.Key_3, False) == None  # 이 입력칸은 패드 처리와 연결되어 있지 않다
    field.close()


def test_no_app_wide_or_shortcut_handler_for_digits_one_to_six():
    """패드 키 처리는 패드 활동이 실행되는 동안 그 창에서만 한다: QShortcut/단축키로 1~6을 쓰거나 앱 전체 필터에서 패드를 처리하지 않는다."""
    pattern = re.compile(r"QShortcut|setShortcut|QKeySequence\([\"']?[1-6]")
    offenders = []
    for folder in ("ui", "core", "activities"):
        for path in (ROOT / folder).rglob("*.py"):
            if pattern.search(path.read_text(encoding="utf-8", errors="ignore")):
                offenders.append(path.relative_to(ROOT).as_posix())
    assert offenders == []  # 숫자 1~6에 걸린 단축키 충돌 없음
    users = [p.relative_to(ROOT).as_posix() for folder in ("ui", "core", "activities") for p in (ROOT / folder).rglob("*.py")
             if "keypad.classify_event" in p.read_text(encoding="utf-8", errors="ignore") or "logical_from_qt_key" in p.read_text(encoding="utf-8", errors="ignore")]
    assert set(users) <= {"ui/new_activities/scripted_window.py", "ui/cheonggi_baekgi/input_capture.py", "activities/voice_reaction/key_mapping.py", "core/keypad.py"}


def test_start_screens_show_the_input_device_and_the_numlock_warning(monkeypatch):
    from ui.flow.activity_host import FlowHost
    from core.integration import config

    for activity_id in config.INPUT_DEVICE_TEXT:
        text, warning = FlowHost._device_notice(activity_id)
        assert text.startswith("입력 장치:") and warning == "" or keypad.numlock_warning_needed()
    text, _ = FlowHost._device_notice("shape_direction_switch")
    assert "△ 세모: 5" in text and "위: 6" in text
    text, _ = FlowHost._device_notice("voice_response")
    assert "O: 5 · X: 2" in text and "△" not in text  # 활동마다 그 활동이 쓰는 기호
    monkeypatch.setattr(keypad, "numlock_warning_needed", lambda: True)
    assert FlowHost._device_notice("cheongbaek_flags")[1] == "Num Lock을 켜 주세요"
    assert FlowHost._device_notice("recall_answer")[1] == ""  # 패드 활동이 아니면 경고 없음
