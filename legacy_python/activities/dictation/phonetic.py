HANGUL_BASE = 0xAC00
HANGUL_LAST = 0xD7A3

CHOSUNG = list("ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ")
JUNGSUNG = list("ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ")
JONGSUNG = [""] + list("ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ")

# 자모 편집거리 임계값: 전체 자모 길이(두 단어 중 긴 쪽) 대비 비율. 이 비율 이하면 발음 유사로 간주.
# 예: "아이가"->"아이" (조사 탈락, 자모 거리 2/6=33%)도 발음 유사로 잡히도록 30%보다 여유를 뒀다.
PHONETIC_SIMILARITY_THRESHOLD_RATIO = 0.4


def decompose_to_jamo(text: str) -> str:
    """한글 어절을 초성/중성/종성 단위로 분해한 문자열로 바꾼다. 한글이 아닌 문자는 그대로 둔다."""
    result: list[str] = []
    for ch in text:
        code = ord(ch)
        if HANGUL_BASE <= code <= HANGUL_LAST:
            offset = code - HANGUL_BASE
            cho = offset // (21 * 28)
            jung = (offset % (21 * 28)) // 28
            jong = offset % 28
            result.append(CHOSUNG[cho])
            result.append(JUNGSUNG[jung])
            if JONGSUNG[jong]:
                result.append(JONGSUNG[jong])
        else:
            result.append(ch)
    return "".join(result)


def levenshtein_distance(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)

    previous_row = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        current_row = [i] + [0] * len(b)
        for j, cb in enumerate(b, start=1):
            insert_cost = current_row[j - 1] + 1
            delete_cost = previous_row[j] + 1
            substitute_cost = previous_row[j - 1] + (0 if ca == cb else 1)
            current_row[j] = min(insert_cost, delete_cost, substitute_cost)
        previous_row = current_row
    return previous_row[-1]


def is_phonetically_similar(
    word_a: str,
    word_b: str,
    threshold_ratio: float = PHONETIC_SIMILARITY_THRESHOLD_RATIO,
) -> bool:
    """두 단어의 자모 시퀀스 편집거리가 임계값 이내면 발음 유사로 판정한다."""
    jamo_a = decompose_to_jamo(word_a)
    jamo_b = decompose_to_jamo(word_b)
    if not jamo_a and not jamo_b:
        return True

    distance = levenshtein_distance(jamo_a, jamo_b)
    threshold = threshold_ratio * max(len(jamo_a), len(jamo_b))
    return distance <= threshold


# 연음(표준발음법 13항) 대상 홑받침만 매핑한다. "일은"(ㄹ받침+ㅇ초성) -> "이른" 같은
# 케이스를 잡기 위한 것. 겹받침(ㄳ,ㄵ,ㄺ 등)은 연음 시 자음이 쪼개지는 경우가 있고
# (예: 값이->갑씨), ㅇ/ㅎ받침은 뒤 자음에 따라 결과가 갈리는 예외가 많아서
# 이번 범위에서는 다루지 않는다 — 섣불리 잘못 바꾸는 것보다 안 바꾸는 게 안전하다.
_SIMPLE_JONGSUNG_LIAISON = {
    "ㄱ": "ㄱ", "ㄲ": "ㄲ", "ㄴ": "ㄴ", "ㄷ": "ㄷ", "ㄹ": "ㄹ", "ㅁ": "ㅁ",
    "ㅂ": "ㅂ", "ㅅ": "ㅅ", "ㅆ": "ㅆ", "ㅈ": "ㅈ", "ㅊ": "ㅊ", "ㅋ": "ㅋ",
    "ㅌ": "ㅌ", "ㅍ": "ㅍ",
}
_CHOSUNG_INDEX = {ch: i for i, ch in enumerate(CHOSUNG)}
_EUNG_CHOSUNG = "ㅇ"

# 구개음화(표준발음법 17항): 받침 ㄷ,ㅌ 뒤에 모음 "이"가 오면 일반 연음이 아니라
# ㅈ,ㅊ으로 바뀌어 넘어간다 (굳이->구지, 밭이->바치). ㄷ,ㅌ은 이 규칙이 먼저 적용되고,
# "이"가 아닌 다른 모음이 뒤따를 때만 위의 일반 연음(_SIMPLE_JONGSUNG_LIAISON)을 쓴다.
_PALATALIZATION = {"ㄷ": "ㅈ", "ㅌ": "ㅊ"}
_I_JUNGSUNG = "ㅣ"


def to_standard_pronunciation(text: str) -> str:
    """연음법칙(13항)+구개음화(17항)만 적용한 간이 표준발음 변환. 예: "일은" -> "이른".

    받침이 있는 음절 바로 뒤에 초성이 없는(ㅇ) 음절이 오면 받침이 뒤 음절 초성으로
    넘어간다(단, ㄷ/ㅌ받침+"이"는 구개음화가 우선 적용됨). 홑받침만 다루며, 대상이
    아닌 문자는 그대로 둔다.
    """
    syllables: list = []
    for ch in text:
        code = ord(ch)
        if HANGUL_BASE <= code <= HANGUL_LAST:
            offset = code - HANGUL_BASE
            cho = offset // (21 * 28)
            jung = (offset % (21 * 28)) // 28
            jong = offset % 28
            syllables.append([cho, jung, jong])
        else:
            syllables.append(ch)

    for i in range(len(syllables) - 1):
        current, nxt = syllables[i], syllables[i + 1]
        if not isinstance(current, list) or not isinstance(nxt, list):
            continue
        if CHOSUNG[nxt[0]] != _EUNG_CHOSUNG:
            continue

        jongsung_letter = JONGSUNG[current[2]]
        if jongsung_letter in _PALATALIZATION and JUNGSUNG[nxt[1]] == _I_JUNGSUNG:
            nxt[0] = _CHOSUNG_INDEX[_PALATALIZATION[jongsung_letter]]
            current[2] = 0
        elif jongsung_letter in _SIMPLE_JONGSUNG_LIAISON:
            nxt[0] = _CHOSUNG_INDEX[_SIMPLE_JONGSUNG_LIAISON[jongsung_letter]]
            current[2] = 0

    result = []
    for item in syllables:
        if isinstance(item, list):
            cho, jung, jong = item
            result.append(chr(HANGUL_BASE + (cho * 21 + jung) * 28 + jong))
        else:
            result.append(item)
    return "".join(result)
