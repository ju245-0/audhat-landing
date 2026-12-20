"""Generates the clips listed in tools/audio/ttsTexts.json with edge-tts into public/audio/<folder>/<file>.

  python tools/audio/generate_tts.py [--force-ids id1,id2]   (needs: pip install edge-tts, ffprobe/ffmpeg on PATH, network access to the TTS service)

Rules
- A non-empty existing file is NEVER overwritten (it is only measured), with two explicit exceptions: its text in ttsTexts.json differs from the
  text recorded in ttsGenerated.json (the text was rewritten: the clip is regenerated), or its id is listed in --force-ids (comma separated).
  A 0-byte file is always replaced. Nothing else is ever replaced.
- Every output is checked before it is moved into place: size > 0, ffprobe can read it, ffmpeg decodes it, duration > 0.
  A failing clip leaves no file (never a 0-byte file) and is reported; the exit code is 1 then.
- Only the fixed app texts of ttsTexts.json are sent to the TTS service (never participant data).
- tools/audio/ttsGenerated.json records bytes, sha256, duration_ms, voice and text of every listed clip (used by build_manifests.mjs).
- Voice per item (SunHi for system sounds, the sibling voice for the stimulus clip); rate/pitch default, mp3 24 kHz mono = the sibling clips' format.
"""
import asyncio
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TEXTS = ROOT / "tools" / "audio" / "ttsTexts.json"
SIDECAR = ROOT / "tools" / "audio" / "ttsGenerated.json"
PUBLIC_AUDIO = ROOT / "public" / "audio"


def probe_duration_ms(path: Path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)],
                         capture_output=True, text=True)
    if out.returncode != 0:
        return None
    try:
        return round(float(out.stdout.strip()) * 1000)
    except ValueError:
        return None


def decodes(path: Path) -> bool:
    return subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "null", "-"], capture_output=True).returncode == 0


def verify(path: Path):
    """(ok, duration_ms, reason)"""
    if not path.exists() or path.stat().st_size == 0:
        return False, None, "empty or missing"
    duration = probe_duration_ms(path)
    if not duration or duration <= 0:
        return False, None, "no duration"
    if not decodes(path):
        return False, duration, "not decodable"
    return True, duration, ""


async def synth(text: str, voice: str, dest: Path, rate: str = "+0%", volume: str = "+0%"):
    import edge_tts
    await edge_tts.Communicate(text, voice, rate=rate, volume=volume).save(str(dest))


def main() -> int:
    force = set()
    if "--force-ids" in sys.argv:
        force = {x for x in sys.argv[sys.argv.index("--force-ids") + 1].split(",") if x}
    items = json.loads(TEXTS.read_text(encoding="utf-8"))["items"]
    if "--folders" in sys.argv:  # optional: only these folders (comma separated), e.g. to run the 936 voice clips last / in chunks
        only = set(sys.argv[sys.argv.index("--folders") + 1].split(","))
        items = [i for i in items if i["folder"] in only]
    limit = None
    if "--limit" in sys.argv:  # optional: stop after N NEW clips (chunked runs); clips that already exist are only measured
        limit = int(sys.argv[sys.argv.index("--limit") + 1])
    sidecar = json.loads(SIDECAR.read_text(encoding="utf-8")) if SIDECAR.exists() else {}
    made, kept, failed = [], [], []
    for item in items:
        dest = PUBLIC_AUDIO / item["folder"] / item["file"]
        dest.parent.mkdir(parents=True, exist_ok=True)
        changed = item["id"] in sidecar and sidecar[item["id"]].get("text") != item["text"]
        regenerate = item["id"] in force or changed  # the old file is replaced only AFTER the new one passed the checks
        if dest.exists() and dest.stat().st_size > 0 and not regenerate:
            ok, duration, reason = verify(dest)  # never overwrite: only measure
            (kept if ok else failed).append(item["id"] if ok else f'{item["id"]} ({reason})')
        else:
            if limit is not None and len(made) >= limit:
                continue  # chunked run: the rest is made by the next run
            with tempfile.TemporaryDirectory() as tmp:
                tmp_file = Path(tmp) / item["file"]
                try:
                    asyncio.run(synth(item["text"], item["voice"], tmp_file, item.get("rate", "+0%"), item.get("volume", "+0%")))
                except Exception as error:  # noqa: BLE001 - network / service problems must not leave a broken file
                    failed.append(f'{item["id"]} (TTS failed: {error})')
                    continue
                ok, duration, reason = verify(tmp_file)
                if not ok:
                    failed.append(f'{item["id"]} ({reason})')
                    continue
                dest.write_bytes(tmp_file.read_bytes())  # (replaces a 0-byte file, or an old clip whose text changed, only now)
                made.append(item["id"])
        if dest.exists() and dest.stat().st_size > 0 and duration:
            sidecar[item["id"]] = {
                "folder": item["folder"], "file": item["file"], "bytes": dest.stat().st_size,
                "sha256": hashlib.sha256(dest.read_bytes()).hexdigest(), "duration_ms": duration, "voice": item["voice"], "text": item["text"],
                "meta": {k: v for k, v in item.items() if k not in ("id", "folder", "file", "text", "voice")},
            }
    SIDECAR.write_text(json.dumps(dict(sorted(sidecar.items())), ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"generated {len(made)}, kept existing {len(kept)}, failed {len(failed)}")
    for f in failed:
        print("  FAILED:", f)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
