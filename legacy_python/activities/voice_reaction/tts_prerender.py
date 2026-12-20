"""목소리 반응하기 음원 사전 렌더링 빌드 스크립트. 실행 시 재합성(런타임 TTS) 없음.

실행: python -m activities.voice_reaction.tts_prerender
"""

import json
import shutil
import subprocess
import sys
from pathlib import Path

from activities.voice_reaction.config import (
    AUDIO_DIR,
    CUE_TEXT,
    GUIDE_TEXT,
    MANIFEST_PATH,
    MIN_UTT_MS,
    MODE,
    SCRIPT_IDS,
    VOICE_POOL,
)
from activities.voice_reaction.manifest import Manifest, save_manifest
from activities.voice_reaction.schema import ManifestEntry, VoiceLineEntry
from activities.voice_reaction.scripts_loader import load_scripts

_REPO_ROOT = Path(__file__).resolve().parents[2]


def _find_ffmpeg(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    candidates = list((Path.home() / "AppData/Local/Microsoft/WinGet/Packages").glob(f"**/{name}.exe"))
    if candidates:
        return str(candidates[0])
    raise RuntimeError(f"{name}를 찾을 수 없습니다 (PATH 또는 winget 설치 확인 필요).")


_TOOLS: dict[str, str] = {}


def _tool(name: str) -> str:
    """ffmpeg/ffprobe 경로를 처음 쓸 때 찾는다(import 시점에 없어도 앱이 열리게 한다)."""
    if name not in _TOOLS:
        _TOOLS[name] = _find_ffmpeg(name)
    return _TOOLS[name]


def _synthesize(text: str, voice: str, out_path: Path) -> None:
    """합성은 공통 TTS 모듈을 거친다. 화자 음성(VOICE_POOL)은 활동 자극이므로 voice를 직접 지정한다."""
    from speech.service import default_service

    default_service().synthesize_to_file(text, voice, str(out_path))


def _trim_silence(in_path: Path, out_path: Path) -> None:
    # stop_periods 모드는 ffmpeg가 "정지 구간"을 처음 만나는 대로 거기서부터 전부 잘라내서,
    # 문장 중간의 자연스러운 쉼(콤마 등)에서 뒤를 통째로 날려버리는 버그가 있었다
    # (5.4초 문장이 0.7초로 잘림). 그래서 앞/뒤 각각 한 번씩만(start_periods 모드) 자르는
    # 표준 관용구(뒤집어서 앞만 자르기 x2)를 쓴다 - 문장 중간은 절대 건드리지 않는다.
    filt = "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05," \
           "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05"
    subprocess.run(
        [_tool("ffmpeg"), "-y", "-i", str(in_path), "-af", filt, str(out_path)],
        check=True, capture_output=True,
    )


def _duration_ms(path: Path) -> int:
    result = subprocess.run(
        [_tool("ffprobe"), "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        check=True, capture_output=True, text=True,
    )
    return round(float(result.stdout.strip()) * 1000)


def _render_one(text: str, voice: str, audio_dir: Path, basename: str) -> tuple[str, int]:
    raw_path = audio_dir / f"{basename}.raw.mp3"
    final_path = audio_dir / f"{basename}.mp3"
    _synthesize(text, voice, raw_path)
    _trim_silence(raw_path, final_path)
    raw_path.unlink()
    duration_ms = _duration_ms(final_path)
    return str(final_path.relative_to(_REPO_ROOT)).replace("\\", "/"), duration_ms


def build() -> None:
    audio_dir = _REPO_ROOT / AUDIO_DIR
    audio_dir.mkdir(parents=True, exist_ok=True)

    scripts = load_scripts()
    utterance_entries: list[ManifestEntry] = []
    voice_line_entries: list[VoiceLineEntry] = []
    short_warnings: list[str] = []

    for script_id in SCRIPT_IDS:
        for u in scripts[script_id]:
            for voice in VOICE_POOL:
                basename = f"{script_id}_{u.index}_{voice}"
                file, duration_ms = _render_one(u.text, voice, audio_dir, basename)
                if duration_ms < MIN_UTT_MS:
                    short_warnings.append(f"{script_id}#{u.index} ({voice}): {duration_ms}ms < {MIN_UTT_MS}ms - 미출고")
                    continue
                utterance_entries.append(ManifestEntry(script_id=script_id, index=u.index, voice=voice, file=file, duration_ms=duration_ms))
                print(f"렌더됨: {basename} ({duration_ms}ms)", flush=True)

    for kind, text in (("guide", GUIDE_TEXT), ("cue", CUE_TEXT)):
        for voice in VOICE_POOL:
            basename = f"{kind}_{voice}"
            file, duration_ms = _render_one(text, voice, audio_dir, basename)
            voice_line_entries.append(VoiceLineEntry(kind=kind, voice=voice, file=file, duration_ms=duration_ms))
            print(f"렌더됨: {basename} ({duration_ms}ms)", flush=True)

    manifest = Manifest(utterances=utterance_entries, voice_lines=voice_line_entries)
    save_manifest(manifest, MANIFEST_PATH)

    print(f"\n완료: 발화 {len(utterance_entries)}개, 안내음성 {len(voice_line_entries)}개, mode={MODE}", flush=True)
    if short_warnings:
        print("짧은 발화(미출고):", file=sys.stderr)
        for w in short_warnings:
            print(" -", w, file=sys.stderr)


if __name__ == "__main__":
    build()
