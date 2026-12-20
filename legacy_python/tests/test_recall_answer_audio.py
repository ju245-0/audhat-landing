import pytest

from activities.recall_answer.audio import play_audio, play_question, play_story, resolve_audio_path
from activities.recall_answer.config import (
    CONTENT_START_SIGNAL_DURATION_MS,
    QUESTION_START_SIGNAL_HZ,
    STORY_START_SIGNAL_HZ,
)


def test_resolve_audio_uses_configured_local_directory_and_extension(tmp_path):
    asset = tmp_path / "story_01.mp3"
    asset.write_bytes(b"test-audio")

    assert resolve_audio_path("story_01", tmp_path) == asset.resolve()


def test_play_audio_returns_monotonic_timestamp_after_player_finishes(tmp_path):
    asset = tmp_path / "question_01.mp3"
    asset.write_bytes(b"test-audio")
    calls = []
    clock_values = iter([10.0, 10.25])

    def fake_player(path):
        calls.append(path)

    result = play_audio(
        "question_01",
        audio_dir=tmp_path,
        player=fake_player,
        clock=lambda: next(clock_values),
    )

    assert calls == [str(asset.resolve())]
    assert result == 10.0


def test_play_audio_does_not_return_timestamp_if_playback_fails(tmp_path):
    (tmp_path / "question_01.mp3").write_bytes(b"test-audio")
    clock_calls = []

    def failed_player(_path):
        raise RuntimeError("playback failed")

    def fake_clock():
        clock_calls.append(True)
        return 12.0

    with pytest.raises(RuntimeError, match="playback failed"):
        play_audio("question_01", audio_dir=tmp_path, player=failed_player, clock=fake_clock)

    assert clock_calls == []


@pytest.mark.parametrize("asset_id", ["../escape", "folder/asset", "folder\\asset", "", "."])
def test_audio_id_cannot_escape_audio_directory(tmp_path, asset_id):
    with pytest.raises(ValueError, match="audio_id"):
        resolve_audio_path(asset_id, tmp_path)


def test_missing_audio_asset_fails_before_player_is_called(tmp_path):
    player_calls = []

    with pytest.raises(FileNotFoundError, match="Audio asset is not available"):
        play_audio("missing", audio_dir=tmp_path, player=lambda path: player_calls.append(path))

    assert player_calls == []


@pytest.mark.parametrize(
    ("play_content", "expected_frequency"),
    [(play_story, STORY_START_SIGNAL_HZ), (play_question, QUESTION_START_SIGNAL_HZ)],
)
def test_content_signal_is_distinct_and_precedes_local_audio(
    tmp_path, play_content, expected_frequency
):
    (tmp_path / "asset.mp3").write_bytes(b"test-audio")
    calls = []

    def fake_signal(frequency, duration):
        calls.append(("signal", frequency, duration))

    def fake_audio(path):
        calls.append(("audio", path))

    finish = play_content(
        "asset",
        audio_dir=tmp_path,
        player=fake_audio,
        signal_player=fake_signal,
        clock=lambda: 42.5,
    )

    assert calls[0] == ("signal", expected_frequency, CONTENT_START_SIGNAL_DURATION_MS)
    assert calls[1][0] == "audio"
    assert finish == 42.5


def test_missing_content_does_not_emit_a_start_signal(tmp_path):
    signals = []

    with pytest.raises(FileNotFoundError):
        play_story("missing", audio_dir=tmp_path, signal_player=lambda *args: signals.append(args))

    assert signals == []
