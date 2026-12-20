import json
from pathlib import Path

from activities.recall_answer.config import (
    QUESTIONS_PER_BLOCK,
    QUESTION_BANK_DIR,
    QUESTION_BANK_PATH,
)
from activities.recall_answer.schema import InformationUnit, Question, QuestionBank, Story

POOL_MAX_QUESTIONS = 8  # 시연 은행의 질문 풀에서 지문 하나에 둘 수 있는 질문 수 상한
QUESTION_TYPES = {"basic", "attribute", "relation_order"}
ANSWER_CATEGORIES = {"person", "place", "object", "attribute", "time", "number", "person_place"}
STORY_FIELDS = {
    "story_id",
    "text",
    "info_units",
    "word_count",
    "sentence_count",
}
STORY_OPTIONAL_FIELDS = {"audio_id", "duration_ms", "difficulty_metadata"}
QUESTION_FIELDS = {
    "question_id",
    "story_id",
    "order_in_block",
    "question_type",
    "answer_category",
    "question_text",
    "units",
}
QUESTION_OPTIONAL_FIELDS = {"confusables", "input_error_candidates", "difficulty_metadata"}


_UNSET = object()


def load_question_bank(path: Path | None = None, extra_dir=_UNSET) -> QuestionBank:
    """문제은행을 읽는다. 기본 파일(question_bank.json)에 더해 extra_dir(data/recall_answer/question_bank.d/)의 *.json도
    같은 형식({"stories": [...], "questions": [...]})으로 합쳐서 읽는다. 파일을 넣기만 하면 코드 수정 없이 지문이 늘어난다.
    path를 주지 않으면 지금 문제 세트(core/integration/question_sets)의 은행을 읽는다. 시연 은행은 지문마다 질문이 여럿(질문 풀)일 수 있다."""
    from core.integration import question_sets

    pool = False
    if path is None:
        from activities.recall_answer import config as recall_config

        if recall_config.BANK_SOURCE == "content_v2" and not question_sets.is_demo():
            path, extra_dir, pool = recall_config.CONTENT_V2_BANK_PATH, None, True  # 새 지문 은행: 지문마다 질문 풀에서 2개를 뽑는다
        elif question_sets.is_demo():
            path, extra_dir, pool = question_sets.DEMO_RECALL_BANK, None, True
        else:
            path = QUESTION_BANK_PATH
    if extra_dir is _UNSET:
        extra_dir = QUESTION_BANK_DIR
    with open(path, encoding="utf-8") as bank_file:
        raw = json.load(bank_file)
    if extra_dir is not None and Path(extra_dir).is_dir():
        for extra_path in sorted(Path(extra_dir).glob("*.json")):
            with open(extra_path, encoding="utf-8") as extra_file:
                extra = json.load(extra_file)
            _require(isinstance(extra, dict) and set(extra) == {"stories", "questions"},
                     f"{extra_path.name}: must contain only stories and questions")
            raw = {"stories": list(raw["stories"]) + list(extra["stories"]),
                   "questions": list(raw["questions"]) + list(extra["questions"])}
    return question_bank_from_dict(raw, allow_question_pool=pool)


def question_bank_from_dict(raw: dict, allow_question_pool: bool = False) -> QuestionBank:
    _require(isinstance(raw, dict), "bank root must be an object")
    _require(set(raw) == {"stories", "questions"}, "bank must contain only stories and questions")
    _require(isinstance(raw["stories"], list), "stories must be a list")
    _require(isinstance(raw["questions"], list), "questions must be a list")

    stories = [_story_from_dict(item) for item in raw["stories"]]
    questions = [_question_from_dict(item, allow_question_pool) for item in raw["questions"]]
    _validate_bank(stories, questions, allow_question_pool)
    return QuestionBank(stories, questions)


def _story_from_dict(data: dict) -> Story:
    _require(isinstance(data, dict), "each story must be an object")
    _require(STORY_FIELDS <= set(data), "story is missing required metadata")
    _require(set(data) <= STORY_FIELDS | STORY_OPTIONAL_FIELDS, "story has unknown fields")
    raw_units = data["info_units"]
    _require(isinstance(raw_units, list), "story info_units must be a list")
    info_units = []
    for unit in raw_units:
        if isinstance(unit, str):
            info_units.append(InformationUnit([unit]))
        else:
            _require(isinstance(unit, dict) and set(unit) == {"forms"}, "information unit must be text or a forms object")
            info_units.append(InformationUnit(unit["forms"]))
    story = Story.from_dict({**data, "info_units": [unit.to_dict() for unit in info_units]})
    _require(bool(story.story_id.strip()), "story_id must not be empty")
    _require(bool(story.text.strip()), f"story {story.story_id}: text must not be empty")
    _require(bool(story.info_units) and all(unit.forms and all(form.strip() for form in unit.forms) for unit in story.info_units), f"story {story.story_id}: info_units must not be empty")
    _require(story.duration_ms is None or story.duration_ms > 0, f"story {story.story_id}: duration_ms must be positive when available")
    _require(story.word_count > 0 and story.sentence_count > 0, f"story {story.story_id}: counts must be positive")
    return story


