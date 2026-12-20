"""정적 지문 파일 만들기(콘텐츠 제작 도구). 앱은 이 스크립트를 import하지 않는다. 출력이 정적 파일이다.

  python scripts/build_passages.py            # content/ 아래 JSON 2개 + docs/review/ 아래 검토용 마크다운 2개를 만든다
사용자가 검토·확인하기 전에는 앱의 문제은행(data/)에 넣지 않는다.

규칙 검사(어기면 오류로 멈춘다): 문장 어절 수(짧은 6~8, 긴 10~12), 문장 수, 시나리오 6개 x 레벨 5개 x 2개 이상,
정보 순서(첫 문장 뒤의 순서가 지문마다 바뀜), 바뀐 값은 원래 값 뒤에 나옴, 바뀌기 전 값 저장, 조사 자동 처리(받침), 헷갈리기 쉬운 숫자(1과 7) 배제.
"""
from __future__ import annotations

import itertools
import json
import random
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from core import difficulty  # noqa: E402
from scripts.content import colloquial, narrative  # noqa: E402
from scripts.content.passage_lib import V, confusable_digits, digits_of, eojeol, fill, tts_text  # noqa: E402

SHORT_RANGE, LONG_RANGE = (6, 8), (10, 12)
SENTENCE_SPLIT = re.compile(r"(?<=[.?!])\s+")
PASSAGES_PER_SCENARIO_LEVEL = 2
SEED = 20261112  # 같은 씨앗이면 같은 지문이 나온다(검토한 파일을 다시 만들어도 같다)


def ampm_of(v: V) -> str:
    for f in v.accepted:
        if f.startswith(("오전", "오후", "낮")):
            return f.split()[0]
    return ""


class Retry(Exception):
    pass


def pick_values(scen, included, changed_keys, rng, names_pool, mode):
    """슬롯별 (바뀌기 전 값 또는 그냥 값, 바뀐 뒤 값 또는 None)과 이름."""
    people = rng.sample(names_pool, len(scen.people)) if scen.people else []
    chosen = {}
    for slot in included:
        if slot.key == "recipient":  # 사람 이름 슬롯: 이미 쓴 이름과 겹치지 않게
            rest = [n for n in names_pool if n not in people]
            if slot.key in changed_keys:
                a, b = rng.sample(rest, 2)
                chosen[slot.key] = (V(a, (a,)), V(b, (b,)))
            else:
                a = rng.choice(rest)
                chosen[slot.key] = (V(a, (a,)), None)
            continue
        if slot.key in changed_keys:
            chosen[slot.key] = rng.choice(slot.pairs)
        elif slot.key == "who":
            name = rng.choice(names_pool)
            chosen[slot.key] = (V(name, (name,)), None)
        else:
            chosen[slot.key] = (rng.choice(slot.values), None)
    return people, chosen


def final_of(pair):
    return pair[1] if pair[1] is not None else pair[0]


def values_ok(chosen) -> bool:
    finals = {k: final_of(p) for k, p in chosen.items()}
    allv = [t for p in chosen.values() for t in (p[0].text, p[1].text if p[1] else "")]
    if confusable_digits(digits_of(allv)):
        return False
    numeric = {k: set(digits_of([v.text])) for k, v in finals.items() if re.search(r"\d", v.text)}
    for (ka, da), (kb, db) in itertools.combinations(numeric.items(), 2):
        if da & db:
            return False  # 서로 다른 슬롯의 숫자가 같은 숫자를 쓰면 헷갈린다
    for k, (pre, new) in chosen.items():
        if new is not None and set(digits_of([pre.text])) & set(digits_of([new.text])):
            return False  # 바뀌기 전과 후가 같은 숫자를 쓰지 않는다
        if new is not None and pre.text == new.text:
            return False
    return True


def check_sentence(text: str, kind: str, label: str) -> None:
    n = eojeol(text)
    lo, hi = {"short": SHORT_RANGE, "long": LONG_RANGE}[kind]
    if not lo <= n <= hi:
        raise Retry(f"{label}: 어절 {n}개({kind} {lo}~{hi}) '{text}'")


