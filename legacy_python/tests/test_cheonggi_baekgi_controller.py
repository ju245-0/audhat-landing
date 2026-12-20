import heapq

import pytest

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.controller import SessionController, State
from activities.cheonggi_baekgi.items import PlannedTrial, parse_dsl
from activities.cheonggi_baekgi.scoring import ScoringConfig, aggregate_session

DURATION_MS = 4000  # onset 1000 -> offset 5000 (D-4와 같은 숫자)
CLAUSES = ({"onset_ms": 0, "offset_ms": 1500, "predicate_onset_ms": 900},
           {"onset_ms": 1700, "offset_ms": 3800, "predicate_onset_ms": 2900})


class FakeTime:
    def __init__(self):
        self.now = 0.0
        self._heap, self._seq, self._cancelled = [], 0, set()

    def now_ms(self):
        return self.now

    def call_later(self, delay_ms, fn):
        self._seq += 1
        token = self._seq
        heapq.heappush(self._heap, (self.now + delay_ms, token, fn))
        return token

    def cancel(self, token):
        if token is not None:
            self._cancelled.add(token)

    def advance_to(self, when):
        while self._heap and self._heap[0][0] <= when:
            at, token, fn = heapq.heappop(self._heap)
            if token in self._cancelled:
                continue
            self.now = at
            fn()
        self.now = max(self.now, when)


class FakeView:
    def __init__(self):
        self.calls = []

    def show_blank(self): self.calls.append("blank")
    def show_trial(self): self.calls.append("trial")
    def focus_input(self): self.calls.append("focus")
    def show_practice_feedback(self, response, target, ms): self.calls.append(("feedback", response, target, ms))
    def show_example_answer(self, response, target, ended_with_enter):
        self.calls.append(("example_answer", response, target, ended_with_enter))
    def show_waiting_focus(self): self.calls.append("waiting_focus")
    def show_block_end(self, block, count): self.calls.append(("block_end", block, count))
    def session_complete(self): self.calls.append("complete")
    def session_ended(self, reason): self.calls.append(("ended", reason))


class FakePlayback:
    def __init__(self):
        self.played = []

    def play(self, dsl):
        self.played.append(dsl)


class FakeStore:
    def __init__(self):
        self.trials, self.sessions = [], []

    def append_trial(self, trial): self.trials.append(trial)
    def finalize_session(self, session): self.sessions.append(session)


def _manifest(dsls):
    return {"items": {d: {"duration_ms": DURATION_MS} for d in dsls}, "manifest_hash": "abc123",
            "tts": {"edge_tts_version": "7.2.8"}}


def _item(dsl):
    item = parse_dsl(dsl)
    clauses = [dict(c, key=i.key, count=i.count, neg=i.neg) for c, i in zip(CLAUSES, item.instructions)]
    return item.with_clauses(clauses)


def _make(plan_spec, end_idle_ms=2000):
    """plan_spec: [(blockindex, trialindex, is_practice, dsl)]"""
    plan = [PlannedTrial(b, t, p, _item(d)) for b, t, p, d in plan_spec]
    clock = FakeTime()
    view, playback, store = FakeView(), FakePlayback(), FakeStore()
    controller = SessionController(
        plan=plan, manifest=_manifest({d for *_, d in plan_spec}), playback=playback, view=view, store=store,
        scheduler=clock, clock=clock, userid="u", sessionid="s1", dayindex=1, seed=42,
        scoring_cfg=ScoringConfig.from_config(end_idle_ms=end_idle_ms),
    )
    return controller, clock, view, playback, store


MAIN_ONLY = [(1, 1, False, "F1,J2"), (1, 2, False, "~F1,J2")]
WITH_PRACTICE = [(0, 1, True, "F1,J2"), (0, 2, True, "~F1,J2"), (1, 1, False, "F1,J2"), (1, 2, False, "J2,~F1")]


