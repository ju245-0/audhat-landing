import re
import time
from collections.abc import Callable
from pathlib import Path


from activities.recall_answer.clock import monotonic_seconds
from activities.recall_answer.config import (
    AUDIO_DIR,
    AUDIO_EXTENSION,
    CONTENT_START_SIGNAL_DURATION_MS,
    QUESTION_START_SIGNAL_HZ,
    STORY_START_SIGNAL_HZ,
)

def playsound(path: str) -> None:
    """음원 파일 재생은 공통 TTS 모듈을 거친다(멈출 수 있게)."""
    from speech.service import default_service

    default_service().play_file(path)


_ASSET_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]+$")


def resolve_audio_path(audio_id: str, audio_dir: Path = AUDIO_DIR) -> Path:
    if not _ASSET_ID_PATTERN.fullmatch(audio_id):
        raise ValueError("audio_id must contain only letters, digits, underscores, or hyphens")
    root = audio_dir.resolve()
    path = (root / f"{audio_id}{AUDIO_EXTENSION}").resolve()
    if path.parent != root:
        raise ValueError("audio_id resolves outside the audio directory")
    if not path.is_file():
        raise FileNotFoundError(f"Audio asset is not available: {path.name}")
    return path


def play_audio(
    audio_id: str,
    *,
    audio_dir: Path = AUDIO_DIR,
    player: Callable[[str], object] = playsound,
    clock: Callable[[], float] = monotonic_seconds,
) -> float:
    """Play a bundled local audio asset and return the monotonic finish timestamp."""
    path = resolve_audio_path(audio_id, audio_dir)
    return _play_resolved_audio(path, player, clock)


def play_story(
    audio_id: str,
    *,
    audio_dir: Path = AUDIO_DIR,
    player: Callable[[str], object] = playsound,
    signal_player: Callable[[int, int], object] | None = None,
    clock: Callable[[], float] = monotonic_seconds,
) -> float:
    path = resolve_audio_path(audio_id, audio_dir)
    play_content_start_signal(STORY_START_SIGNAL_HZ, signal_player=signal_player)
    return _play_resolved_audio(path, player, clock)


def play_question(
    audio_id: str,
    *,
    audio_dir: Path = AUDIO_DIR,
    player: Callable[[str], object] = playsound,
    signal_player: Callable[[int, int], object] | None = None,
    clock: Callable[[], float] = monotonic_seconds,
) -> float:
    path = resolve_audio_path(audio_id, audio_dir)
    play_content_start_signal(QUESTION_START_SIGNAL_HZ, signal_player=signal_player)
    return _play_resolved_audio(path, player, clock)


def play_content_start_signal(
    frequency_hz: int,
    *,
    signal_player: Callable[[int, int], object] | None = None,
) -> None:
    if signal_player is None:
        import winsound

        signal_player = winsound.Beep
    signal_player(frequency_hz, CONTENT_START_SIGNAL_DURATION_MS)


def _play_resolved_audio(
    path: Path,
    player: Callable[[str], object],
    clock: Callable[[], float],
) -> float:
    player(str(path))
    return clock()