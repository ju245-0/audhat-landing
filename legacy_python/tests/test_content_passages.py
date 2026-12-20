"""Phase 3 정적 지문 파일(content/)이 규칙을 지키는지, 저장된 파일이 생성 스크립트의 현재 출력과 같은지, 새 오류 유형이 동작하는지 확인한다."""
import itertools
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from activities.recall_answer.question_bank import question_bank_from_dict  # noqa: E402
from activities.recall_answer.scoring import score_response  # noqa: E402
from core import difficulty  # noqa: E402
from scripts import build_passages as bp  # noqa: E402
from scripts.content.passage_lib import confusable_digits, digits_of, eojeol, josa, jong  # noqa: E402

NARR = json.loads((ROOT / "content" / "recall_answer_v2" / "passages.json").read_text(encoding="utf-8"))
COLL = json.loads((ROOT / "content" / "listening_in_noise_v2" / "passages.json").read_text(encoding="utf-8"))


def test_saved_files_equal_the_current_generator_output():
    narrative_items, colloquial_items = bp.generate()
    assert json.loads(json.dumps(bp.as_bank(narrative_items), ensure_ascii=False)) == NARR
    assert json.loads(json.dumps(bp.as_bank(colloquial_items), ensure_ascii=False)) == COLL


@pytest.mark.parametrize("word,kind,expected", [("준호", "이", "준호가"), ("서연", "이", "서연이"), ("민재", "와", "민재와"), ("서연", "와", "서연과"),
                                                ("도서관", "로", "도서관으로"), ("카페", "로", "카페로"), ("금요일", "로", "금요일로"), ("5시", "로", "5시로"),
                                                ("5호선", "로", "5호선으로"), ("3층", "로", "3층으로"), ("사전", "을", "사전을"), ("우산", "을", "우산을"),
                                                ("의자", "이", "의자가"), ("노트북", "은", "노트북은"), ("자료 조사", "예", "자료 조사예요"), ("월요일", "예", "월요일이에요")])
def test_particles_follow_the_final_consonant(word, kind, expected):
    assert josa(word, kind) == expected


def test_digit_final_consonants_for_particles():
    assert jong("1") == 8 and jong("2") == 0 and jong("3") != 0  # 일(ㄹ), 이, 삼(ㅁ)


def test_narrative_bank_loads_with_the_existing_question_bank_loader_as_a_pool():
    bank = question_bank_from_dict(NARR, allow_question_pool=True)
    assert len(bank.stories) == 60 and all(3 <= sum(1 for q in bank.questions if q.story_id == s.story_id) <= 4 for s in bank.stories)


def test_every_scenario_has_at_least_two_passages_per_level_and_follows_the_level_table():
    count = Counter()
    for s in NARR["stories"]:
        md = s["difficulty_metadata"]
        count[(md["scenario"], md["level"])] += 1
        params = difficulty.level_params("recall_answer", md["level"])
        assert md["info_items"] == params["info_items"] and md["mid_passage_changes"] == params["mid_passage_changes"] and md["sentence_length"] == params["sentence_length"]
        assert len(md["changed_slots"]) == md["mid_passage_changes"]
    scenarios = {"phone", "meeting", "delivery", "hospital", "class", "subway"}
    assert {k[0] for k in count} == scenarios and all(count[(sc, lv)] >= 2 for sc in scenarios for lv in range(1, 6))


def sentences(text):
    return [x for x in re.split(r"(?<=[.?!])\s+", text) if x]


def test_sentence_counts_and_lengths_follow_the_rules():
    for s in NARR["stories"]:
        md = s["difficulty_metadata"]
        parts = sentences(s["text"])
        assert 4 <= len(parts) <= 6 and len(parts) == s["sentence_count"], s["story_id"]
        lo, hi = (10, 12) if md["sentence_length"] == "long" else (6, 8)
        assert all(lo <= eojeol(p) <= hi for p in parts), (s["story_id"], [(eojeol(p), p) for p in parts if not lo <= eojeol(p) <= hi])
    # L5는 변경 2개로 문장이 6개일 수 있다(4~5문장 기준의 예외, 보고서에 기록)
    assert all(len(sentences(s["text"])) <= 5 for s in NARR["stories"] if s["difficulty_metadata"]["level"] < 5)


def test_information_order_varies_within_each_scenario_and_level():
    by = defaultdict(list)
    for s in NARR["stories"]:
        md = s["difficulty_metadata"]
        by[(md["scenario"], md["level"])].append(tuple(md["slot_order"][1:]))
    assert all(len(set(orders)) == len(orders) for orders in by.values())  # 같은 시나리오·레벨의 두 지문은 정보 순서가 다르다
    per_scenario = defaultdict(set)
    for (sc, _lv), orders in by.items():
        per_scenario[sc] |= set(orders)
    assert all(len(v) >= 4 for v in per_scenario.values())