def build_narrative(scen, level: int, params: dict, rng: random.Random, used_orders, index: int) -> dict:
    n_info, n_change, length = params["info_items"], params["mid_passage_changes"], params["sentence_length"]
    anchor, others = scen.slots[0], scen.slots[1:]
    for _attempt in range(400):
        try:
            picked_others = rng.sample(others, n_info - 1)
            included = [anchor] + picked_others
            changeable = [s for s in picked_others if s.pairs or s.key == "recipient"]  # 받는 사람은 이름 목록에서 바로 뽑는다
            if len(changeable) < n_change:
                raise Retry("바뀔 수 있는 슬롯이 모자람")
            changed_keys = {s.key for s in rng.sample(changeable, n_change)}
            people, chosen = pick_values(scen, included, changed_keys, rng, narrative.NAMES, "narrative")
            if not values_ok(chosen):
                raise Retry("값 조합")
            # 순서: 첫 문장 뒤 순서. 같은 시나리오·같은 레벨에서는 서로 달라야 하고, 가장 덜 쓴 순서를 고른다
            perms = list(itertools.permutations([s.key for s in picked_others]))
            used = used_orders[(scen.key, level)]
            free = [p for p in perms if p not in used]
            if not free:
                raise Retry("순서가 모자람")
            usage = Counter(p[0] for p in perms)
            counts = used_orders["global", scen.key]
            order = min(free, key=lambda p: (counts[p], rng.random()))
            break
        except Retry:
            continue
    else:
        raise RuntimeError(f"{scen.key} L{level}: 조건을 만족하는 지문을 만들지 못했다")
    used.append(order)
    counts[order] += 1
    ctx = {k: v for k, v in zip(scen.people, people)}
    for slot in included:
        ctx[slot.key] = chosen[slot.key][0].text
    if scen.key == "hospital":
        ctx["symptom"] = dict(narrative.HOSPITAL_SYMPTOM)[chosen["dept"][0].text]
        ctx["ampm"] = ampm_of(chosen["time"][0]) if "time" in chosen else ""
    if scen.key == "recipient":
        pass
    if "recipient" in chosen:
        ctx["C"] = chosen["recipient"][0].text
    # 문장 쌓기
    slot_by_key = {s.key: s for s in included}
    sequence = [anchor.key] + list(order)
    sentences: list[tuple[str, str]] = []  # (종류, 문장)
    if n_change == 0:
        sentences.append(("opening", fill(scen.opening, ctx)))
        check_sentence(sentences[0][1], "short", "opening")
    for key in sequence:
        slot = slot_by_key[key]
        tpl = slot.long if length == "long" else slot.short
        sent = fill(tpl, ctx)
        check_sentence(sent, "long" if length == "long" else "short", f"{key}")
        sentences.append((f"info:{key}", sent))
    # 바뀐 값 문장: 그 슬롯의 문장 뒤(바로 뒤 또는 더 뒤)
    for key in [k for k in sequence if k in changed_keys]:
        slot = slot_by_key[key]
        new = chosen[key][1]
        cctx = dict(ctx, new=new.text, ampm_new=ampm_of(new))
        tpl = slot.change_long if length == "long" else slot.change_short
        sent = fill(tpl, cctx)
        check_sentence(sent, "long" if length == "long" else "short", f"change:{key}")
        pos = max(i for i, (kind, _s) in enumerate(sentences) if kind == f"info:{key}")
        insert_at = rng.randint(pos + 1, len(sentences))
        sentences.insert(insert_at, (f"change:{key}", sent))
    if not 4 <= len(sentences) <= 6:
        raise RuntimeError(f"{scen.key} L{level}: 문장 수 {len(sentences)}")
    text = " ".join(s for _k, s in sentences)
    story_id = f"RA2-{scen.key}-L{level}-{index}"
    qctx = dict(ctx)
    questions, info_units = [], []
    for n, key in enumerate(sequence, start=1):
        slot = slot_by_key[key]
        pre, new = chosen[key]
        final = new if new is not None else pre
        info_units.append({"forms": final.forms()})
        if new is not None:
            info_units.append({"forms": pre.forms()})
        questions.append({
            "question_id": f"{story_id}Q{n}", "story_id": story_id, "order_in_block": n, "question_type": "basic", "answer_category": slot.category,
            "question_text": fill(slot.q, qctx),
            "units": [{"unit_id": "u1", "canonical": final.text, "accepted": final.forms(), "pending_accepted": []}],
            "confusables": [], "difficulty_metadata": {"slot": key, "has_change": new is not None,
                                                      "pre_change_value": pre.text if new is not None else None,
                                                      "pre_change_accepted": pre.forms() if new is not None else []},
        })
    story = {
        "story_id": story_id, "text": text, "info_units": info_units, "audio_id": None, "duration_ms": None,
        "word_count": len(text.split()), "sentence_count": len(sentences),
        "difficulty_metadata": {
            "v2": True, "scenario": scen.key, "scenario_label": scen.label, "level": level, "style": "narrative_3rd_person", "template_id": f"{scen.key}.narrative",
            "info_items": n_info, "mid_passage_changes": n_change, "sentence_length": length, "slot_order": sequence, "changed_slots": sorted(changed_keys),
            "values": {k: {"final": final_of(chosen[k]).text, "pre_change": (chosen[k][0].text if chosen[k][1] else None)} for k in sequence},
            "people": dict(zip(scen.people, people)), "tts_text": tts_text(text), "status": "draft_unreviewed"},
    }
    return {"story": story, "questions": questions}


