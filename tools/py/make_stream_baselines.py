"""Makes tests/fixtures/python_stream_baseline.json: the legacy generators of cheongbaek_flags, shape_direction_switch and the
instruction-key helpers, for several seeds. Reads legacy_python/ only. Run from the repo root:
  PYTHONDONTWRITEBYTECODE=1 python tools/py/make_stream_baselines.py
"""
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LEGACY = ROOT / "legacy_python"
sys.dont_write_bytecode = True
sys.path.insert(0, str(LEGACY))
os.chdir(LEGACY)

from activities.cheongbaek_flags import items as cbi  # noqa: E402
from activities.shape_direction_switch import trials as sdt  # noqa: E402
from activities.cheonggi_baekgi import items as ikm  # noqa: E402

SEEDS = [0, 1, 7, 42, 12345, 2**31 - 1, 987654321]
out = {"cheongbaek": [], "cheongbaek_practice": [i.item_id for i in cbi.practice_items()], "shape": [], "shape_practice": [], "ik": {}}

for seed in SEEDS:
    for n, neg, comp in [(20, 0.15, 0.0), (11, 0.25, 0.2), (7, 0.5, 0.3), (5, 0.0, 0.0)]:
        spec = cbi.generate(n, neg, comp, 4000, seed)
        out["cheongbaek"].append({"seed": seed, "n": n, "neg": neg, "comp": comp, "items": [i.item_id for i in spec.items], "texts": [i.text for i in spec.items],
                                  "decisionSyllables": [[p.decision_syllable for p in i.parts] for i in spec.items], "nSyllables": [i.n_syllables for i in spec.items]})
    for n, mode in [(52, "fixed4"), (13, "random2_5"), (6, "fixed4"), (9, "random2_5")]:
        ts = sdt.generate(n, mode, seed)
        out["shape"].append({"seed": seed, "n": n, "mode": mode,
                             "trials": [[t.rule, t.cue_rule, t.cue_type, t.position, t.shape, t.direction] for t in ts]})
    out["shape_practice"].append({"seed": seed, "trials": [[t.rule, t.cue_rule, t.cue_type, t.position, t.shape, t.direction, t.phase] for t in sdt.practice_trials(seed)]})

out["ik"]["composition"] = {str(n): [list(r) for r in ikm.block_composition(n)] for n in (1, 2, 3, 4, 5, 6, 8, 10, 11)}
dsls = ["F1,J2", "~F1,J2", "F2,~J1,F3", "J3,F1", "~J2,~F1,J1", "F1", "F1,F1,F1,F1", "J4,F1"]
res = []
for d in dsls:
    try:
        item = ikm.parse_dsl(d)
        res.append({"dsl": d, "valid": ikm.is_valid_item(item), "structure": item.structure, "targetEvents": item.target_events,
                    "targetKeys": item.target_keys, "itemId": item.item_id})
    except ValueError:
        res.append({"dsl": d, "parse_error": True})
out["ik"]["parse"] = res

# assemble_session (balanced retry): several seeds x volumes, on the full legacy pool and on a thinned pool; errors are recorded too
full_pool = [i.dsl for i in ikm.enumerate_pool(include_practice=True)]
thin_pool = full_pool[::5]
asm = []
for pool_name, pool in (("full", full_pool), ("thin", thin_pool)):
    for seed in SEEDS:
        for ipb, nblocks in [(10, 1), (10, 3), (6, 2), (8, 3), (5, 2), (16, 1), (4, 4)]:
            entry = {"pool": pool_name, "seed": seed, "itemsPerBlock": ipb, "blocks": nblocks}
            try:
                plan = ikm.assemble_session(seed, pool, ipb, nblocks)
                entry["practice"] = [t.item.dsl for t in plan if t.is_practice]
                entry["blocks_items"] = [[t.item.dsl for t in plan if t.blockindex == b] for b in range(1, nblocks + 1)]
            except ValueError as error:
                entry["error"] = str(error)
            asm.append(entry)
out["ik"]["assemble"] = asm
out["ik"]["assemblePools"] = {"thinStep": 5, "full": full_pool}
dest = ROOT / "tests" / "fixtures" / "python_stream_baseline.json"
dest.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print("wrote", dest)
