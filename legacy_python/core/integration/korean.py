"""한국어 조사 자동 선택."""

_HANGUL_BASE = 0xAC00
_HANGUL_LAST = 0xD7A3
_JONGSEONG_COUNT = 28


def has_final_consonant(word: str) -> bool | None:
    """마지막 글자가 받침으로 끝나면 True, 받침 없는 한글이면 False, 한글이 아니면 None."""
    for char in reversed(word.strip()):
        code = ord(char)
        if _HANGUL_BASE <= code <= _HANGUL_LAST:
            return (code - _HANGUL_BASE) % _JONGSEONG_COUNT != 0
        if char.isalnum():
            return None  # 영문/숫자로 끝나는 이름은 받침 여부를 알 수 없다
    return None


def eul_reul(word: str) -> str:
    """목적격 조사: 받침이 있으면 '을', 없으면 '를'. 한글이 아니면 '를'(판단 불가 기본값)."""
    return "을" if has_final_consonant(word) else "를"


def with_object_particle(word: str) -> str:
    return f"{word}{eul_reul(word)}"


# ---------------------------------------------------------------- 서수(순서를 나타내는 말)
_NATIVE_ONES = {1: "한", 2: "두", 3: "세", 4: "네", 5: "다섯", 6: "여섯", 7: "일곱", 8: "여덟", 9: "아홉"}
_NATIVE_TENS = {10: "열", 20: "스물", 30: "서른", 40: "마흔", 50: "쉰", 60: "예순", 70: "일흔", 80: "여든", 90: "아흔"}


def native_ordinal_prefix(number: int) -> str:
    """"번째" 앞에 붙는 고유어 수 관형사: 1 첫, 2 두, 3 세, 4 네, 5 다섯, 10 열, 11 열한, 12 열두, 20 스무, 21 스물한 ...
    99를 넘으면 한자어 숫자(숫자 그대로)로 읽는다."""
    if number < 1:
        return str(number)
    if number == 1:
        return "첫"
    if number > 99:
        return str(number)
    tens, ones = (number // 10) * 10, number % 10
    if ones == 0:
        return "스무" if tens == 20 else _NATIVE_TENS[tens]
    return (_NATIVE_TENS[tens] if tens else "") + _NATIVE_ONES[ones]


def ordinal_word(number: int) -> str:
    """1 -> "첫 번째", 2 -> "두 번째", 3 -> "세 번째" ... (띄어 읽는다)"""
    return f"{native_ordinal_prefix(number)} 번째"


def to_spoken(text: str) -> str:
    """TTS로 읽을 문장에서 순서를 나타내는 "{숫자}번째"를 "첫 번째, 두 번째, 세 번째"처럼 자연스러운 말로 바꾼다.
    화면에 보이는 글자(예: "M / N")는 바꾸지 않는다. 시스템 음성으로 읽는 모든 문구가 이 함수를 거친다."""
    import re

    return re.sub(r"(\d+)\s*번째", lambda m: ordinal_word(int(m.group(1))), text)
