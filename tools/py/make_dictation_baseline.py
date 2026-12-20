"""Makes tests/fixtures/python_dictation_baseline.json: the legacy dictation word alignment / error classification / scores for many
(sentence, answer) pairs, plus the balanced session order for several seeds and the recall question draw. Reads legacy_python/ only.
The Korean morphological analyzer (kiwipiepy) is replaced by a stub: the pos_role of an inserted word is NOT compared (the web port gives null).
Run from the repo root:  PYTHONDONTWRITEBYTECODE=1 python tools/py/make_dictation_baseline.py
"""
import json
import os
import random
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LEGACY = ROOT / "legacy_python"
sys.dont_write_bytecode = True
sys.path.insert(0, str(LEGACY))
os.chdir(LEGACY)

kiwi = types.ModuleType("kiwipiepy")
kiwi.Kiwi = type("Kiwi", (), {"analyze": lambda self, s: []})
sys.modules["kiwipiepy"] = kiwi

import dataclasses  # noqa: E402

from activities.dictation.alignment import align_words  # noqa: E402
from activities.dictation.error_classification import categorize_word_position, classify_trial_errors, tokenize_response  # noqa: E402
from activities.dictation.phonetic import is_phonetically_similar, to_standard_pronunciation  # noqa: E402
from activities.dictation.question_bank import load_question_bank  # noqa: E402
from activities.dictation.schema import Sentence  # noqa: E402
from activities.dictation.scoring import compute_order_accuracy_score, compute_sentence_meaning_score  # noqa: E402
from activities.dictation.session_ordering import build_balanced_session_order  # noqa: E402
from activities.recall_answer.question_bank import draw_questions, question_bank_from_dict  # noqa: E402

sentences = load_question_bank(LEGACY / "data" / "question_bank.json", extra_dir=None)
demo = load_question_bank(LEGACY / "demo_content" / "dictation" / "question_bank.json", extra_dir=None)
rng = random.Random(20260519)


def mutate(words):
    """Make a plausible answer from the original words: drop, add, swap, replace, keep."""
    w = list(words)
    kind = rng.choice(["same", "drop", "add", "swap", "far_swap", "sub", "sub_phonetic", "empty", "many"])
    if kind == "same" or not w:
        return " ".join(w)
    if kind == "drop":
        w.pop(rng.randrange(len(w)))
    elif kind == "add":
        w.insert(rng.randrange(len(w) + 1), rng.choice(["그리고", "아주", "빨리", "정말"]))
    elif kind == "swap" and len(w) > 1:
        i = rng.randrange(len(w) - 1)
        w[i], w[i + 1] = w[i + 1], w[i]
    elif kind == "far_swap" and len(w) > 2:
        w.append(w.pop(0))
    elif kind == "sub":
        w[rng.randrange(len(w))] = rng.choice(["강아지", "학교", "조용한", "먹었다", "하늘이"])
    elif kind == "sub_phonetic":
        i = rng.randrange(len(w))
        w[i] = w[i][:-1] + rng.choice(["다", "가", "이", "고"]) if len(w[i]) > 1 else w[i]
    elif kind == "empty":
        return ""
    elif kind == "many":
        w = w + w
    text = " ".join(w)
    return text + rng.choice(["", "", ".", "?"])


cases = []
for s in sentences + demo:
    originals = [x.surface_form for x in s.words]
    answers = {s.text, " ".join(originals), ""}
    for _ in range(14):
        answers.add(mutate(originals))
    for a in sorted(answers):
        errors = classify_trial_errors(s, a)
        cases.append({
            "sentence_id": s.sentence_id, "answer": a,
            "tokens": tokenize_response(a),
            "ops": [dataclasses.asdict(o) for o in align_words(originals, tokenize_response(a))],
            "errors": [dict(dataclasses.asdict(e), pos_role=(None if e.error_type == "insertion" else e.pos_role)) for e in errors],
            "meaning": compute_sentence_meaning_score(len(s.words), errors),
            "order": compute_order_accuracy_score(len(s.words), errors),
        })

pairs = [("일은", "이른"), ("굳이", "구지"), ("밭이", "바치"), ("아이가", "아이"), ("노란", "노랗"), ("강아지", "고양이"), ("", ""), ("맛있게", "마싣게")]
phonetics = [{"a": a, "b": b, "similar": is_phonetically_similar(a, b), "std_a": to_standard_pronunciation(a), "std_b": to_standard_pronunciation(b)} for a, b in pairs]
for s in sentences:
    for w in s.words:
        phonetics.append({"a": w.surface_form, "b": w.surface_form[::-1], "similar": is_phonetically_similar(w.surface_form, w.surface_form[::-1]),
                          "std_a": to_standard_pronunciation(w.surface_form), "std_b": to_standard_pronunciation(w.surface_form[::-1])})

orders = []
for seed in [0, 1, 7, 42, 12345]:
    for label, pool in (("regular", sentences), ("demo", demo)):
        orders.append({"seed": seed, "set": label, "ids": [x.sentence_id for x in build_balanced_session_order(pool, random.Random(seed))]})

recall_raw = json.loads((LEGACY / "demo_content" / "recall_answer" / "question_bank.json").read_text(encoding="utf-8"))
recall_bank = question_bank_from_dict(recall_raw, allow_question_pool=True)
draws = []
for seed in [0, 1, 7, 42, 12345]:
    drawn = draw_questions(recall_bank, random.Random(seed))
    draws.append({"seed": seed, "questions": [[q.question_id, q.order_in_block] for q in drawn.questions]})

lin_raw = json.loads((LEGACY / "activities" / "listening_in_noise" / "passages.sample.json").read_text(encoding="utf-8"))
lin_bank = question_bank_from_dict({"stories": lin_raw["stories"], "questions": lin_raw["questions"]}, allow_question_pool=True)
lin_draws = []
for seed in [0, 1, 7, 42, 12345]:
    drawn = draw_questions(lin_bank, random.Random(seed))
    lin_draws.append({"seed": seed, "questions": [[q.question_id, q.order_in_block] for q in drawn.questions]})

out = {"note": "Generated from legacy_python (activities/dictation, activities/recall_answer/question_bank.py). Do not edit by hand.",
       "cases": cases, "phonetics": phonetics, "orders": orders, "recall_draws": draws, "lin_draws": lin_draws}
Path(ROOT / "tests" / "fixtures" / "python_dictation_baseline.json").write_text(json.dumps(out, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
print(len(cases), "cases", len(phonetics), "phonetic pairs")
