import asyncio
import threading

import numpy as np
import pytest
from PyQt5.QtCore import QCoreApplication
from PyQt5.QtWidgets import QApplication

from activities.cheonggi_baekgi import config, tts_build
from activities.cheonggi_baekgi.items import assemble_session, parse_dsl, stratified_subset, tts_sentence
from activities.cheonggi_baekgi.manifest import (
    manifest_hash,
    pool_from_manifest,
    sha256_file,
    verify_manifest,
)
from activities.cheonggi_baekgi.playback import ItemPlayback

_APP = QApplication.instance() or QApplication([])
SR = config.BUILD_SAMPLE_RATE
WORD_MS, PAUSE_MS, LEAD_MS = 200, 250, 370


def _tone(ms):
    t = np.arange(int(SR * ms / 1000)) / SR
    return (0.5 * np.sin(2 * np.pi * 220 * t)).astype(np.float32)


def _silence(ms):
    return np.zeros(int(SR * ms / 1000), dtype=np.float32)


def _speech_for(text, pauses=True):
    """합성 음성: 발화 전 370ms 무음, 어절당 200ms 발화, 쉼표/마침표 뒤 250ms 휴지."""
    parts = [_silence(LEAD_MS)]
    chunk = 0
    for word in text.split():
        chunk += 1
        if word.endswith((",", ".")):
            parts.append(_tone(WORD_MS * chunk))
            parts.append(_silence(PAUSE_MS if pauses else 0))
            chunk = 0
    if chunk:
        parts.append(_tone(WORD_MS * chunk))
    parts.append(_silence(150))
    return np.concatenate(parts)


def _fake_synth(pauses=True):
    async def synth(text):
        return _speech_for(text, pauses).tobytes()

    return synth


def _fake_decode(data):
    return np.frombuffer(data, dtype=np.float32)


def test_clause_timing_is_measured_from_the_wav_and_predicate_from_prefix():
    item = parse_dsl("F1,J2")
    samples = _speech_for(tts_sentence(item))

    clauses = asyncio.run(tts_build.extract_clause_timing(item, samples, _fake_synth(), _fake_decode, {}))

    assert [c["onset_ms"] for c in clauses] == pytest.approx([370, 1420], abs=10)
    assert [c["offset_ms"] for c in clauses] == pytest.approx([1170, 2220], abs=10)
    assert [c["predicate_onset_ms"] for c in clauses] == pytest.approx([970, 2020], abs=10)
    assert [(c["key"], c["count"], c["neg"]) for c in clauses] == [("F", 1, False), ("J", 2, False)]


def test_three_clause_negation_timing():
    item = parse_dsl("~F1,~J2,F2")
    clauses = asyncio.run(
        tts_build.extract_clause_timing(item, _speech_for(tts_sentence(item)), _fake_synth(), _fake_decode, {})
    )

    assert len(clauses) == 3 and clauses[0]["neg"] and clauses[2]["neg"] is False
    assert all(c["onset_ms"] < c["predicate_onset_ms"] < c["offset_ms"] for c in clauses)
    assert clauses[1]["onset_ms"] > clauses[0]["offset_ms"]


def test_timing_fails_when_pauses_do_not_separate_clauses():
    item = parse_dsl("F1,J2")
    samples = _speech_for(tts_sentence(item), pauses=False)

    assert asyncio.run(tts_build.extract_clause_timing(item, samples, _fake_synth(), _fake_decode, {})) is None


def _build(tmp_path, items, pauses=True):
    return asyncio.run(tts_build.build_pool(items, tmp_path / "audio", _fake_synth(pauses), _fake_decode))


def test_manifest_fields_hash_and_verification(tmp_path):
    items = [parse_dsl("F1,J2"), parse_dsl("~F1,J2")]
    manifest = _build(tmp_path, items)

    entry = manifest["items"]["F1,J2"]
    for key in ("item_id", "text", "audio_file", "duration_ms", "sha256", "clauses", "timing_ok", "timing_method"):
        assert key in entry
    assert set(manifest["tts"]) == {"voice", "rate", "pitch", "edge_tts_version"}
    assert manifest["generated_at"] and manifest["timing_quality"] == "unverified"
    assert entry["sha256"] == sha256_file(tmp_path / "audio" / entry["audio_file"])
    assert entry["duration_ms"] > 0 and entry["text"] == tts_sentence(items[0])
    assert verify_manifest(manifest, tmp_path / "audio") == []

    again = _build(tmp_path, items)
    assert again["manifest_hash"] == manifest["manifest_hash"]  # 생성 시각을 뺀 해시는 같다
    assert manifest_hash({k: v for k, v in manifest.items() if k != "manifest_hash"}) == manifest["manifest_hash"]


def test_verify_detects_tampering_and_missing_files(tmp_path):
    manifest = _build(tmp_path, [parse_dsl("F1,J2"), parse_dsl("~F1,J2")])
    audio = tmp_path / "audio"
    (audio / manifest["items"]["F1,J2"]["audio_file"]).write_bytes(b"tampered")
    (audio / manifest["items"]["~F1,J2"]["audio_file"]).unlink()

    problems = verify_manifest(manifest, audio)
    assert any("sha256 mismatch" in p for p in problems) and any("missing" in p for p in problems)


