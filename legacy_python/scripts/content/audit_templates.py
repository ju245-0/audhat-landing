"""템플릿 x 값 전체 조합의 어절 수를 검사한다(지문을 뽑기 전에 데이터 문제를 한 번에 찾는다)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.content import colloquial, narrative  # noqa: E402
from scripts.content.passage_lib import V, eojeol, fill  # noqa: E402

RANGES = {"short": (6, 8), "long": (10, 12)}


def values_of(slot):
    vals = list(slot.values) + [v for pair in slot.pairs for v in pair]
    if slot.key == "recipient":
        vals = [V(n, (n,)) for n in narrative.NAMES]
    return vals


def main() -> int:
    bad = 0
    ctx0 = {"A": "준호", "B": "도윤", "C": "지우", "T": "서연", "ampm": "오전", "ampm_new": "오후", "symptom": "어깨가 아파서", "ap": "오전", "ap_new": "오후"}
    for scen in narrative.SCENARIOS:
        for key in ("opening",):
            n = eojeol(fill(scen.opening, ctx0))
            if not 6 <= n <= 8:
                print(f"[narr {scen.key}] opening {n}"); bad += 1
        for slot in scen.slots:
            for kind in ("short", "long"):
                tpl = getattr(slot, kind)
                for v in values_of(slot):
                    s = fill(tpl, dict(ctx0, **{slot.key: v.text}))
                    lo, hi = RANGES[kind]
                    if not lo <= eojeol(s) <= hi:
                        print(f"[narr {scen.key}.{slot.key} {kind}] {eojeol(s)} '{s}'"); bad += 1
                ct = getattr(slot, "change_" + kind)
                if ct:
                    for v in values_of(slot):
                        s = fill(ct, dict(ctx0, new=v.text))
                        lo, hi = RANGES[kind]
                        if not lo <= eojeol(s) <= hi:
                            print(f"[narr {scen.key}.{slot.key} change_{kind}] {eojeol(s)} '{s}'"); bad += 1
    for scen in colloquial.SCENARIOS:
        for slot in scen.slots:
            for v in values_of(slot):
                s = fill(slot.short, dict(ctx0, **{slot.key: v.text}))
                for part in s.replace("?", ".").split("."):
                    if part.strip() and eojeol(part) > 8:
                        print(f"[coll {scen.key}.{slot.key}] {eojeol(part)} '{part}'"); bad += 1
            if slot.change_short:
                for v in values_of(slot):
                    s = fill(slot.change_short, dict(ctx0, new=v.text))
                    for part in s.replace("?", ".").split("."):
                        if part.strip() and eojeol(part) > 8:
                            print(f"[coll {scen.key}.{slot.key} change] {eojeol(part)} '{part}'"); bad += 1
    print("violations:", bad)
    return bad


if __name__ == "__main__":
    sys.exit(1 if main() else 0)
