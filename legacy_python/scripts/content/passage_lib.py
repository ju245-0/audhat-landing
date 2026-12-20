"""지문 만들기 도구(조사 처리, 수 읽기, 템플릿 채우기, 검증). 지문은 실행 중에 채우지 않는다: 이 도구의 출력(JSON)이 정적 파일이고,
사람이 읽고 검토할 수 있도록 검토용 마크다운도 함께 만든다. 이 파일은 앱이 import하지 않는다(콘텐츠 제작 전용).

조사 표지: {이}=이/가  {을}=을/를  {은}=은/는  {와}=과/와  {로}=으로/로(ㄹ 받침은 로)  {예}=이에요/예요
 쓰는 법: "{A:이} {B}에게 전화했다" → A의 받침에 따라 이/가를 붙인다. 표지 없는 {B}는 그대로 넣는다.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

HANGUL_BASE, HANGUL_END = 0xAC00, 0xD7A3
DIGIT_JONG = {"0": 21, "1": 8, "2": 0, "3": 16, "4": 0, "5": 0, "6": 1, "7": 8, "8": 8, "9": 0}  # 숫자를 읽을 때 마지막 소리의 받침(영·일·이·삼·사·오·육·칠·팔·구)

SINO = ["영", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"]
NATIVE_HOURS = {1: "한", 2: "두", 3: "세", 4: "네", 5: "다섯", 6: "여섯", 7: "일곱", 8: "여덟", 9: "아홉", 10: "열", 11: "열한", 12: "열두"}


def jong(word: str) -> int:
    """마지막 글자의 받침 번호(0 = 받침 없음, 8 = ㄹ)."""
    for ch in reversed(word):
        if HANGUL_BASE <= ord(ch) <= HANGUL_END:
            return (ord(ch) - HANGUL_BASE) % 28
        if ch.isdigit():
            return DIGIT_JONG[ch]
        if ch in " .,!?\"'":
            continue
        return 0
    return 0


def josa(word: str, kind: str) -> str:
    j = jong(word)
    table = {
        "이": ("이" if j else "가"), "을": ("을" if j else "를"), "은": ("은" if j else "는"), "와": ("과" if j else "와"),
        "로": ("로" if j in (0, 8) else "으로"), "예": ("이에요" if j else "예요"),
    }
    if kind not in table:
        raise KeyError(f"unknown particle marker: {kind}")
    return word + table[kind]


_FIELD = re.compile(r"\{(\w+)(?::(\w+))?\}")


def fill(template: str, ctx: dict[str, str]) -> str:
    def sub(m: re.Match) -> str:
        key, kind = m.group(1), m.group(2)
        value = ctx[key]
        return josa(value, kind) if kind else value

    return _FIELD.sub(sub, template)


def eojeol(sentence: str) -> int:
    return len(sentence.split())


def sino(n: int) -> str:
    """0~99를 한자어 수로(12 → 십이)."""
    if n < 10:
        return SINO[n]
    tens, ones = divmod(n, 10)
    return ("" if tens == 1 else SINO[tens]) + "십" + ("" if ones == 0 else SINO[ones])


NATIVE_TENS = {2: "스물", 3: "서른", 4: "마흔", 5: "쉰", 6: "예순", 7: "일흔", 8: "여든", 9: "아흔"}
NATIVE_ONES = {1: "한", 2: "두", 3: "세", 4: "네", 5: "다섯", 6: "여섯", 7: "일곱", 8: "여덟", 9: "아홉"}


@dataclass(frozen=True)
class V:
    """값 하나: 화면·음성 표기(text)와 정답으로 인정하는 말(accepted)."""
    text: str
    accepted: tuple[str, ...] = ()

    def forms(self) -> list[str]:
        out = []
        for f in (self.text, *self.accepted):
            if f not in out:
                out.append(f)
        return out


def word(text: str, *extra: str) -> V:
    return V(text, tuple(extra))


def time_v(hour: int, ampm: str | None = None) -> V:
    """'5시' 값. 인정 답: 5시, 다섯 시, 오후 5시, 오후 다섯 시(오전/오후가 정해진 경우)."""
    base = [f"{hour}시", f"{NATIVE_HOURS[hour]} 시"]
    if ampm:
        base += [f"{ampm} {hour}시", f"{ampm} {NATIVE_HOURS[hour]} 시"]
    return V(f"{hour}시", tuple(base))


def floor_v(n: int) -> V:
    return V(f"{n}층", (f"{n}층", f"{sino(n)} 층", f"{n} 층"))


def page_v(n: int) -> V:
    native = f"{NATIVE_TENS[n // 10]}{NATIVE_ONES[n % 10]}" if n % 10 and n >= 20 else (NATIVE_TENS.get(n // 10, ""))
    return V(f"{n}쪽", (f"{n}쪽", f"{n}", f"{sino(n)} 쪽", f"{native} 쪽" if native else f"{sino(n)} 쪽"))


def line_v(n: int) -> V:
    return V(f"{n}호선", (f"{n}호선", f"{sino(n)}호선", f"{n}"))


def exit_v(n: int) -> V:
    return V(f"{n}번", (f"{n}번", f"{n}", f"{sino(n)} 번", f"{n}번 출구", f"{n}번출구"))


def car_v(a: int, b: int) -> V:
    """칸 번호 a-b. 3-2, 3다시2, 삼다시이, 3의 2 같은 말하는 방식을 모두 인정한다(비교 전에 '다시'·'의'는 하이픈으로 바뀐다)."""
    return V(f"{a}-{b}", (f"{a}-{b}", f"{a}다시{b}", f"{SINO[a]}다시{SINO[b]}", f"{a}의 {b}", f"{SINO[a]}의 {SINO[b]}", f"{a}-{b}칸", f"{a}다시{b}칸"))


def tts_text(text: str) -> str:
    """음성으로 읽힐 문장. 'a-b칸'의 하이픈은 'a의 b칸'으로 바꿔 TTS가 빼기나 기호로 읽지 않게 한다(샘플로 읽는 방식을 확인한다)."""
    return re.sub(r"(\d)-(\d)", r"\1의 \2", text)


def digits_of(values: list[str]) -> list[str]:
    return [d for v in values for d in re.findall(r"\d", v)]


def confusable_digits(digits: list[str]) -> bool:
    """STT가 헷갈리기 쉬운 숫자 쌍이 한 지문 안에 함께 있으면 True(일/칠)."""
    s = set(digits)
    return {"1", "7"} <= s


@dataclass
class Slot:
    key: str
    q: str  # 질문 템플릿
    short: str
    long: str
    values: list[V]  # 바뀌지 않을 때 쓰는 값
    pairs: list[tuple[V, V]] = field(default_factory=list)  # (바뀌기 전, 바뀐 뒤). 바뀌는 슬롯만
    change_short: str = ""
    change_long: str = ""
    category: str = "object"  # 문제은행 answer_category


@dataclass
class Scenario:
    key: str
    label: str
    people: list[str]  # 이름이 필요한 자리(예: ["A", "B"])
    opening: str
    slots: list[Slot]  # slots[0]은 이름과 상황을 소개하는 첫 문장이라 항상 맨 앞
    constraint: object = None  # 한 지문 안 값 조합을 검사하는 함수(ctx -> bool)
