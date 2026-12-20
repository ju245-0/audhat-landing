"""6키 패드(2행 3열). 패드는 숫자 키패드처럼 놓인 숫자를 보낸다. 가운데 두 키에는 기호가 두 개씩 그려져 있다.

    윗줄  [4] 청기 올려 = bu   [5] △ 세모 / O = t   [6] 백기 올려 = wu
    아랫줄 [1] 청기 내려 = bd   [2] □ 네모 / X = s   [3] 백기 내려 = wd

- 설정: 4 → bu, 1 → bd, 5 → t, 2 → s, 6 → wu, 3 → wd. **기록에는 논리 키(bu, bd, t, s, wu, wd)를 저장한다.**
- 입력은 윗줄 숫자 키와 숫자 키패드 숫자 모두 받는다(KeypadModifier는 무시). 반응시간은 키를 누른 시각이다.
- Num Lock이 꺼져 있으면 숫자 키패드 키가 방향키·End·PageDown 등으로 온다. 이것은 패드 입력으로 쓰지 않고 "Num Lock을 켜 주세요"를 알린다(기록에도 남긴다).
- 키보드 예비 입력은 숫자 키패드 자체다(같은 2×3 위치). 다른 예비 배치는 없다.
- 패드 키 처리는 패드 활동(청기백기, 모양 방향 바꾸기, 지시키 누르기, 목소리 반응하기)이 실행되는 동안 그 활동 창에서만 한다.
  앱 전체 단축키나 전역 처리기는 없다. 글 입력칸(기억하고 답변하기, 소음 속 듣기)에서는 1~6이 그냥 글자로 입력된다.
"""
from __future__ import annotations

from PyQt5.QtCore import Qt

LOGICAL_KEYS = ("bu", "bd", "t", "s", "wu", "wd")
PAD_SLOTS = ("left_top", "left_bottom", "middle_top", "middle_bottom", "right_top", "right_bottom")
SLOT_OF_LOGICAL = {"bu": "left_top", "bd": "left_bottom", "t": "middle_top", "s": "middle_bottom", "wu": "right_top", "wd": "right_bottom"}

# 숫자 -> 논리 키
LOGICAL_OF_DIGIT = {"4": "bu", "1": "bd", "5": "t", "2": "s", "6": "wu", "3": "wd"}
DIGIT_OF_LOGICAL = {v: k for k, v in LOGICAL_OF_DIGIT.items()}

_QT_DIGITS = {Qt.Key_1: "1", Qt.Key_2: "2", Qt.Key_3: "3", Qt.Key_4: "4", Qt.Key_5: "5", Qt.Key_6: "6"}
# Num Lock이 꺼진 숫자 키패드가 보내는 키(KeypadModifier와 함께 온다): 1=End 2=Down 3=PageDown 4=Left 5=Clear 6=Right (7~9, 0, . 포함)
NAVIGATION_KEYS = {Qt.Key_End, Qt.Key_Down, Qt.Key_PageDown, Qt.Key_Left, Qt.Key_Clear, Qt.Key_Right, Qt.Key_Home, Qt.Key_Up, Qt.Key_PageUp,
                   Qt.Key_Insert, Qt.Key_Delete}

NUMLOCK_MESSAGE = "Num Lock을 켜 주세요"

# 활동 종류별 화면 기호
SYMBOLS = {
    "flags": {"bu": "청기 올려", "bd": "청기 내려", "wu": "백기 올려", "wd": "백기 내려"},
    "shape": {"t": "△ 세모", "s": "□ 네모", "wu": "위", "wd": "아래"},
    "tri_sq": {"t": "△ 세모", "s": "□ 네모"},  # 지시키 누르기: F → t(세모), J → s(네모)
    "ox": {"t": "O", "s": "X"},  # 목소리 반응하기: 목표 화자 O, 다른 화자 X
}


def logical_from_digit(text: str) -> str | None:
    return LOGICAL_OF_DIGIT.get(text)


def logical_from_qt_key(key: int) -> str | None:
    digit = _QT_DIGITS.get(key)
    return LOGICAL_OF_DIGIT.get(digit) if digit else None


def is_numpad_navigation(key: int, modifiers) -> bool:
    """Num Lock이 꺼진 숫자 키패드 키로 보이는가: 방향·이동 키가 KeypadModifier와 함께 온 경우(Clear는 키패드 5의 Num Lock 꺼짐 표시라 단독으로도)."""
    keypad_flag = bool(modifiers & Qt.KeypadModifier)
    return key in NAVIGATION_KEYS and keypad_flag or key == Qt.Key_Clear


def classify_event(event) -> tuple[str | None, bool]:
    """(논리 키 또는 None, Num Lock 꺼짐 의심 여부). 자동 반복은 호출하는 쪽이 이미 걸렀다고 본다."""
    logical = logical_from_qt_key(event.key())
    if logical is not None:
        return logical, False
    return None, is_numpad_navigation(event.key(), event.modifiers())


def numlock_on() -> bool | None:
    """Windows에서 Num Lock 상태. 알 수 없으면 None."""
    try:
        import ctypes

        return bool(ctypes.windll.user32.GetKeyState(0x90) & 1)  # VK_NUMLOCK
    except Exception:  # noqa: BLE001 - 다른 OS나 오류: 모르는 것으로 둔다
        return None


def numlock_warning_needed() -> bool:
    """시작 화면에 "Num Lock을 켜 주세요"를 보일지(꺼져 있는 것이 확실할 때)."""
    return numlock_on() is False


def hint_text(kind: str) -> str:
    """시작 화면과 안내에 보이는 키 안내(현재 활동이 쓰는 기호로)."""
    syms = SYMBOLS[kind]
    return " · ".join(f"{sym}: {DIGIT_OF_LOGICAL[k]}" for k, sym in syms.items())


DEVICE_TEXT = "입력 장치: 6키 패드(또는 키보드의 숫자 키패드, Num Lock 켜짐)"


# 지시키 누르기의 내부 표기 F/J는 패드 5(△ 세모, t) / 2(□ 네모, s)다. 화면에는 기호로, 기록에는 논리 키로 보인다.
INTERNAL_TO_LOGICAL = {"F": "t", "J": "s"}
INTERNAL_TO_SYMBOL = {"F": "△", "J": "□"}


def flag_keys_display(text: str) -> str:
    """지시키 누르기 입력 문자열의 F/J를 화면 기호(△ 세모 / □ 네모)로 바꾼다. Space 표시 문자(␣)는 그대로."""
    return "".join(INTERNAL_TO_SYMBOL.get(ch, ch) for ch in (text or ""))