def build_colloquial(scen, rng: random.Random, used_orders, index: int, params: dict) -> dict:
    n_change = params["mid_passage_changes"]
    anchor, others = scen.slots[0], scen.slots[1:]
    for _attempt in range(400):
        try:
            picked_others = rng.sample(others, 3)  # 말하는 사람 소개 + 정보 3개 = 정보 4개(지문 난이도 고정)
            changeable = [s for s in picked_others if s.pairs]
            if len(changeable) < n_change:
                raise Retry("바뀔 슬롯 부족")
            changed_keys = {s.key for s in rng.sample(changeable, n_change)}
            included = [anchor] + picked_others
            people, chosen = pick_values(scen, included, changed_keys, rng, colloquial.NAMES, "colloquial")
            if not values_ok(chosen):
                raise Retry("값 조합")
            perms = list(itertools.permutations([s.key for s in picked_others]))
            used = used_orders[(scen.key, 0)]
            free = [p for p in perms if p not in used]
            if not free:
                raise Retry("순서")
            order = rng.choice(free)
            break
        except Retry:
            continue
    else:
        raise RuntimeError(f"{scen.key}: 구어체 지문을 만들지 못했다")
    used.append(order)
    ctx = {k: v for k, v in zip(scen.people, people)}
    for slot in included:
        ctx[slot.key] = chosen[slot.key][0].text
    if "who" in chosen:
        ctx["A"] = chosen["who"][0].text
    for key, (pre, new) in chosen.items():
        if key in ("time",):
            ctx["ap"] = ampm_of(pre)
    slot_by_key = {s.key: s for s in included}
    sequence = [anchor.key] + list(order)
    sentences: list[tuple[str, str]] = []
    cue = rng.choice(colloquial.CUES_BY_SCENARIO.get(scen.key, colloquial.CUES))
    for key in sequence:
        slot = slot_by_key[key]
        sent = fill(slot.short, ctx)
        sentences.append((f"info:{key}", sent))
        if key in changed_keys:
            new = chosen[key][1]
            cctx = dict(ctx, new=new.text, ap_new=ampm_of(new), ampm_new=ampm_of(new))
            sentences.append((f"change:{key}", cue + " " + fill(slot.change_short, cctx)))
    flat = []
    for kind, block in sentences:
        for part in SENTENCE_SPLIT.split(block):
            flat.append((kind, part))
            if kind.startswith("info") or not part.startswith(("아", "제")) or True:
                n = eojeol(part)
                if n > 9:
                    raise RuntimeError(f"{scen.key}: 문장이 너무 김({n}어절) '{part}'")
    text = " ".join(block for _k, block in sentences)
    story_id = f"LIN2-{scen.key}-{index}"
    questions, info_units = [], []
    for n, key in enumerate(sequence, start=1):
        slot = slot_by_key[key]
        pre, new = chosen[key]
        final = new if new is not None else pre
        info_units.append({"forms": final.forms()})
        if new is not None:
            info_units.append({"forms": pre.forms()})
        questions.append({
            "question_id": f"{story_id}Q{n}", "story_id": story_id, "order_in_block": n, "question_type": "basic", "answer_category": slot.category,
            "question_text": fill(slot.q, ctx),
            "units": [{"unit_id": "u1", "canonical": final.text, "accepted": final.forms(), "pending_accepted": []}],
            "confusables": [], "difficulty_metadata": {"slot": key, "has_change": new is not None,
                                                      "pre_change_value": pre.text if new is not None else None,
                                                      "pre_change_accepted": pre.forms() if new is not None else []},
        })
    story = {
        "story_id": story_id, "text": text, "info_units": info_units, "audio_id": None, "duration_ms": None,
        "word_count": len(text.split()), "sentence_count": len(flat),
        "difficulty_metadata": {
            "v2": True, "scenario": scen.key, "scenario_label": scen.label, "style": "spoken_2nd_person", "template_id": f"{scen.key}.colloquial",
            "info_items": len(sequence), "mid_passage_changes": n_change, "sentence_length": "short", "slot_order": sequence, "changed_slots": sorted(changed_keys),
            "change_cue": cue, "values": {k: {"final": final_of(chosen[k]).text, "pre_change": (chosen[k][0].text if chosen[k][1] else None)} for k in sequence},
            "tts_text": tts_text(text), "status": "draft_unreviewed"},
    }
    return {"story": story, "questions": questions}