def test_items_without_valid_timing_are_excluded_from_the_pool(tmp_path):
    manifest = _build(tmp_path, [parse_dsl("F1,J2")], pauses=False)

    assert manifest["items"]["F1,J2"]["timing_ok"] is False
    assert pool_from_manifest(manifest) == []


def test_session_can_be_assembled_from_a_150_item_manifest(tmp_path):
    manifest = _build(tmp_path, stratified_subset(150, seed=3))
    pool = pool_from_manifest(manifest)

    assert len(pool) == 150 and all(len(item.clauses) == item.num_actions for item in pool)
    plan = assemble_session(5, pool)
    assert {t.item.dsl for t in plan if not t.is_practice} <= {i.dsl for i in pool}


def test_synthesis_retries_then_succeeds(monkeypatch):
    import edge_tts

    attempts = []

    class Flaky:
        def __init__(self, *args, **kwargs):
            pass

        async def stream(self):
            attempts.append(1)
            if len(attempts) < 3:
                raise ConnectionError("network down")
            yield {"type": "audio", "data": b"abc"}

    monkeypatch.setattr(edge_tts, "Communicate", Flaky)
    monkeypatch.setattr(config, "BUILD_TTS_RETRY_BASE_S", 0)

    assert asyncio.run(tts_build.synth_mp3("안녕")) == b"abc" and len(attempts) == 3


def test_synthesis_gives_up_after_max_retries(monkeypatch):
    import edge_tts

    class Down:
        def __init__(self, *args, **kwargs):
            pass

        async def stream(self):
            raise ConnectionError("network down")
            yield  # pragma: no cover

    monkeypatch.setattr(edge_tts, "Communicate", Down)
    monkeypatch.setattr(config, "BUILD_TTS_RETRY_BASE_S", 0)

    with pytest.raises(RuntimeError, match="3 attempts"):
        asyncio.run(tts_build.synth_mp3("안녕"))


def test_failed_items_are_reported_not_fatal(tmp_path):
    async def broken(text):
        raise RuntimeError("no network")

    manifest = asyncio.run(tts_build.build_pool([parse_dsl("F1,J2")], tmp_path / "a", broken, _fake_decode))

    assert manifest["items"] == {} and "F1,J2" in manifest["failures"]


class FakePlayer:
    def __init__(self, fail=False, onset_s=12.5):
        self.played, self.fail, self.onset_s = [], fail, onset_s

    def preload(self, path):
        self.played.append(("preload", path))

    def play(self, path, on_onset=None):
        if self.fail:
            raise OSError("device gone")
        if on_onset:
            on_onset(self.onset_s)
        self.played.append(("play", path))
        return self.onset_s, 0.01


def _playback_fixture(tmp_path, player):
    manifest = _build(tmp_path, [parse_dsl("F1,J2")])
    playback = ItemPlayback(manifest, tmp_path / "audio", player)
    events = []
    playback.started.connect(lambda ms: events.append(("started", ms)))
    playback.finished.connect(lambda: events.append(("finished",)))
    playback.error.connect(lambda message: events.append(("error", message)))
    return playback, events


def test_playback_emits_started_then_finished_exactly_once(tmp_path):
    playback, events = _playback_fixture(tmp_path, FakePlayer())

    playback.play("F1,J2")
    playback.wait(5)
    QCoreApplication.processEvents()  # 스레드에서 보낸 시그널은 큐를 거친다

    assert events == [("started", 12500.0), ("finished",)]


def test_playback_missing_file_emits_error_and_no_finished(tmp_path):
    playback, events = _playback_fixture(tmp_path, FakePlayer())
    playback.path_for("F1,J2").unlink()

    playback.play("F1,J2")
    playback.wait(5)
    QCoreApplication.processEvents()  # 스레드에서 보낸 시그널은 큐를 거친다

    assert len(events) == 1 and events[0][0] == "error" and "missing" in events[0][1]


def test_playback_unknown_item_and_device_failure_emit_error(tmp_path):
    playback, events = _playback_fixture(tmp_path, FakePlayer(fail=True))

    playback.play("J1,F1")
    playback.play("F1,J2")
    playback.wait(5)
    QCoreApplication.processEvents()  # 스레드에서 보낸 시그널은 큐를 거친다

    assert [e[0] for e in events] == ["error", "error"]
    assert "not in manifest" in events[0][1] and "device gone" in events[1][1]


def test_playback_preload_reports_missing_items(tmp_path):
    playback, _ = _playback_fixture(tmp_path, FakePlayer())
    playback.path_for("F1,J2").unlink()

    assert playback.preload(["F1,J2"]) == ["F1,J2"]


def test_session_code_has_no_network_or_tts_imports():
    import activities.cheonggi_baekgi.playback as playback_module
    import activities.cheonggi_baekgi.scoring as scoring_module

    for module in (playback_module, scoring_module):
        source = open(module.__file__, encoding="utf-8").read()
        assert "edge_tts" not in source and "requests" not in source and "urllib" not in source