def _start_audio(controller, clock, onset=1000.0):
    """ITI가 지나 재생이 요청된 뒤 소리가 시작되는 시점까지 진행."""
    clock.advance_to(clock.now + config.ITI_MS)
    if onset > clock.now:
        clock.advance_to(onset)
    controller.on_playback_started(onset)


def _press(controller, clock, key, t):
    clock.advance_to(t)
    controller.on_key(key, "press", t, 0)


def _next_trial(controller, clock, playback, presses=()):
    """다음 재생 요청까지 시간을 진행하고, 소리를 시작시키고, presses[(key, 상대ms)]를 누른 뒤 trial 종료까지 진행."""
    before = len(playback.played)
    for _ in range(400):
        if len(playback.played) > before:
            break
        clock.advance_to(clock.now + 100)
    assert len(playback.played) == before + 1, "playback was not requested"
    onset = clock.now + 10
    offset = onset + DURATION_MS
    clock.advance_to(onset)
    controller.on_playback_started(onset)
    finished = False
    for key, rel in presses:
        if onset + rel > offset and not finished:
            clock.advance_to(offset)
            controller.on_playback_finished()
            finished = True
        _press(controller, clock, key, onset + rel)
    if not finished:
        clock.advance_to(max(clock.now, offset))
        controller.on_playback_finished()  # 음원 종료 신호는 offset 무렵에 온다
    saved = len(controller.store.trials)
    for _ in range(400):
        if len(controller.store.trials) > saved:
            break
        clock.advance_to(clock.now + 100)


def test_iti_precedes_playback_and_input_is_only_accepted_after_started_event():
    controller, clock, view, playback, store = _make(MAIN_ONLY)

    controller.begin()
    assert view.calls == ["blank"] and playback.played == []
    controller.on_key("F", "press", 10, 0)  # ITI 중 입력: 무시
    clock.advance_to(config.ITI_MS)
    assert playback.played == ["F1,J2"] and view.calls[-2:] == ["blank", "focus"]
    controller.on_key("J", "press", 1010, 0)  # 재생 요청~소리 시작 전: 무시
    controller.on_playback_started(1100.0)
    assert view.calls[-1] == "trial"
    controller.on_key("F", "press", 1500, 0)
    controller.on_key("SPACE", "press", 1600, 0)
    controller.on_key("J", "press", 1700, 0)
    controller.on_key("J", "press", 1800, 0)
    clock.advance_to(1800 + 20000)

    record = store.trials[0]
    assert record.pre_onset_key_presses == 2
    assert record.response_events == "F␣JJ" and record.trial_accuracy is True
    assert record.audio_onset_ms == 1100.0 and record.audio_offset_ms == 1100.0 + DURATION_MS
    assert record.audio_finished_signal_ms is None


@pytest.mark.parametrize(
    "presses, t_end, reason",
    [([], 10000, "idle"), ([3000], 10000, "idle"), ([5600], 10000, "idle"), ([7000, 8500], 10500, "idle"),
     ([9500, 11000, 12000], 13000, "max")],  # 마지막 press가 12000이 되려면 끊기지 않고 이어져야 한다
)
def test_trial_end_follows_d4_rules_through_the_controller(presses, t_end, reason):
    controller, clock, _view, _playback, store = _make(MAIN_ONLY)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    for t in presses:
        _press(controller, clock, "F", t)

    clock.advance_to(t_end - 1)
    assert store.trials == []  # 종료 시각 전에는 끝나지 않는다
    clock.advance_to(t_end + 1)

    assert store.trials[0].trial_end_ms == t_end and store.trials[0].end_reason == reason


def test_reaching_the_required_number_of_keys_does_not_end_the_trial():
    controller, clock, _view, _playback, store = _make(MAIN_ONLY)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    for key, t in (("F", 1500), ("SPACE", 1600), ("J", 1700), ("J", 1800)):
        _press(controller, clock, key, t)

    clock.advance_to(5000)
    assert store.trials == []


