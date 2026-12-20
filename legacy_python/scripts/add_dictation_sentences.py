"""받아 말하기 문장을 추가한다: 텍스트 파일(한 줄에 `문장ID|문장|난이도(1~5)`)을 읽어 data/question_bank.d/<파일이름>.json 으로 만든다.

실행: python -m scripts.add_dictation_sentences new_sentences.txt
만들어진 파일은 다음 실행부터 코드 수정 없이 문제 은행에 합쳐진다(문장ID는 기존과 겹치면 안 된다).
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from activities.dictation.question_bank import EXTRA_QUESTION_BANK_DIR, load_question_bank
from scripts.build_question_bank import build_sentence


def main(argv: list[str]) -> None:
    source = Path(argv[1])
    existing = {s.sentence_id for s in load_question_bank()}
    sentences = []
    for number, line in enumerate(source.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip() or line.startswith("#"):
            continue
        sentence_id, text, level = [part.strip() for part in line.split("|")]
        if sentence_id in existing:
            raise SystemExit(f"{number}번째 줄: 문장ID {sentence_id}가 이미 있습니다")
        sentences.append(build_sentence(sentence_id, text, int(level)))
    EXTRA_QUESTION_BANK_DIR.mkdir(parents=True, exist_ok=True)
    target = EXTRA_QUESTION_BANK_DIR / f"{source.stem}.json"
    target.write_text(json.dumps([s.to_dict() for s in sentences], ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{len(sentences)}개 문장을 {target}에 저장했습니다.")


if __name__ == "__main__":
    main(sys.argv)