def test_a_change_always_comes_after_the_original_value_and_pre_change_values_are_stored():
    for bank in (NARR, COLL):
        qs = defaultdict(list)
        for q in bank["questions"]:
            qs[q["story_id"]].append(q)
        for s in bank["stories"]:
            md = s["difficulty_metadata"]
            text = s["text"]
            for slot in md["changed_slots"]:
                values = md["values"][slot]
                assert values["pre_change"] and values["final"] != values["pre_change"]
                tts_pre, tts_new = values["pre_change"], values["final"]
                # 바뀌기 전 값은 바뀐 값보다 먼저 나온다(숫자 값은 시각 표기 '5시'에서 '시'가 겹칠 수 있어 문장 순서로 확인)
                sent_pre = next(i for i, p in enumerate(sentences(text)) if tts_pre in p)
                sent_new = max(i for i, p in enumerate(sentences(text)) if tts_new in p)
                assert sent_pre <= sent_new, (s["story_id"], slot)
            for q in qs[s["story_id"]]:
                meta = q["difficulty_metadata"]
                if q["difficulty_metadata"]["slot"] in md["changed_slots"]:
                    assert meta["has_change"] and meta["pre_change_value"] and meta["pre_change_accepted"]
                    assert not set(meta["pre_change_accepted"]) & set(q["units"][0]["accepted"])
                else:
                    assert not meta["has_change"] and meta["pre_change_accepted"] == []


def test_values_in_a_passage_are_stt_safe():
    for bank in (NARR, COLL):
        for s in bank["stories"]:
            vals = [t for v in s["difficulty_metadata"]["values"].values() for t in (v["final"], v["pre_change"] or "")]
            assert not confusable_digits(digits_of(vals)), s["story_id"]  # 1과 7이 한 지문에 함께 나오지 않는다
            for v in s["difficulty_metadata"]["values"].values():
                if v["pre_change"]:
                    assert not set(digits_of([v["final"]])) & set(digits_of([v["pre_change"]]))  # 바뀐 전후 값이 같은 숫자를 쓰지 않는다


def test_car_numbers_are_in_the_allowed_range_and_accept_the_spoken_variants():
    cars = [q for bank in (NARR, COLL) for q in bank["questions"] if q["difficulty_metadata"]["slot"] == "car"]
    assert cars
    for q in cars:
        m = re.fullmatch(r"(\d)-(\d)", q["units"][0]["canonical"])
        assert m and 1 <= int(m.group(1)) <= 8 and 1 <= int(m.group(2)) <= 4
        a, b = m.groups()
        accepted = set(q["units"][0]["accepted"])
        assert {f"{a}-{b}", f"{a}다시{b}", f"{a}의 {b}"} <= accepted and any("다시" in x and not x[0].isdigit() for x in accepted)
    exits = [int(q["units"][0]["canonical"].rstrip("번")) for bank in (NARR, COLL) for q in bank["questions"] if q["difficulty_metadata"]["slot"] == "exit"]
    assert exits and all(1 <= e <= 8 for e in exits)


def test_people_are_called_by_name_and_no_unfilled_slots_remain():
    for bank in (NARR, COLL):
        for s in bank["stories"]:
            assert "{" not in s["text"] and "}" not in s["text"] and "  " not in s["text"], s["story_id"]
        for q in bank["questions"]:
            assert "{" not in q["question_text"] and q["units"][0]["canonical"] in q["units"][0]["accepted"]


def test_colloquial_passages_are_spoken_style_with_identity_first_and_a_change_cue():
    stories = COLL["stories"]
    assert len(stories) == 12 and Counter(s["difficulty_metadata"]["scenario"] for s in stories) == {k: 2 for k in ("phone", "meeting", "delivery", "hospital", "class", "subway")}
    for s in stories:
        md = s["difficulty_metadata"]
        assert md["style"] == "spoken_2nd_person" and md["slot_order"][0] in ("who", "team", "company", "hosp", "subject", "cur")  # 말하는 사람이 첫 문장에 밝혀진다
        assert (md["info_items"], md["mid_passage_changes"], md["sentence_length"]) == (4, 1, "short")
        assert md["change_cue"] in s["text"] and md["status"] == "draft_unreviewed"
    pairs = defaultdict(list)
    for s in stories:
        pairs[s["difficulty_metadata"]["scenario"]].append(tuple(s["difficulty_metadata"]["slot_order"]))
    assert all(a != b for a, b in pairs.values())  # 같은 시나리오의 두 지문은 정보 순서가 다르다