def test_release_other_keys_and_autorepeat_are_recorded_but_do_not_affect_response():
    controller, clock, _view, _playback, store = _make(MAIN_ONLY)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    _press(controller, clock, "F", 1500)
    controller.on_key("F", "release", 1550, 7)
    controller.on_other_key()
    controller.on_other_key()
    controller.on_autorepeat_ignored()
    clock.advance_to(30000)

    record = store.trials[0]
    assert [e["event"] for e in record.key_events] == ["press", "release"]
    assert record.key_events[1]["qt_event_ts"] == 7
    assert (record.other_key_presses, record.autorepeat_ignored) == (2, 1)
    assert record.response_events == "F"


def test_practice_trials_are_saved_flagged_and_show_feedback_but_no_block_end(monkeypatch):
    monkeypatch.setattr(config, "PRACTICE_FEEDBACK", True)  # 기본값은 False(활동 중 정답 비공개): 켠 경우의 동작
    controller, clock, view, _playback, store = _make(WITH_PRACTICE)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    for key, t in (("F", 1500), ("SPACE", 1600), ("J", 1700), ("J", 1800)):
        _press(controller, clock, key, t)
    clock.advance_to(20000)

    assert store.trials[0].is_practice and store.trials[0].blockindex == 0
    assert ("feedback", "F␣JJ", "F␣JJ", config.PRACTICE_FEEDBACK_MS) in view.calls
    assert not any(isinstance(c, tuple) and c[0] == "block_end" for c in view.calls)


def test_example_is_recorded_but_unscored_and_continue_starts_the_first_main_trial():
    example_dsl = "F2,~J1,J1"
    plan = [
        PlannedTrial(0, 0, True, _item(example_dsl), is_example=True),
        PlannedTrial(1, 1, False, _item("F1,J2")),
    ]
    clock = FakeTime()
    view, playback, store = FakeView(), FakePlayback(), FakeStore()
    controller = SessionController(
        plan=plan, manifest=_manifest({example_dsl, "F1,J2"}), playback=playback, view=view, store=store,
        scheduler=clock, clock=clock, userid="u", sessionid="example", dayindex=1, seed=7,
    )

    controller.begin()
    _start_audio(controller, clock, 1000.0)
    for key, t in (("F", 1500), ("F", 1600), ("SPACE", 1700), ("SPACE", 1800), ("J", 1900)):
        _press(controller, clock, key, t)
    clock.advance_to(5000.0)
    controller.on_playback_finished()
    controller.on_enter(5001.0)

    record = store.trials[0]
    assert record.is_practice and record.tags == ["예제"]
    assert record.response_events == record.target_events == "FF␣␣J" and record.trial_accuracy
    assert view.calls[-1] == ("example_answer", "FF␣␣J", "FF␣␣J", True)
    assert aggregate_session(store.trials, controller.cfg)["n_trials"] == 0

    controller.on_example_continue()
    assert controller.current_is_example() is False and controller.state is State.ITI
    clock.advance_to(clock.now + config.ITI_MS)
    assert playback.played == [example_dsl, "F1,J2"]


def test_invalid_example_still_shows_its_answer_once_before_continuing():
    example_dsl = "F2,~J1,J1"
    plan = [
        PlannedTrial(0, 0, True, _item(example_dsl), is_example=True),
        PlannedTrial(1, 1, False, _item("F1,J2")),
    ]
    clock = FakeTime()
    view, playback, store = FakeView(), FakePlayback(), FakeStore()
    controller = SessionController(
        plan=plan, manifest=_manifest({example_dsl, "F1,J2"}), playback=playback, view=view, store=store,
        scheduler=clock, clock=clock, userid="u", sessionid="example-error", dayindex=1, seed=7,
    )

    controller.begin()
    clock.advance_to(config.ITI_MS)
    controller.on_playback_error("audio unavailable")

    assert store.trials[0].invalid and store.trials[0].tags == ["예제"]
    assert view.calls[-1] == ("example_answer", "", "FF␣␣J", False)
    controller.on_example_continue()
    assert controller.current_is_example() is False and controller.state is State.ITI


