"""Makes the stimulus banks of the three text / speech activities (step 7) from legacy_python/ (READ ONLY):
  src/stimuli/legacy/dictation.sentences.json         regular (data/question_bank.json) + demo (demo_content/dictation/question_bank.json)
  src/stimuli/legacy/recall_answer.bank.json          regular (data/recall_answer/question_bank.json) + demo (demo_content/recall_answer/question_bank.json)
  src/stimuli/legacy/listening_in_noise.bank.json     the sample passages (activities/listening_in_noise/passages.sample.json) + babble sentences
Run from the repo root:  PYTHONDONTWRITEBYTECODE=1 python tools/py/make_step7_data.py
Plain stimulus text only (no participant data). Information units given as plain strings are turned into {"forms": [...]} exactly like the legacy loader does.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LEGACY = ROOT / "legacy_python"
OUT = ROOT / "src" / "stimuli" / "legacy"
sys.dont_write_bytecode = True


def read(path):
    return json.loads((LEGACY / path).read_text(encoding="utf-8"))


def write(name, doc):
    (OUT / name).write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


def sentence(s):
    return {
        "sentence_id": s["sentence_id"], "text": s["text"], "word_count": s["word_count"], "difficulty_level": s["difficulty_level"],
        "words": [{"word_id": w["word_id"], "surface_form": w["surface_form"], "pos_role": w["pos_role"]} for w in s["words"]],
    }


def bank(raw):
    stories = []
    for s in raw["stories"]:
        units = [u if isinstance(u, dict) else {"forms": [u]} for u in s["info_units"]]
        stories.append({"story_id": s["story_id"], "text": s["text"], "info_units": units, "word_count": s["word_count"],
                        "sentence_count": s["sentence_count"], "difficulty_metadata": s.get("difficulty_metadata", {})})
    return {"stories": stories, "questions": raw["questions"]}


write("dictation.sentences.json", {
    "_comment": "Step 7. Sentences of 받아 말하기 copied from legacy_python (data/question_bank.json = regular, demo_content/dictation/question_bank.json = demo). Made by tools/py/make_step7_data.py.",
    "regular": [sentence(s) for s in read("data/question_bank.json")],
    "demo": [sentence(s) for s in read("demo_content/dictation/question_bank.json")],
})
write("recall_answer.bank.json", {
    "_comment": "Step 7. Stories and questions of 기억하고 답변하기 copied from legacy_python (data/recall_answer/question_bank.json = regular, demo_content/recall_answer/question_bank.json = demo; the demo bank is a question POOL). Made by tools/py/make_step7_data.py.",
    "regular": bank(read("data/recall_answer/question_bank.json")),
    "demo": bank(read("demo_content/recall_answer/question_bank.json")),
})
lin = bank(read("activities/listening_in_noise/passages.sample.json"))
write("listening_in_noise.bank.json", {
    "_comment": "Step 7. Sample passages of 소음 속 듣기 (legacy activities/listening_in_noise/passages.sample.json, status sample_unreviewed; a question POOL per passage) and the babble sentences. Made by tools/py/make_step7_data.py.",
    **lin,
    "babble_sentences": read("activities/listening_in_noise/babble_sentences.json")["sentences"],
})
print("ok")
