"""문제 은행 샘플 데이터(20문항) 생성 스크립트.

문장의 pos_role(수식어/체언/용언/기능어)은 Kiwi 형태소 분석 결과를 바탕으로 자동
태깅한다(activities.dictation.pos_tagging.estimate_pos_role). 새 문장을 추가하려면
SENTENCES 리스트에 (sentence_id, text, difficulty_level)을 추가하고 다시 실행하면 된다.

실행: python -m scripts.build_question_bank
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from activities.dictation.pos_tagging import estimate_pos_role
from activities.dictation.question_bank import save_question_bank
from activities.dictation.schema import Sentence, Word

# difficulty_level: 1~5. 문장 길이(짧음 3~4/중간 5~7/김 8단어 이상)와 대략 비례하게
# 두되, 정확히 1:1로 맞추지는 않는다(스펙 4번: 길이와 난이도를 각각 다양하게 분포).
SENTENCES: list[tuple[str, str, int]] = [
    # 짧은 문장 (3~4단어)
    ("S001", "노란 나비가 날아간다.", 1),
    ("S002", "작은 강아지가 크게 짖는다.", 1),
    ("S003", "빨간 사과를 맛있게 먹었다.", 1),
    ("S004", "하얀 눈이 조용히 내린다.", 2),
    ("S005", "아이가 크게 웃었다.", 2),
    ("S006", "예쁜 꽃이 활짝 피었다.", 2),
    ("S007", "동생이 우유를 마셨다.", 2),
    # 중간 문장 (5~7단어)
    ("S008", "노란 모자를 쓴 아이가 뛰어간다.", 3),
    ("S009", "커다란 강아지가 공원에서 신나게 뛰었다.", 3),
    ("S010", "작은 새 한 마리가 나뭇가지에 앉았다.", 3),
    ("S011", "엄마가 따뜻한 수프를 맛있게 끓였다.", 3),
    ("S012", "파란 하늘 위로 하얀 구름이 흘러간다.", 4),
    ("S013", "아이들이 운동장에서 즐겁게 축구를 했다.", 4),
    ("S014", "할머니가 오래된 사진첩을 천천히 넘겼다.", 4),
    # 긴 문장 (8단어 이상)
    ("S015", "노란 우산을 든 소녀가 비 오는 거리를 천천히 걸어갔다.", 4),
    ("S016", "커다란 배낭을 멘 등산객이 가파른 산길을 조심스럽게 올라갔다.", 5),
    ("S017", "작은 마을에 살던 소년이 처음으로 기차를 타고 도시로 떠났다.", 5),
    ("S018", "따뜻한 봄바람이 불자 아이들이 공원으로 나와 신나게 뛰어놀았다.", 5),
    ("S019", "늙은 어부가 낡은 배를 타고 이른 아침 바다로 나갔다.", 5),
    ("S020", "빨간 지붕 아래 살던 가족이 새로운 집으로 이사를 갔다.", 5),
]


def build_sentence(sentence_id: str, text: str, difficulty_level: int) -> Sentence:
    tokens = text.split()
    words = []
    for i, token in enumerate(tokens, start=1):
        surface_form = token.rstrip(".?!")
        pos_role = estimate_pos_role(surface_form)
        words.append(Word(word_id=f"w{i}", surface_form=surface_form, pos_role=pos_role))
    return Sentence(
        sentence_id=sentence_id,
        text=text,
        word_count=len(words),
        difficulty_level=difficulty_level,
        words=words,
    )


def main() -> None:
    sentences = [build_sentence(sid, text, level) for sid, text, level in SENTENCES]
    save_question_bank(sentences)
    print(f"{len(sentences)}개 문항을 문제 은행에 저장했습니다.")


if __name__ == "__main__":
    main()