def test_full_session_flow_block_end_waits_for_done_and_then_completes():
    controller, clock, view, playback, store = _make(WITH_PRACTICE)
    controller.begin()
    for _ in range(4):
        _next_trial(controller, clock, playback)

    assert ("block_end", 1, 2) in view.calls  # 블록 trial 수 = 2 (칭찬 문구 {count})
    assert controller.state is State.BLOCK_END and len(playback.played) == 4
    clock.advance_to(clock.now + 60000)
    assert controller.state is State.BLOCK_END  # 화면/음성 쪽 완료 신호 전에는 넘어가지 않는다
    controller.on_block_end_done()
    assert controller.state is State.COMPLETE and view.calls[-1] == "complete"
    assert [t.is_practice for t in store.trials] == [True, True, False, False]
    assert [(t.blockindex, t.trialindex) for t in store.trials] == [(0, 1), (0, 2), (1, 1), (1, 2)]


def test_audio_error_marks_trial_invalid_and_moves_on_to_the_next_trial():
    controller, clock, _view, playback, store = _make(MAIN_ONLY)
    controller.begin()
    clock.advance_to(config.ITI_MS)
    controller.on_playback_error("audio file missing")

    record = store.trials[0]
    assert record.invalid and record.invalid_reason.startswith("audio_error") and record.audio_ok is False
    assert record.trial_accuracy is None and record.labels == []
    clock.advance_to(clock.now + config.ITI_MS)
    assert playback.played == ["F1,J2", "~F1,J2"]


def test_focus_loss_invalidates_the_trial_and_waits_for_regain_and_playback_end():
    controller, clock, view, playback, store = _make(MAIN_ONLY)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    controller.on_focus_lost()

    record = store.trials[0]
    assert record.invalid and record.invalid_reason == "focus_lost" and record.input_ok is False
    assert view.calls[-1] == "waiting_focus" and controller.state is State.WAIT_FOCUS
    controller.on_focus_regained()
    assert controller.state is State.WAIT_FOCUS  # 음원이 아직 재생 중
    clock.advance_to(clock.now + 60000)
    assert playback.played == ["F1,J2"]
    controller.on_playback_finished()
    assert controller.state is State.ITI
    clock.advance_to(clock.now + config.ITI_MS)
    assert playback.played == ["F1,J2", "~F1,J2"]


def test_event_time_reversal_invalidates_the_trial():
    controller, clock, _view, _playback, store = _make(MAIN_ONLY)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    controller.on_key("F", "press", 2000, 0)
    controller.on_key("J", "press", 1900, 0)

    record = store.trials[0]
    assert record.invalid and record.invalid_reason == "event_time_reversal" and record.input_ok is False


def test_interrupt_saves_current_trial_as_invalid_ends_session_and_finalizes():
    controller, clock, view, playback, store = _make(MAIN_ONLY)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    _press(controller, clock, "F", 1500)
    controller.interrupt()
    clock.advance_to(100000)

    assert store.trials[0].invalid and store.trials[0].invalid_reason == "interrupted"
    assert store.trials[0].key_events[0]["key"] == "F"  # 직전까지의 원자료는 남긴다
    assert view.calls[-1] == ("ended", "interrupted") and playback.played == ["F1,J2"]
    session = controller.finalize()
    assert session.end_reason == "interrupted" and store.sessions == [session]


def test_finalize_records_session_metadata_and_mood():
    controller, clock, _view, playback, store = _make(MAIN_ONLY)
    controller.begin()
    for _ in range(2):
        _next_trial(controller, clock, playback)
    controller.on_block_end_done()
    session = controller.finalize(mood_response="good")

    assert session.end_reason == "completed" and session.mood_response == "good"
    assert session.seed == 42 and session.manifest_hash == "abc123"
    assert session.config_snapshot_id == config.config_snapshot_id()
    assert session.tts_settings["voice"] == config.TTS_VOICE
    assert session.python_version and session.pyqt_version and session.os_version
    assert [t.config_snapshot_id for t in store.trials] == [config.config_snapshot_id()] * 2


