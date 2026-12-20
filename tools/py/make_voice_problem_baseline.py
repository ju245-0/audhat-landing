"""Makes tests/fixtures/python_voice_problem_baseline.json: the legacy problem builder's output for several seeds,
plus raw random() / shuffle / choice samples. Reads legacy_python/ only (no file there is written).
Run from the repo root:  PYTHONDONTWRITEBYTECODE=1 python tools/py/make_voice_problem_baseline.py
"""
import json
import os
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LEGACY = ROOT / "legacy_python"
sys.dont_write_bytecode = True
sys.path.insert(0, str(LEGACY))
os.chdir(LEGACY)

from activities.voice_reaction.manifest import load_manifest  # noqa: E402
from activities.voice_reaction.problem_builder import build_problem  # noqa: E402
from activities.voice_reaction.scripts_loader import load_scripts  # noqa: E402

SEEDS = [0, 1, 7, 42, 12345, 2**31 - 1, 2**32 + 5, 987654321987]
out = {"note": "Generated from legacy_python (activities/voice_reaction/problem_builder.py). Do not edit by hand.", "rng": [], "problems": []}

for seed in SEEDS:
    r = random.Random(seed)
    sample = {"seed": seed, "random": [r.random() for _ in range(3)]}
    r = random.Random(seed)
    items = list(range(10)); r.shuffle(items)
    sample["shuffle10"] = items
    sample["choice"] = [r.choice(["a", "b", "c"]) for _ in range(5)]
    sample["randbelow"] = [r.randrange(n) for n in (2, 3, 5, 7, 100, 2**20 + 1)]
    out["rng"].append(sample)

for label, scripts_path, manifest_path in [
    ("regular", "data/voice_scripts.json", "data/voice_reaction/manifest.json"),
    ("demo", "demo_content/voice_reaction/voice_scripts.json", "demo_content/voice_reaction/manifest.json"),
]:
    scripts = load_scripts(scripts_path)
    manifest = load_manifest(manifest_path)
    for script_id, utts in scripts.items():
        for seed in SEEDS:
            p = build_problem(script_id, utts, manifest, seed)
            out["problems"].append({
                "set": label, "script_id": script_id, "seed": seed, "reference_speaker": p.reference_speaker,
                "speaker_voice_map": p.speaker_voice_map, "n": p.n, "m": p.m,
                "utterances": [{"index": u.index, "speaker": u.script_speaker, "voice": u.tts_voice_id, "is_reference": u.is_reference,
                                "is_first": u.is_first, "is_transition": u.is_transition, "correct_key": u.correct_key,
                                "file": os.path.basename(u.file), "duration_ms": u.duration_ms} for u in p.utterances],
            })

dest = ROOT / "tests" / "fixtures" / "python_voice_problem_baseline.json"
dest.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"wrote {dest} ({len(out['problems'])} problems)")
