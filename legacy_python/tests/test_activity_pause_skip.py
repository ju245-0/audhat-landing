"""활동별 일시정지 · 다시 시작("재시작" 태그) · Skip("skip" 값) · Enter 녹음 종료 · 노래 속 단어 여러 곡."""
import sys
import threading
import time
from pathlib import Path

import pytest
from PyQt5.QtCore import QCoreApplication
from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from integration_helpers import fake_trial  # noqa: E402

from activities.dictation.pipeline import TrialAborted  # noqa: E402
from activities.dictation.schema import Sentence  # noqa: E402
from core.flow.pause import PauseControl  # noqa: E402
from ui.dictation_session_worker import DictationSessionWorker  # noqa: E402

_APP = QApplication.instance() or QApplication([])


def _wait(condition, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        QCoreApplication.processEvents()
        if condition():
            return True
        time.sleep(0.005)
    return False


# ------------------------------------------------------------------ 받아 말하기
@pytest.fixture
def dictation(monkeypatch, tmp_path):
    from activities.dictation import repository

    sessions = tmp_path / "s"
    state = {"calls": [], "block_first_call": True, "recording_hook": None}

    def fake_run_trial(sentence, tts, stt, session_timer, session_id, user_id, trial_index, block_index, **kwargs):
        state["calls"].append(trial_index)
        abort, enter, on_rec = kwargs["abort_event"], kwargs.get("enter_event"), kwargs.get("on_recording_start")
        if state.get("hold_first") and len(state["calls"]) == 1:
            if on_rec:
                on_rec()
            state["recording"].set()
            while not abort.is_set():
                time.sleep(0.005)
            raise TrialAborted()
        if on_rec:
            on_rec()
        return fake_trial(sentence, trial_index, block_index, session_id, user_id)

    monkeypatch.setattr("ui.dictation_session_worker.run_trial", fake_run_trial)
    monkeypatch.setattr("ui.dictation_session_worker.save_trial", lambda trial: repository.save_trial(trial, sessions))
    monkeypatch.setattr("ui.dictation_session_worker.save_session_summary", lambda summary: repository.save_session_summary(summary, sessions))
    state["recording"] = threading.Event()
    return state


def _make_worker(n=2, batch=2):
    from activities.dictation.question_bank import load_question_bank

    worker = DictationSessionWorker(load_question_bank()[:n], tts=object(), stt=object(), session_id="DP", user_id="u", batch_size=batch)
    events = {"blocks": [], "trials": [], "skipped": [], "done": []}
    worker.block_checkpoint.connect(lambda m, t: events["blocks"].append((m, t)))
    worker.trial_completed.connect(events["trials"].append)
    worker.trial_skipped.connect(lambda i, b, s: events["skipped"].append(i))
    worker.session_completed.connect(events["done"].append)
    return worker, events


def test_enter_is_ignored_while_the_sentence_plays_and_counts_only_while_recording():
    worker, _ = _make_worker()
    assert worker.notify_enter() is False and not worker._enter_event.is_set()  # 문제 음성 재생 중 Enter는 무시
    worker.recording = True
    assert worker.notify_enter() is True and worker._enter_event.is_set()


def test_pause_discards_the_running_trial_and_replays_it_with_the_restart_tag(dictation):
    dictation["hold_first"] = True
    worker, events = _make_worker()
    worker.start()
    assert dictation["recording"].wait(3)
    worker.pause()
    time.sleep(0.1)
    assert events["trials"] == [] and worker.pause_control.paused  # 멈춘 동안 아무 것도 저장되지 않는다
    worker.resume()
    assert _wait(lambda: len(events["blocks"]) == 1)
    assert dictation["calls"][:2] == [1, 1]  # 같은 문제를 처음부터 다시 재생
    assert events["trials"][0].tags == ["재시작"] and events["trials"][1].tags == []
    assert events["blocks"] == [(1, 1)]  # 마지막 블록도 블록 종료를 알린다
    worker.continue_after_checkpoint()
    assert _wait(lambda: events["done"])
    worker.wait(2000)


def test_skip_records_a_skip_instead_of_a_trial_and_moves_on(dictation):
    dictation["hold_first"] = True
    worker, events = _make_worker()
    worker.start()
    assert dictation["recording"].wait(3)
    worker.skip_current()
    assert _wait(lambda: events["skipped"] == [1] and len(events["trials"]) == 1)
    assert events["trials"][0].trial_index == 2
    assert _wait(lambda: events["blocks"])
    worker.continue_after_checkpoint()
    assert _wait(lambda: events["done"])
    worker.wait(2000)


def test_stop_during_a_block_wait_ends_the_worker_without_finishing(dictation):
    worker, events = _make_worker()
    worker.start()
    assert _wait(lambda: events["blocks"])
    worker.stop()
    assert worker.wait(3000) and events["done"] == []


# ------------------------------------------------------------------ 노래 속 단어 찾기: 여러 곡 · 일시정지 · Skip
def _song_window(tmp_path, packs=2, blocks=2, per_block=1, player=None):
    from activities.song_word.pack import load_pack
    from core.scoring.engine import load_config
    from test_integration_song_word import make_pack_root
    from ui.song_word.song_word_window import SongWordWindow

    root = make_pack_root(tmp_path)
    pack = load_pack("t_pack", load_config(), root)
    return SongWordWindow([pack] * packs, grace_ms=10, audio_player=player, blocks=blocks, problems_per_block=per_block), pack


class _Player:
    def __init__(self):
        self.plays = 0
        self.gate = threading.Event()
        self.hold = False
        self.window = None

    def preload(self, path):
        pass

    def stop(self):
        self.gate.set()

    def reset(self):
        self.gate.clear()

    def play(self, path, on_onset=None):
        self.plays += 1
        onset = time.perf_counter()
        if on_onset:
            on_onset(onset)
        if self.hold and self.plays == 1:
            self.gate.wait(3)
        else:
            self.window.record_key("SPACE", onset + 0.01)
        return onset, 0.0


def _drive_until_report(window):
    assert _wait(lambda: window.stack.currentWidget() is window.report_screen)


def test_each_problem_is_a_song_with_its_own_report_and_blocks_follow_problems_per_block(tmp_path):
    player = _Player()
    window, _ = _song_window(tmp_path, packs=4, blocks=2, per_block=2, player=player)
    player.window = window
    items, blocks, done = [], [], []
    window.flow_item_recorded.connect(items.append)
    window.flow_block_completed.connect(lambda m, n: blocks.append((m, n)))
    window.activity_completed.connect(done.append)
    window.flow_begin()
    for number in range(4):
        _drive_until_report(window)
        window.submit_report("5")
        if number in (1, 3):  # 블록의 두 번째 문제가 끝나면 블록 종료
            assert _wait(lambda: len(blocks) == number // 2 + 1)
            assert len(blocks) == number // 2 + 1
            window.flow_continue_block()
    assert blocks == [(1, 2), (2, 2)] and len(items) == 4 and [i["block"] for i in items] == [1, 1, 2, 2]
    assert len(done) == 1 and len(done[0]) == 4 and player.plays == 4
    assert all(r["report"]["reported"] == 5 for r in done[0])
    window.close()


def test_the_target_word_cue_is_spoken_before_every_song_after_the_instruction(tmp_path):
    """"제시어는 {목표 단어}입니다."가 곡마다 노래가 시작되기 전에 읽힌다(목표 단어는 음원 팩 설정에서 온다)."""
    from activities.song_word.pack import load_pack
    from core.scoring.engine import load_config
    from test_integration_song_word import make_pack_root
    from ui.song_word.song_word_window import SongWordWindow

    pack = load_pack("t_pack", load_config(), make_pack_root(tmp_path))
    player = _Player()
    order = []
    original_play = player.play

    def play(path, on_onset=None):
        order.append("play")
        return original_play(path, on_onset)

    player.play = play
    window = SongWordWindow([pack] * 2, grace_ms=10, audio_player=player, blocks=2, problems_per_block=1,
                            cue_speaker=lambda text: order.append(text))
    player.window = window
    blocks = []
    window.flow_block_completed.connect(lambda m, n: blocks.append(m))
    window.flow_begin()
    try:
        _drive_until_report(window)
        window.submit_report("5")
        assert _wait(lambda: len(blocks) == 1)
        window.flow_continue_block()
        _drive_until_report(window)
        cue = f"제시어는 {pack.target_word}입니다."
        assert order == [cue, "play", cue, "play"]
        assert window.target_label.text() == f"목표 단어: {pack.target_word}"  # 화면 표시는 그대로
    finally:
        window.close()


def test_pause_restarts_the_song_from_the_beginning_with_the_restart_tag(tmp_path):
    player = _Player()
    player.hold = True
    window, _ = _song_window(tmp_path, packs=1, blocks=1, per_block=1, player=player)
    player.window = window
    items = []
    window.flow_item_recorded.connect(items.append)
    window.flow_begin()
    assert _wait(lambda: player.plays == 1)
    window.flow_pause()
    time.sleep(0.1)
    assert window.stack.currentWidget() is not window.report_screen  # 멈춘 동안 보고 화면으로 가지 않는다
    window.flow_resume()
    _drive_until_report(window)
    assert player.plays == 2  # 처음부터 다시 재생
    window.submit_report("3")
    assert items[0]["tags"] == ["재시작"] and items[0]["response"] == "3"
    window.close()


def test_skip_records_the_song_as_skipped_and_goes_to_the_block_end(tmp_path):
    player = _Player()
    player.hold = True
    window, _ = _song_window(tmp_path, packs=1, blocks=1, per_block=1, player=player)
    player.window = window
    items, blocks = [], []
    window.flow_item_recorded.connect(items.append)
    window.flow_block_completed.connect(lambda m, n: blocks.append((m, n)))
    window.flow_begin()
    assert _wait(lambda: player.plays == 1)
    window.flow_skip_item()
    assert items == [{"block": 1, "stimulus": "t_pack", "tags": [], "value": "skip"}] and blocks == [(1, 1)]
    window.close()


def test_playlist_uses_every_usable_pack_in_the_folder_without_code_changes(tmp_path):
    import json

    from activities.song_word.pack import load_playlist
    from core.scoring.engine import load_config
    from test_integration_song_word import META

    root = tmp_path / "packs"
    for name in ("pack_b", "pack_a"):
        folder = root / name
        folder.mkdir(parents=True)
        (folder / "a.mp3").write_bytes(b"x")
        (folder / "meta.json").write_text(json.dumps({**META, "pack_id": name}), encoding="utf-8")
    assert [p.pack_id for p in load_playlist(load_config(), root)] == ["pack_a", "pack_b"]  # 폴더를 넣기만 하면 곡이 늘어난다
    assert [p.pack_id for p in load_playlist(load_config(), root, "pack_b")] == ["pack_b"]


# ------------------------------------------------------------------ 목소리 반응하기: 일시정지 · Skip (문제 단위)
class _StubAudio:
    def preload(self, path):
        pass

    def stop(self):
        pass

    def reset(self):
        pass


def _voice_worker():
    from ui.voice_reaction.session_worker import VoiceReactionSessionWorker

    worker = VoiceReactionSessionWorker("S", "u", tts=None, audio_player=_StubAudio(), play_sound=lambda p: None, beep=lambda f, d: None,
                                        blocks=1, problems_per_block=1)
    recorded = []
    worker.problem_recorded.connect(recorded.append)
    return worker, recorded


def _fake_problem():
    return type("P", (), {"script_id": "proto_001"})()


def test_voice_problem_interrupted_by_pause_is_replayed_after_resume_with_the_restart_tag(monkeypatch):
    worker, recorded = _voice_worker()
    monkeypatch.setattr("ui.voice_reaction.session_worker.BETWEEN_PROBLEMS_S", 0)
    calls = []

    def fake_run(index, problem):
        calls.append(index)
        if len(calls) == 1:
            worker.pause()  # 첫 시도 도중 일시정지: 이 시도는 버려진다
            return None
        return {"events": [], "presses": [], "raw": {}, "record": object(), "latencies": []}

    monkeypatch.setattr(worker, "_run_problem", fake_run)
    monkeypatch.setattr(worker, "_commit", lambda r: ([], []))
    result = {}
    thread = threading.Thread(target=lambda: result.setdefault("ok", worker._run_problem_with_pause(0, _fake_problem(), 1)))
    thread.start()
    time.sleep(0.15)
    assert calls == [0] and recorded == [] and thread.is_alive()  # 멈춘 동안 기록도 진행도 없다
    worker.resume()
    thread.join(3)
    assert result["ok"] is True and calls == [0, 0]  # 같은 문제를 cue부터 다시
    QCoreApplication.processEvents()
    assert recorded[0]["tags"] == ["재시작"] and recorded[0]["block"] == 1


def test_voice_skip_records_skip_without_scoring(monkeypatch):
    worker, recorded = _voice_worker()
    monkeypatch.setattr("ui.voice_reaction.session_worker.BETWEEN_PROBLEMS_S", 0)

    def fake_run(index, problem):
        worker.skip_current()
        return None

    monkeypatch.setattr(worker, "_run_problem", fake_run)
    assert worker._run_problem_with_pause(0, _fake_problem(), 1) is True
    QCoreApplication.processEvents()
    assert recorded == [{"block": 1, "stimulus": "proto_001", "value": "skip", "tags": []}]
    assert worker.events == [] and worker.problems == []  # 건너뛴 문제는 채점 자료에 들어가지 않는다


def test_voice_scripts_are_discovered_from_the_script_file_and_manifest(monkeypatch):
    from activities.voice_reaction.config import VOICE_POOL
    from ui.voice_reaction.session_worker import available_script_ids

    class U:
        def __init__(self, index):
            self.index = index

    scripts = {"ready": [U(0), U(1)], "no_audio": [U(0)]}

    class Manifest:
        def utterance(self, script_id, index, voice):
            if script_id == "no_audio":
                raise KeyError
            assert voice in VOICE_POOL

    assert available_script_ids(scripts, Manifest()) == ["ready"]  # 음원이 있는 대본만 출제 대상


def test_song_and_voice_requests_larger_than_the_available_content_are_capped_with_a_warning(tmp_path):
    window, _ = _song_window(tmp_path, packs=3, blocks=4, per_block=2)  # 8문제 요청, 곡은 3개
    try:
        assert window.planned_problems == 3 and window.blocks == 2  # 가능한 만큼만(곡 3개 = 블록 2개)
        assert "3개" in window.shortfall_warning and "8문제" in window.shortfall_warning
    finally:
        window.close()
    from activities.voice_reaction.config import VOICE_POOL  # noqa: F401
    from ui.voice_reaction.voice_reaction_window import VoiceReactionWindow

    voice = VoiceReactionWindow(tts=None, block_count=5, problems_per_block=4)
    try:
        planned, warning = voice._capacity_probe()
        assert planned == voice.planned_problems and planned <= 20
        assert (warning is not None) == (planned < 20)
    finally:
        voice.close()