def test_controller_module_has_no_qt_or_wall_clock_dependency():
    import activities.cheonggi_baekgi.controller as module

    source = open(module.__file__, encoding="utf-8").read()
    for forbidden in ("PyQt5", "import time", "time.time(", "datetime"):
        assert forbidden not in source


def test_next_trial_waits_for_a_late_playback_finished_signal():
    controller, clock, _view, playback, store = _make(MAIN_ONLY)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    clock.advance_to(20000)  # trial 종료, 음원 종료 신호는 아직 안 옴
    assert len(store.trials) == 1 and controller.state is State.FEEDBACK
    clock.advance_to(60000)
    assert playback.played == ["F1,J2"]
    controller.on_playback_finished()
    clock.advance_to(clock.now + config.ITI_MS)
    assert playback.played == ["F1,J2", "~F1,J2"]


def test_practice_feedback_is_off_by_default_so_no_answer_is_shown_during_the_activity():
    assert config.PRACTICE_FEEDBACK is False
    controller, clock, view, _playback, store = _make(WITH_PRACTICE)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    for key, t in (("F", 1500), ("SPACE", 1600), ("J", 1700), ("J", 1800)):
        _press(controller, clock, key, t)
    clock.advance_to(20000)
    assert not any(isinstance(c, tuple) and c[0] == "feedback" for c in view.calls)
    assert store.trials[0].is_practice


def test_pause_discards_the_running_trial_and_resume_replays_it_from_the_start_with_restart_tag():
    controller, clock, view, playback, store = _make(WITH_PRACTICE)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    _press(controller, clock, "F", 1500)
    controller.pause()
    clock.advance_to(clock.now + 60000)
    assert controller.state is State.PAUSED and store.trials == [] and len(playback.played) == 1  # 멈춘 동안 아무것도 진행되지 않는다
    controller.resume()
    assert controller.state is State.ITI  # 같은 문항을 처음부터(ITI -> 재생)
    clock.advance_to(clock.now + config.ITI_MS + 1)
    assert len(playback.played) == 2 and playback.played[1] == playback.played[0]


def test_skip_saves_the_current_trial_with_skip_tag_and_moves_on():
    controller, clock, view, playback, store = _make(WITH_PRACTICE)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    controller.skip_current()
    assert store.trials[0].invalid and store.trials[0].tags == ["skip"]
    controller.on_playback_finished()  # 끊긴 소리가 끝났다는 신호 -> 다음 문항
    clock.advance_to(clock.now + config.ITI_MS + 1)
    assert len(playback.played) == 2


# ------------------------------------------------------------------ Enter로 문제 넘기기 (실제 기본 설정) + 자동 종료
def test_enter_mode_is_the_real_default_and_the_old_auto_end_values_are_kept():
    assert config.ENTER_TO_FINISH is True
    assert not hasattr(config, "ENTER_MAX_WAIT_S")  # 60초 안전장치는 기존 자동 종료 시간으로 대체됐다
    assert (config.MIN_RESPONSE_S, config.END_IDLE_MS, config.MAX_RESPONSE_S) == (5, 500, 8)


def test_without_enter_the_trial_ends_by_the_old_rule_after_the_audio_ends():
    controller, clock, view, playback, store = _make(MAIN_ONLY, end_idle_ms=config.END_IDLE_MS)
    controller.begin()
    _start_audio(controller, clock, 1000.0)  # 음원 1000~5000ms
    _press(controller, clock, "F", 1500)
    controller.on_playback_finished()
    clock.advance_to(5000 + 4900)
    assert store.trials == []  # 음원 종료 + MIN(5초) 전에는 넘어가지 않는다
    clock.advance_to(5000 + 5000 + 1)
    assert len(store.trials) == 1 and store.trials[0].end_reason == "idle"  # 마지막 입력 + 0.5초가 MIN보다 이르므로 MIN에서 종료