def test_colloquial_values_do_not_reuse_the_narrative_object_place_and_time_pools():
    from scripts.content import colloquial, narrative

    def pool(mod, keys):
        out = set()
        for sc in mod.SCENARIOS:
            for slot in sc.slots:
                if slot.key in keys:
                    out |= {v.text for v in slot.values} | {v.text for pair in slot.pairs for v in pair}
        return out

    assert not pool(narrative, {"item", "bring", "place", "room", "task"}) & pool(colloquial, {"item", "bring", "place", "room", "task", "where"})
    narr_hours = pool(narrative, {"time"})
    assert not {"2시", "3시", "4시", "5시", "6시", "8시", "9시"} & {v for v in pool(colloquial, {"time"})}  # 구어체는 낮·오전 시간대
    assert narr_hours


def question_for(bank, qid):
    qb = question_bank_from_dict(bank, allow_question_pool=True)
    q = next(x for x in qb.questions if x.question_id == qid)
    return q, next(s for s in qb.stories if s.story_id == q.story_id)


def test_pre_change_and_cross_info_errors_in_recall_scoring_with_the_new_bank():
    story = next(s for s in NARR["stories"] if s["difficulty_metadata"]["scenario"] == "delivery" and s["difficulty_metadata"]["level"] == 3)
    q = next(x for x in NARR["questions"] if x["story_id"] == story["story_id"] and x["difficulty_metadata"]["has_change"])
    question, st = question_for(NARR, q["question_id"])
    pre = q["difficulty_metadata"]["pre_change_accepted"][0]
    assert score_response(question, st, q["units"][0]["canonical"]).status == "correct"
    assert score_response(question, st, pre).error_type == "pre_change"
    other = next(x for x in NARR["questions"] if x["story_id"] == story["story_id"] and x["question_id"] != q["question_id"])
    assert score_response(question, st, other["units"][0]["canonical"]).error_type == "cross_info"
    assert score_response(question, st, "전혀없는말").error_type == "not_mentioned"


def test_old_banks_still_report_mentioned_other_and_number_variants_normalize():
    from activities.recall_answer.normalization import normalize_answer

    assert normalize_answer("3 다시 2") == normalize_answer("3-2") == "3-2" and normalize_answer("3의 2") == "3-2"
    assert normalize_answer("2호선") == "2호선" and normalize_answer("삼다시이") == "삼다시이"  # 한글 수는 허용 답 목록으로 처리한다
    story = next(s for s in NARR["stories"] if s["difficulty_metadata"]["scenario"] == "subway" and s["difficulty_metadata"]["level"] == 5)
    car = next(q for q in NARR["questions"] if q["story_id"] == story["story_id"] and q["difficulty_metadata"]["slot"] == "car")
    question, st = question_for(NARR, car["question_id"])
    canonical = car["units"][0]["canonical"]
    a, b = canonical.split("-")
    for spoken in (canonical, f"{a}다시{b}", f"{a}의 {b}", f"{a} 다시 {b}"):
        assert score_response(question, st, spoken).status == "correct", spoken


def test_draw_questions_always_asks_the_changed_information_when_the_passage_has_one():
    import random

    from activities.recall_answer.question_bank import draw_questions

    bank = question_bank_from_dict(NARR, allow_question_pool=True)
    for seed in range(5):
        drawn = draw_questions(bank, random.Random(seed))
        for s in drawn.stories:
            asked = [q for q in drawn.questions if q.story_id == s.story_id]
            assert len(asked) == 2
            if s.difficulty_metadata["changed_slots"]:
                assert any(q.difficulty_metadata["has_change"] for q in asked), s.story_id


def test_bank_source_switches_default_to_the_current_banks_and_can_point_at_the_new_content(monkeypatch):
    from activities.listening_in_noise import config as lin_config, scoring as lin_scoring
    from activities.recall_answer import config as recall_config
    from activities.recall_answer.question_bank import load_question_bank

    assert recall_config.BANK_SOURCE == "v1" and lin_config.PASSAGE_SOURCE == "sample"  # 사용자 검토 전에는 연결하지 않는다
    assert len(lin_scoring.load_bank()[0]) == 3
    monkeypatch.setattr(lin_config, "PASSAGE_SOURCE", "content_v2")
    assert len(lin_scoring.load_bank()[0]) == 12
    monkeypatch.setattr(recall_config, "BANK_SOURCE", "content_v2")
    bank = load_question_bank()
    assert len(bank.stories) == 60 and bank.stories[0].difficulty_metadata["v2"] is True