def review_markdown(title: str, intro: str, items: list[dict]) -> str:
    lines = [f"# {title}", "", intro, ""]
    by_scenario = defaultdict(list)
    for it in items:
        by_scenario[it["story"]["difficulty_metadata"]["scenario_label"]].append(it)
    for label, group in by_scenario.items():
        lines += [f"## {label}", ""]
        for it in group:
            s, md = it["story"], it["story"]["difficulty_metadata"]
            level = f" · 레벨 {md['level']}" if "level" in md else ""
            lines += [f"### {s['story_id']}{level}", "",
                      f"- 정보 순서: {' → '.join(md['slot_order'])} / 바뀌는 정보: {', '.join(md['changed_slots']) or '없음'} / 문장 {s['sentence_count']}개 · {s['word_count']}어절",
                      f"- 지문: {s['text']}"]
            if md["tts_text"] != s["text"]:
                lines.append(f"- 음성으로 읽는 문장(숫자 표기만 다름): {md['tts_text']}")
            lines.append("")
            lines.append("| 질문 | 정답 | 인정 답 | 바뀌기 전 값 |")
            lines.append("|---|---|---|---|")
            for q in it["questions"]:
                u = q["units"][0]
                lines.append(f"| {q['question_text']} | {u['canonical']} | {', '.join(u['accepted'])} | {q['difficulty_metadata']['pre_change_value'] or ''} |")
            lines.append("")
    return "\n".join(lines) + "\n"


def generate() -> tuple[list[dict], list[dict]]:
    """(서술체 지문 항목들, 구어체 지문 항목들). 같은 씨앗이면 항상 같다(테스트가 저장된 파일과 같은지 확인한다)."""
    rng = random.Random(SEED)
    used_orders: dict = defaultdict(lambda: [])
    for scen in narrative.SCENARIOS:
        used_orders["global", scen.key] = Counter()
    narrative_items = []
    for scen in narrative.SCENARIOS:
        for level in (1, 2, 3, 4, 5):
            params = difficulty.level_params("recall_answer", level)
            for k in range(1, PASSAGES_PER_SCENARIO_LEVEL + 1):
                narrative_items.append(build_narrative(scen, level, params, rng, used_orders, k))
    colloquial_items = []
    fixed = difficulty.load()["activities"]["listening_in_noise"]
    cparams = {"mid_passage_changes": fixed["fixed_params"]["mid_passage_changes"]}
    used_c: dict = defaultdict(lambda: [])
    for scen in colloquial.SCENARIOS:
        for k in range(1, 3):
            colloquial_items.append(build_colloquial(scen, rng, used_c, k, cparams))
    return narrative_items, colloquial_items


def as_bank(items: list[dict]) -> dict:
    # 기존 문제은행 읽기 규칙(stories와 questions만 허용)에 그대로 맞춘다. 설명은 content/README.md에 있다.
    return {"stories": [i["story"] for i in items], "questions": [q for i in items for q in i["questions"]]}


def main() -> None:
    narrative_items, colloquial_items = generate()
    out_dir = ROOT / "content"
    for name, items, title, intro in (
        ("recall_answer_v2", narrative_items, "기억하고 답변하기 새 지문 검토 파일",
         "서술체(3인칭) 지문 60개: 시나리오 6개 x 레벨 5개 x 2개. 레벨표는 config/difficulty.json의 recall_answer. 음성 생성 전 검토용입니다. 고칠 곳은 지문 번호와 함께 알려 주세요."),
        ("listening_in_noise_v2", colloquial_items, "소음 속 듣기 새 지문 검토 파일",
         "구어체(2인칭) 지문 12개: 시나리오 6개 x 2개. 지문 난이도는 고정(정보 4개 · 변경 1개 · 짧은 문장). 음성 생성 전 검토용입니다."),
    ):
        folder = out_dir / name
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "passages.json").write_text(json.dumps(as_bank(items), ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        review = ROOT / "docs" / "review"
        review.mkdir(parents=True, exist_ok=True)
        (review / f"{name}_review.md").write_text(review_markdown(title, intro, items), encoding="utf-8")
    print(f"narrative {len(narrative_items)}, colloquial {len(colloquial_items)}")


if __name__ == "__main__":
    main()