def test_without_any_response_the_trial_closes_by_the_old_max_rule_as_no_response():
    controller, clock, view, playback, store = _make(MAIN_ONLY, end_idle_ms=config.END_IDLE_MS)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    controller.on_playback_finished()
    clock.advance_to(5000 + 5000 + 1)
    record = store.trials[0]
    assert record.key_events == [] and not record.invalid and record.end_reason == "idle"  # 무응답으로 기록(기존과 같다)
    assert record.trial_responded is False


def test_enter_ends_the_trial_earlier_than_the_auto_end():
    controller, clock, view, playback, store = _make(MAIN_ONLY, end_idle_ms=config.END_IDLE_MS)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    _press(controller, clock, "F", 1500)
    controller.on_playback_finished()
    controller.on_enter(5600.0)  # 음원이 끝난 직후 Enter
    assert len(store.trials) == 1 and store.trials[0].end_reason == "enter" and store.trials[0].trial_end_ms == 5600.0
    clock.advance_to(60_000)
    assert len(store.trials) == 1  # 자동 종료 예약은 취소됐다(기록이 두 번 생기지 않는다)


def test_enter_during_playback_or_before_any_response_is_ignored():
    controller, clock, view, playback, store = _make(MAIN_ONLY, end_idle_ms=config.END_IDLE_MS)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    controller.on_enter(1200.0)  # 음성이 재생되는 동안(응답도 없음)
    _press(controller, clock, "F", 1500)
    controller.on_enter(1600.0)  # 응답은 했지만 아직 음성이 끝나지 않았다
    assert store.trials == []
    controller.on_playback_finished()
    controller.on_enter(5600.0)
    assert len(store.trials) == 1
    clock.advance_to(clock.now + config.ITI_MS)
    controller.on_playback_started(clock.now + 5)
    controller.on_playback_finished()
    controller.on_enter(clock.now + 100)  # 다음 문제: 응답하기 전 Enter는 음성이 끝났어도 무시
    assert len(store.trials) == 1 and controller.state is State.PLAYING


def test_enter_is_not_recorded_and_reaction_times_do_not_include_the_wait_for_enter():
    controller, clock, view, playback, store = _make(MAIN_ONLY, end_idle_ms=config.END_IDLE_MS)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    for key, t in (("F", 1500), ("SPACE", 1600), ("J", 1700), ("J", 1800)):
        _press(controller, clock, key, t)
    controller.on_playback_finished()
    controller.on_enter(5800.0)
    record = store.trials[0]
    assert [e["key"] for e in record.key_events] == ["F", "SPACE", "J", "J"]  # Enter는 응답이 아니다
    assert record.other_key_presses == 0
    assert record.first_rt_onset_ms == pytest.approx(500.0)  # 첫 입력 - 음원 시작
    assert record.trial_end_ms == 5800.0 and record.end_reason == "enter"


def test_practice_trials_also_use_enter_and_the_auto_end():
    controller, clock, view, playback, store = _make(WITH_PRACTICE, end_idle_ms=config.END_IDLE_MS)
    controller.begin()
    _start_audio(controller, clock, 1000.0)
    _press(controller, clock, "F", 1500)
    controller.on_playback_finished()
    controller.on_enter(5600.0)
    assert store.trials[0].is_practice and store.trials[0].end_reason == "enter"
    clock.advance_to(clock.now + config.ITI_MS + 1)
    assert len(playback.played) == 2
    controller.on_playback_started(clock.now + 5)  # 두 번째 연습 문제는 Enter 없이 자동 종료로 넘어간다
    controller.on_playback_finished()
    clock.advance_to(clock.now + 5000 + 20_000)
    assert len(store.trials) == 2 and store.trials[1].is_practice
