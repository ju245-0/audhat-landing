"""소음 속 듣기 답변 채점. 기억하고 답변하기의 채점(정규화, 허용 답 목록, 시간 제한)을 그대로 쓰고, v2 오류 유형 2개를 덧붙인다.

- pre_change: 바뀌기 전 값으로 답함(질문의 difficulty_metadata.pre_change_accepted에 저장된 값).
- cross_info: 같은 지문의 다른 정보로 답함(기억하고 답변하기의 mentioned_other를 v2 이름으로 바꾼 것).
- 번호처럼 '3-2' 꼴 답은 '3다시2', '3의 2'를 하이픈으로 바꿔 비교한다(음성 인식이 이렇게 받아 적는다).
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from activities.listening_in_noise import config
from activities.recall_answer.normalization import normalize_answer
from activities.recall_answer.schema import Question, Story
from activities.recall_answer.scoring import ScoreResult, score_response

_HYPHEN = re.compile(r"(?<=\d)\s*(?:다시|의|-)\s*(?=\d)")


def normalize_number_answer(text: str) -> str:
    """'3 다시 2', '3의 2' → '3-2'. 숫자 사이의 '다시/의'만 바꾼다."""
    return _HYPHEN.sub("-", text)


def load_bank(source: str | None = None) -> tuple[list[Story], list[Question]]:
    """config.PASSAGE_SOURCE에 따라 지문을 읽는다(검토 전에는 샘플)."""
    source = source or config.PASSAGE_SOURCE
    if source == "content_v2":
        return load_samples(Path(__file__).resolve().parents[2] / config.CONTENT_V2_FILE)
    return load_samples()


def load_samples(path: str | Path | None = None) -> tuple[list[Story], list[Question]]:
    p = Path(path) if path else Path(__file__).with_name(config.SAMPLE_PASSAGES_FILE)
    doc = json.loads(p.read_text(encoding="utf-8"))
    return [Story.from_dict(s) for s in doc["stories"]], [Question.from_dict(q) for q in doc["questions"]]


def _core(question: Question, story: Story, response_text: str, auto_submitted: bool) -> tuple[ScoreResult, str | None]:
    cleaned = normalize_number_answer(response_text)
    # 허용 답도 같은 규칙으로 맞춘 사본으로 비교한다(문제은행 원본은 건드리지 않는다)
    q = Question.from_dict(question.to_dict())
    for unit in q.units:
        unit.accepted = [normalize_number_answer(a) for a in unit.accepted]
        unit.canonical = normalize_number_answer(unit.canonical)
    res: ScoreResult = score_response(q, story, cleaned, auto_submitted=auto_submitted)
    error_type = res.error_type
    if res.status in ("incorrect", "partial"):
        pre = {normalize_answer(normalize_number_answer(a)) for a in question.difficulty_metadata.get("pre_change_accepted", [])}
        if any(u in pre for u in res.response_units):
            error_type = "pre_change"
        elif error_type == "mentioned_other":
            error_type = "cross_info"
    return res, error_type


def score_answer(question: Question, story: Story, response_text: str, *, auto_submitted: bool = False) -> dict:
    """채점 결과 dict. error_type은 v2 이름(pre_change, cross_info)을 쓴다."""
    res, error_type = _core(question, story, response_text, auto_submitted)
    return {
        "status": res.status, "error_type": error_type, "score": res.score, "response_text_raw": response_text, "response_units": res.response_units,
        "matched_units": res.matched_units, "extra_units": res.extra_units, "needs_review": res.needs_review,
        "has_change": bool(question.difficulty_metadata.get("has_change")), "scoring_version": config.SCORING_VERSION,
    }


def score_result(question: Question, story: Story, response_text: str, *, auto_submitted: bool = False) -> ScoreResult:
    """기억하고 답변하기 창이 쓰는 형태(ScoreResult)로 돌려 주는 채점. 오류 유형만 v2 이름(pre_change, cross_info)으로 바꾼다."""
    import dataclasses

    res, error_type = _core(question, story, response_text, auto_submitted)
    return dataclasses.replace(res, error_type=error_type, response_text_raw=response_text)
