from typing import Optional

from core import keypad


def map_key_event(key: int, is_auto_repeat: bool) -> Optional[str]:
    """[v2] 6키 패드의 5(O = 목표 목소리) → "F", 2(X = 다른 목소리) → "J"(활동 안의 내부 표기는 그대로 두고 입력만 패드로 바꿨다).
    윗줄 숫자 키와 숫자 키패드 모두 받는다. 그 밖의 키와 자동 반복은 무시한다. 기록에는 논리 키(t, s)로 저장한다(core.keypad)."""
    if is_auto_repeat:
        return None
    return {"t": "F", "s": "J"}.get(keypad.logical_from_qt_key(key))


LOGICAL_OF_INTERNAL = {"F": "t", "J": "s"}  # 목표 목소리(O) = t, 다른 목소리(X) = s