def _question_from_dict(data: dict, allow_question_pool: bool = False) -> Question:
    _require(isinstance(data, dict), "each question must be an object")
    _require(QUESTION_FIELDS <= set(data), "question is missing required answer metadata")
    _require(set(data) <= QUESTION_FIELDS | QUESTION_OPTIONAL_FIELDS, "question has unknown fields")
    _require(isinstance(data["units"], list), "question units must be a list")
    for unit in data["units"]:
        _require(isinstance(unit, dict), "each answer unit must be an object")
        _require(set(unit) <= {"unit_id", "canonical", "accepted", "pending_accepted"}, "answer unit has unknown fields")
        _require({"unit_id", "canonical", "accepted"} <= set(unit), "answer unit is missing required fields")
    question = Question.from_dict(data)
    _require(bool(question.question_id.strip()), "question_id must not be empty")
    _require(bool(question.question_text.strip()), f"question {question.question_id}: question_text must not be empty")
    _require(question.question_type in QUESTION_TYPES, f"question {question.question_id}: invalid question_type")
    _require(question.answer_category in ANSWER_CATEGORIES, f"question {question.question_id}: invalid answer_category")
    last_order = POOL_MAX_QUESTIONS if allow_question_pool else QUESTIONS_PER_BLOCK
    _require(question.order_in_block in range(1, last_order + 1), f"question {question.question_id}: order_in_block must be 1 or 2" if not allow_question_pool else f"question {question.question_id}: order_in_block must be 1..{POOL_MAX_QUESTIONS}")
    _require(bool(question.units), f"question {question.question_id}: units must not be empty")
    _require(bool(question.units), f"question {question.question_id}: units must not be empty")
    unit_ids = [unit.unit_id for unit in question.units]
    _require(len(set(unit_ids)) == len(unit_ids), f"question {question.question_id}: unit_id values must be unique")
    _require(all(unit.unit_id.strip() and unit.canonical.strip() for unit in question.units), f"question {question.question_id}: unit_id and canonical answer must not be empty")
    _require(all(unit.accepted and all(answer.strip() for answer in unit.accepted) for unit in question.units), f"question {question.question_id}: every unit needs accepted answers")
    _require(all(answer.strip() for answer in question.confusables + question.input_error_candidates), f"question {question.question_id}: candidate answers must not be empty")
    return question


def _validate_bank(stories: list[Story], questions: list[Question], allow_question_pool: bool = False) -> None:
    _require(len(stories) >= 1, "bank must contain at least one story")
    story_ids = [story.story_id for story in stories]
    question_ids = [question.question_id for question in questions]
    _require(len(set(story_ids)) == len(story_ids), "story_id values must be unique")
    _require(len(set(question_ids)) == len(question_ids), "question_id values must be unique")

    for question in questions:
        _require(question.story_id in set(story_ids), f"question {question.question_id}: unknown story_id")

    for story_id in story_ids:
        story_questions = [question for question in questions if question.story_id == story_id]
        if allow_question_pool:  # 질문 풀: 지문 하나에 질문이 2개 이상이고, 출제할 때 그중 2개를 무작위로 고른다
            _require(len(story_questions) >= QUESTIONS_PER_BLOCK, f"story {story_id}: expected at least two questions")
            _require(sorted(question.order_in_block for question in story_questions) == list(range(1, len(story_questions) + 1)),
                     f"story {story_id}: question order must be 1..n")
            continue
        _require(len(story_questions) == QUESTIONS_PER_BLOCK, f"story {story_id}: expected two questions")
        _require(sorted(question.order_in_block for question in story_questions) == [1, 2], f"story {story_id}: question order must be 1 and 2")


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)

def draw_questions(bank: QuestionBank, rng=None) -> QuestionBank:
    """질문 풀이 있는 은행(지문 하나에 질문이 2개보다 많음)에서 지문마다 질문 QUESTIONS_PER_BLOCK개를 무작위로 골라
    order_in_block을 1, 2로 다시 매긴 일반 형태의 은행을 돌려 준다. 질문이 이미 2개씩이면 은행을 그대로 돌려 준다."""
    import dataclasses
    import random

    rng = rng or random.Random()
    if all(sum(1 for q in bank.questions if q.story_id == s.story_id) <= QUESTIONS_PER_BLOCK for s in bank.stories):
        return bank
    chosen = []
    for story in bank.stories:
        pool = sorted((q for q in bank.questions if q.story_id == story.story_id), key=lambda q: q.order_in_block)
        changed = [q for q in pool if q.difficulty_metadata.get("has_change")]
        if changed:  # [v2] 지문에 바뀐 정보가 있으면 그 정보에 대한 질문을 하나는 꼭 낸다(변경 전 정보 응답을 관찰하려면 물어야 한다)
            first = rng.choice(changed)
            rest = [q for q in pool if q is not first]
            picked = sorted([first] + rng.sample(rest, min(QUESTIONS_PER_BLOCK - 1, len(rest))), key=lambda q: q.order_in_block)
        else:
            picked = sorted(rng.sample(pool, min(QUESTIONS_PER_BLOCK, len(pool))), key=lambda q: q.order_in_block)
        chosen += [dataclasses.replace(q, order_in_block=number) for number, q in enumerate(picked, start=1)]
    return QuestionBank(list(bank.stories), chosen)


def lookup_questions() -> list[Question]:
    """질문 id로 정답을 찾을 때(상담가 화면) 쓰는 목록: 일반 은행 + 시연 은행(질문 풀 전체)."""
    from core.integration import question_sets

    questions: list[Question] = []
    for path, extra, pool in ((QUESTION_BANK_PATH, QUESTION_BANK_DIR, False), (question_sets.DEMO_RECALL_BANK, None, True)):
        if Path(path).is_file():
            questions += load_question_bank(path, extra).questions if not pool else _load_pool(path).questions
    return questions


def _load_pool(path: Path) -> QuestionBank:
    with open(path, encoding="utf-8") as bank_file:
        return question_bank_from_dict(json.load(bank_file), allow_question_pool=True)
