from functools import lru_cache

from kiwipiepy import Kiwi

from activities.dictation.schema import PosRole

# 어절의 마지막 형태소 태그를 기준으로 4분류 중 하나를 추정한다.
# - modifier (수식어: 관형어/부사어): 관형형 어미(ETM), 관형사(MM), 부사형 어미(EC)로 끝나거나
#   단독 부사(MAG)인 경우. 예: 노란(VA+ETM), 쓴(VV+ETM), 헌(MM), 크게(VA+EC)
# - head_verb (용언/서술어): 문장 종결 어미(EF)로 끝나는 경우. 예: 뛰어간다(VV+EF)
# - head_noun (체언): 명사/대명사에 조사가 붙거나 단독으로 쓰인 경우. 예: 모자를(NNG+JKO)
# - function (기능어): 감탄사/접속부사 등 단독 기능어. 예: 그리고, 하지만
_MODIFIER_END_TAGS = {"ETM", "MM"}
_HEAD_NOUN_PARTICLE_TAGS = {"JKS", "JKO", "JKB", "JKG", "JKC", "JX", "JC"}
_NOUN_TAGS = {"NNG", "NNP", "NP", "NNB"}
_FUNCTION_START_TAGS = {"IC", "MAJ"}


@lru_cache(maxsize=1)
def _kiwi() -> Kiwi:
    return Kiwi()


def _has_predicate_stem(tags: list[str]) -> bool:
    return any(tag.startswith("VV") or tag.startswith("VA") or tag.startswith("XSA") or tag.startswith("XSV") for tag in tags)


def estimate_pos_role(surface_form: str) -> PosRole:
    """어절(surface_form) 1개를 형태소 분석해 4가지 역할 중 하나로 추정한다."""
    analyses = _kiwi().analyze(surface_form)
    if not analyses:
        return "head_noun"

    tokens = analyses[0][0]
    if not tokens:
        return "head_noun"

    tags = [t.tag for t in tokens]
    last_tag = tags[-1]

    if last_tag in _MODIFIER_END_TAGS:
        return "modifier"
    if last_tag == "EC" and _has_predicate_stem(tags):
        return "modifier"  # 부사형 어미로 끝나는 부사어 (예: 맛있게, 빠르게)
    if len(tags) == 1 and tags[0] == "MAG":
        return "modifier"  # 단독 부사 (예: 높이, 빨리)
    if last_tag == "EF":
        return "head_verb"
    if last_tag in _HEAD_NOUN_PARTICLE_TAGS:
        return "head_noun"
    if tags[0] in _FUNCTION_START_TAGS:
        return "function"
    if any(tag in _NOUN_TAGS for tag in tags):
        return "head_noun"
    if _has_predicate_stem(tags):
        return "head_verb"
    return "head_noun"
