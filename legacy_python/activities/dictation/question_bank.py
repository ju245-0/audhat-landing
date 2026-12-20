import json
from pathlib import Path

from activities.dictation.schema import Sentence

DEFAULT_QUESTION_BANK_PATH = Path(__file__).resolve().parents[2] / "data" / "question_bank.json"
EXTRA_QUESTION_BANK_DIR = Path(__file__).resolve().parents[2] / "data" / "question_bank.d"


_UNSET = object()


def load_question_bank(path: Path | None = None, extra_dir=_UNSET) -> list[Sentence]:
    """문장 은행을 읽는다. 기본 파일(data/question_bank.json)에 더해 extra_dir(data/question_bank.d/)의 *.json도 같은 형식(문장 목록)으로
    합쳐서 읽는다. 문장을 추가할 때는 코드를 고치지 않고 파일만 넣으면 된다(sentence_id는 겹치면 안 된다).
    path를 주지 않으면 지금 문제 세트(core/integration/question_sets)의 은행을 읽는다: 일반 = 위의 기본 은행, 시연 = demo_content/ 의 시연 은행만."""
    from core.integration import question_sets

    if path is None:
        if question_sets.is_demo():
            path, extra_dir = question_sets.DEMO_DICTATION_BANK, None  # 시연 모드는 시연 문장만(일반 문제은행·question_bank.d와 합치지 않는다)
        else:
            path = DEFAULT_QUESTION_BANK_PATH
    if extra_dir is _UNSET:
        extra_dir = EXTRA_QUESTION_BANK_DIR
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    if extra_dir is not None and Path(extra_dir).is_dir():
        for extra_path in sorted(Path(extra_dir).glob("*.json")):
            with open(extra_path, encoding="utf-8") as f:
                raw = list(raw) + list(json.load(f))
    sentences = [Sentence.from_dict(item) for item in raw]
    ids = [s.sentence_id for s in sentences]
    duplicated = sorted({i for i in ids if ids.count(i) > 1})
    if duplicated:
        raise ValueError(f"sentence_id가 겹칩니다: {duplicated}")
    return sentences


def save_question_bank(sentences: list[Sentence], path: Path = DEFAULT_QUESTION_BANK_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump([s.to_dict() for s in sentences], f, ensure_ascii=False, indent=2)


def load_lookup_sentences() -> list[Sentence]:
    """문장 id로 원문을 찾을 때(기록 분석·상담가 화면) 쓰는 목록: 일반 은행 + 시연 은행. 지금 문제 세트와 상관없이 지난 기록의 문장을 찾을 수 있다."""
    from core.integration import question_sets

    sentences = []
    for path, extra in ((DEFAULT_QUESTION_BANK_PATH, EXTRA_QUESTION_BANK_DIR), (question_sets.DEMO_DICTATION_BANK, None)):
        if Path(path).is_file():
            sentences += load_question_bank(path, extra)
    return sentences
