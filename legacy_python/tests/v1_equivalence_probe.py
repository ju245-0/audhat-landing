"""v1 청기백기와 v2 지시키 누르기의 채점이 같은지 비교하기 위한 탐침(probe). 두 트리(v1의 임시 복사본, v2) 어디서든 같은 코드로 돌고 JSON을 출력한다.

사용: 프로젝트 루트에서  python tests/v1_equivalence_probe.py   (v1 폴더 안에서는 절대 돌리지 않는다: 임시 복사본에서만)
같은 난수 씨앗으로 같은 문항·같은 입력열(정상, 누락, 중복, 키 바꿈, 앞뒤 추가, 채터링 등)을 만들고 아래를 계산한다.
  1) 실시간 채점 score_trial (activities/cheonggi_baekgi/scoring.py)
  2) 정렬 판정 flag_alignment.classify (leading / trailing)
  3) 세션 분류기 classifiers.flag_game 과 활동 점수 S, B
요소 집계(L, X, R)는 v2에서 바뀌었으므로 비교하지 않는다.
"""
import json
import os
import random
import sys

sys.path.insert(0, os.getcwd())

from activities.cheonggi_baekgi import items as it  # noqa: E402
from activities.cheonggi_baekgi import scoring as sc  # noqa: E402
from core.scoring import classifiers as cl  # noqa: E402
from core.scoring import flag_alignment as fa  # noqa: E402
from core.scoring.engine import load_config, score_module  # noqa: E402

SPACE = sc.SPACE


def events_from(response: str, step: float = 300.0, start: float = 1500.0, chatter: bool = False):
    out, t = [], start
    for ch in response:
        key = "SPACE" if ch == SPACE else ch
        if key in ("F", "J") and os.environ.get("PROBE_LOGICAL_KEYS"):  # v2 전용: F/J 입력을 패드의 논리 키(F → t, J → s)로 바꿨다가 입력 계층(5 → F, 2 → J)을 거쳐 되돌린다
            from core import keypad

            logical = keypad.INTERNAL_TO_LOGICAL[key]
            key = {"t": "F", "s": "J"}[logical]
        out.append((key, t, "press"))
        if chatter:
            out.append((key, t + 10.0, "press"))  # 10ms 뒤 같은 키: 채터링
        t += step
    return out


def mutate(rng: random.Random, target: str) -> str:
    kind = rng.choice(["same", "drop", "dup", "swap", "front", "back", "none", "space_drop", "space_add"])
    chars = list(target)
    if kind == "same" or not chars:
        return target
    i = rng.randrange(len(chars))
    if kind == "drop":
        del chars[i]
    elif kind == "dup":
        chars.insert(i, chars[i])
    elif kind == "swap":
        chars[i] = "F" if chars[i] == "J" else ("J" if chars[i] == "F" else chars[i])
    elif kind == "front":
        chars.insert(0, rng.choice("FJ"))
    elif kind == "back":
        chars.append(rng.choice("FJ"))
    elif kind == "none":
        chars = []
    elif kind == "space_drop":
        chars = [c for c in chars if c != SPACE][:]
    elif kind == "space_add":
        chars.insert(i, SPACE)
    return "".join(chars)


def instr_list(item):
    return [{"type": "neg" if x.neg else "pos", "key": x.key, "count": x.count} for x in item.instructions]


def main() -> None:
    rng = random.Random(20261112)
    pool = it.enumerate_pool()
    sample = rng.sample(pool, 60)
    cfg_score = sc.ScoringConfig.from_config()
    out = {"pool_size": len(pool), "score_trial": [], "classify": [], "session": None}
    trials = []
    for item in sample:
        target = item.target_events
        for _ in range(3):
            resp = mutate(rng, target)
            chatter = rng.random() < 0.2
            ev = events_from(resp, chatter=chatter)
            res = sc.score_trial(item, ev, 1000.0, 4000.0, cfg_score).to_dict()
            out["score_trial"].append({"dsl": item.dsl, "resp": resp, "chatter": chatter, "result": res})
            slash = resp.replace(SPACE, "/")
            for policy in ("leading", "trailing"):
                out["classify"].append({"dsl": item.dsl, "resp": slash, "policy": policy, "result": fa.classify(instr_list(item), slash, policy)})
            trials.append({"instr": instr_list(item), "resp": slash, "rt": rng.choice([None, 120.0, 640.0, 910.0, 5.0])})
    cfg = load_config()
    result = cl.flag_game(cfg, trials)
    sm = score_module()
    import re

    errors = []
    for e in result["errors"]:  # 문항 정답률(활동 점수 S)은 오류가 붙은 문항 수로 계산하므로 문항 번호를 붙인다
        m = re.search(r"시행 (\d+)", e.get("detail", ""))
        errors.append({**e, "item": f"t{m.group(1)}" if m else None})
    d = {"n": result["n"], "items": result["items"], "errors": errors, "rt": result["rt"], "aln_rate": result.get("aln_rate", 0)}
    scored, _profile = sm.score(cfg, {"flag_game": d})
    out["session"] = {"classifier": result, "S": scored["flag_game"]["S"], "B": scored["flag_game"]["B"]}
    print(json.dumps(out, sort_keys=True, ensure_ascii=True, default=str))


if __name__ == "__main__":
    main()
