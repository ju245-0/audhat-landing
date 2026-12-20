"""세션/trial 상태머신 (S1~S3, S10). Qt·시계·타이머에 직접 의존하지 않는다(모두 주입).

시계: now_ms() -> float (time.perf_counter_ns 기반 ms, 키 시각·오디오 onset과 같은 시계).
스케줄러: call_later(delay_ms, fn) -> token / cancel(token).
view: 화면 호출 인터페이스(아래 ControllerView). playback: play(dsl). store: append_trial / finalize_session.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Protocol

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.items import PlannedTrial
from activities.cheonggi_baekgi.manifest import duration_ms
from activities.cheonggi_baekgi.schema import SessionRecord, TrialRecord, environment_versions
from activities.cheonggi_baekgi.scoring import ScoringConfig, aggregate_session, score_trial, trial_end

GAME_KEYS = ("F", "J", "SPACE")


class ControllerView(Protocol):
    def show_blank(self) -> None: ...  # ITI
    def show_trial(self) -> None: ...  # 정적 마이크 아이콘만
    def focus_input(self) -> None: ...
    def show_practice_feedback(self, response_events: str, target_events: str, ms: float) -> None: ...
    def show_example_answer(self, response_events: str, target_events: str, ended_with_enter: bool) -> None: ...  # 예제 정답 화면(계속하기를 기다린다)
    def show_waiting_focus(self) -> None: ...
    def show_block_end(self, block_index: int, trial_count: int) -> None: ...  # 칭찬 음성/보상 문구, 끝나면 on_block_end_done
    def session_complete(self) -> None: ...
    def session_ended(self, reason: str) -> None: ...


class State(Enum):
    IDLE = "idle"
    ITI = "iti"
    AWAIT_ONSET = "await_onset"
    PLAYING = "playing"
    FEEDBACK = "feedback"
    BLOCK_END = "block_end"
    PAUSED = "paused"
    WAIT_FOCUS = "wait_focus"
    COMPLETE = "complete"
    ENDED = "ended"


@dataclass
class _Active:
    planned: PlannedTrial
    key_events: list[dict] = field(default_factory=list)
    pre_onset: int = 0
    other_keys: int = 0
    autorepeat: int = 0
    onset_ms: float | None = None
    offset_ms: float | None = None
    last_press_ms: float | None = None
    end_token: object = None
    invalid_reason: str | None = None
    audio_ok: bool = True
    input_ok: bool = True
    restarted: bool = False


class SessionController:
    def __init__(
        self, *, plan: list[PlannedTrial], manifest: dict, playback, view, store, scheduler, clock,
        userid: str, sessionid: str, dayindex: int, seed: int, scoring_cfg: ScoringConfig | None = None,
        keyboard_info: dict | None = None, output_device: str | None = None,
        output_bluetooth_guess: bool | None = None,
    ):
        self.plan = plan
        self.manifest = manifest
        self.playback = playback
        self.view = view
        self.store = store
        self.scheduler = scheduler
        self.clock = clock
        self.userid, self.sessionid, self.dayindex, self.seed = userid, sessionid, dayindex, seed
        self.cfg = scoring_cfg or ScoringConfig.from_config()
        self.keyboard_info = keyboard_info or {}
        self.output_device = output_device
        self.output_bluetooth_guess = output_bluetooth_guess
        self.snapshot_id = config.config_snapshot_id()
        self.records: list[TrialRecord] = []
        self.state = State.IDLE
        self.end_reason: str | None = None
        self._cursor = -1
        self._active: _Active | None = None
        self._playing = False
        self._pending_next = False
        self._focus_lost_pending = False
        self._timer_token: object = None
        self._paused = False
        self._restart_pending = False
        self._skip_cursor: int | None = None
        self._example_waiting = False  # 예제 정답 화면에서 "계속하기"를 기다리는 중

    # ------------------------------------------------------------ 진행
    def begin(self) -> None:
        if self.state is not State.IDLE:
            return
        self._next_trial()

    def _next_trial(self) -> None:
        if self._paused:  # 일시정지 중에는 다음 문항으로 넘어가지 않는다(resume이 이어 준다)
            self._pending_next = True
            self.state = State.PAUSED
            return
        if self._playing:  # 직전 trial의 음원 종료 신호를 기다린다(겹침 방지)
            self._pending_next = True
            self.state = State.FEEDBACK
            return
        self._example_waiting = False
        restarted = self._restart_pending
        if restarted:
            self._restart_pending = False  # 같은 문항을 처음부터 다시 한다(커서를 올리지 않는다)
        else:
            self._cursor += 1
        if self._cursor >= len(self.plan):
            self.state = State.COMPLETE
            self.view.session_complete()
            return
        self._active = _Active(self.plan[self._cursor], restarted=restarted)
        self.state = State.ITI
        self.view.show_blank()
        self._timer_token = self.scheduler.call_later(config.ITI_MS, self._start_audio)

    def _start_audio(self) -> None:
        if self.state is not State.ITI:
            return
        self.view.focus_input()
        self.state = State.AWAIT_ONSET
        self._playing = True
        self.playback.play(self._active.planned.item.dsl)

    # ------------------------------------------------------------ 재생 이벤트
    def on_playback_started(self, onset_ms: float) -> None:
        if self.state is not State.AWAIT_ONSET or self._active is None:
            return
        trial = self._active
        trial.onset_ms = onset_ms
        trial.offset_ms = onset_ms + duration_ms(self.manifest, trial.planned.item.dsl)
        self.state = State.PLAYING
        self.view.show_trial()
        self._schedule_end()

    def on_playback_finished(self) -> None:
        self._playing = False
        self._resume_if_waiting()

    def on_playback_error(self, message: str) -> None:
        self._playing = False
        if self._active is None or self.state not in (State.AWAIT_ONSET, State.PLAYING, State.ITI):
            return
        self._abort_trial("audio_error", audio_ok=False, detail=message)

    # ------------------------------------------------------------ 입력 이벤트
    def on_key(self, key: str, event: str, t_ms: float, qt_event_ts: int = 0) -> None:
        trial = self._active
        if trial is None or self.state not in (State.ITI, State.AWAIT_ONSET, State.PLAYING):
            return
        if key not in GAME_KEYS:
            return
        if self.state is not State.PLAYING:  # 재생 시작 이벤트 전 입력은 무시하고 횟수만 센다
            if event == "press":
                trial.pre_onset += 1
            return
        if trial.key_events and t_ms < trial.key_events[-1]["t_ms"]:
            self._abort_trial("event_time_reversal", input_ok=False)
            return
        trial.key_events.append({"key": key, "event": event, "t_ms": t_ms, "qt_event_ts": qt_event_ts})
        if event == "press":
            trial.last_press_ms = t_ms
            self._schedule_end()

    def on_other_key(self) -> None:
        if self._active is not None and self.state in (State.ITI, State.AWAIT_ONSET, State.PLAYING):
            self._active.other_keys += 1

    def on_autorepeat_ignored(self) -> None:
        if self._active is not None and self.state in (State.ITI, State.AWAIT_ONSET, State.PLAYING):
            self._active.autorepeat += 1

    def on_focus_lost(self) -> None:
        if self._active is not None and self.state in (State.ITI, State.AWAIT_ONSET, State.PLAYING):
            self._focus_lost_pending = True
            self._abort_trial("focus_lost", input_ok=False)

    def on_focus_regained(self) -> None:
        self._focus_lost_pending = False
        self._resume_if_waiting()

    def _resume_if_waiting(self) -> None:
        if self.state is State.WAIT_FOCUS and not self._focus_lost_pending and not self._playing:
            self._next_trial()
        elif self._pending_next and not self._playing and self.state in (State.FEEDBACK, State.ITI, State.IDLE, State.AWAIT_ONSET):
            self._pending_next = False
            self._next_trial()

    # ------------------------------------------------------------ trial 종료
    def _schedule_end(self) -> None:
        trial = self._active
        if trial is None or trial.offset_ms is None:
            return
        self.scheduler.cancel(trial.end_token)
        # 자동 종료 시각은 원래 방식 그대로다(음원 종료 시각 기준). Enter는 이 시각보다 일찍 문제를 끝낼 뿐이다.
        t_end, _ = trial_end(trial.offset_ms, trial.last_press_ms, self.cfg)
        trial.end_token = self.scheduler.call_later(max(0.0, t_end - self.clock.now_ms()), self._finish_trial)

    def on_enter(self, t_ms: float) -> None:
        """Enter: 응답을 마쳤다는 신호. 음원이 재생되는 동안, 또는 아직 아무 응답(F/J/Space)도 하지 않았다면 무시한다.
        Enter는 응답으로 기록하지 않는다(key_events, 다른 키 횟수에도 들어가지 않는다). 반응 시간은 Enter와 무관하다."""
        trial = self._active
        if (not config.ENTER_TO_FINISH or trial is None or self.state is not State.PLAYING or self._playing
                or trial.last_press_ms is None):
            return
        self.scheduler.cancel(trial.end_token)
        self._finish_trial(enter_ms=t_ms)

    def _finish_trial(self, enter_ms: float | None = None) -> None:
        trial = self._active
        if trial is None or self.state is not State.PLAYING:
            return
        if enter_ms is not None:
            t_end, reason = enter_ms, "enter"
        else:  # Enter 없이 자동 종료: 응답이 없었으면 무응답 문제로 기록된다(기존과 같다)
            t_end, reason = trial_end(trial.offset_ms, trial.last_press_ms, self.cfg)
        item = trial.planned.item
        events = [(e["key"], e["t_ms"], e["event"]) for e in trial.key_events]
        score = score_trial(item, events, trial.onset_ms, trial.offset_ms, self.cfg)
        record = self._record(trial, score=score, t_end=t_end, end_reason=reason)
        self._save(record)
        self._after_trial(record, trial)

    def _abort_trial(self, reason: str, *, audio_ok: bool = True, input_ok: bool = True, detail: str = "") -> None:
        trial = self._active
        if trial is None:
            return
        self.scheduler.cancel(trial.end_token)
        self.scheduler.cancel(self._timer_token)
        trial.invalid_reason = f"{reason}: {detail}" if detail else reason
        trial.audio_ok, trial.input_ok = audio_ok, input_ok
        record = self._record(trial, score=None, t_end=None, end_reason=None)
        self._save(record)
        self._after_trial(record, trial)

    def _record(self, trial: _Active, score, t_end, end_reason) -> TrialRecord:
        item = trial.planned.item
        values = dict(
            userid=self.userid, sessionid=self.sessionid, dayindex=self.dayindex, activityid=config.ACTIVITY_ID,
            blockindex=trial.planned.blockindex, trialindex=trial.planned.trialindex,
            is_practice=trial.planned.is_practice, item_id=item.item_id, dsl=item.dsl, condition=item.condition,
            num_actions=item.num_actions, num_negations=item.num_negations,
            num_positive_actions=item.num_positive_actions, num_keypresses=item.num_keypresses,
            sequence_length=item.sequence_length, num_unique_keys=item.num_unique_keys,
            target_events=item.target_events, target_keys=item.target_keys, clauses=[dict(c) for c in item.clauses],
            audio_onset_ms=trial.onset_ms, audio_offset_ms=trial.offset_ms, audio_finished_signal_ms=None,
            key_events=list(trial.key_events), autorepeat_ignored=trial.autorepeat,
            other_key_presses=trial.other_keys, pre_onset_key_presses=trial.pre_onset,
            trial_end_ms=t_end, end_reason=end_reason,
            audio_ok=trial.audio_ok, input_ok=trial.input_ok, invalid=trial.invalid_reason is not None,
            invalid_reason=trial.invalid_reason, scoring_version=config.SCORING_VERSION,
            config_snapshot_id=self.snapshot_id,
            tags=(["재시작"] if trial.restarted else []) + (["예제"] if trial.planned.is_example else []),
        )
        if score is not None and trial.invalid_reason is None:
            values.update(score.to_dict())
        return TrialRecord(**values)

    def _save(self, record: TrialRecord) -> None:
        self.records.append(record)
        self.store.append_trial(record)

    def _after_trial(self, record: TrialRecord, trial: _Active) -> None:
        self._active = None
        planned = trial.planned
        if planned.is_example:
            self.state = State.FEEDBACK
            self._example_waiting = True
            self.view.show_example_answer(record.response_events, record.target_events, record.end_reason == "enter")
            return
        if record.invalid:
            if record.invalid_reason and record.invalid_reason.startswith("focus_lost"):
                self.state = State.WAIT_FOCUS
                self.view.show_waiting_focus()
                self._resume_if_waiting()
            else:
                self.state = State.FEEDBACK
                self._resume_after_invalid()
            return
        if planned.is_practice and config.PRACTICE_FEEDBACK:
            self.state = State.FEEDBACK
            self.view.show_practice_feedback(record.response_events, record.target_events, config.PRACTICE_FEEDBACK_MS)
            self._timer_token = self.scheduler.call_later(config.PRACTICE_FEEDBACK_MS, self._next_trial)
            return
        self._after_feedback(planned)

    def _resume_after_invalid(self) -> None:
        self._after_feedback(self.plan[self._cursor])

    def _after_feedback(self, planned: PlannedTrial) -> None:
        last_in_block = (
            not planned.is_practice
            and (self._cursor + 1 >= len(self.plan) or self.plan[self._cursor + 1].blockindex != planned.blockindex)
        )
        if last_in_block:
            self.state = State.BLOCK_END
            count = sum(1 for p in self.plan if p.blockindex == planned.blockindex)
            self.view.show_block_end(planned.blockindex, count)
            return
        self._next_trial()

    def on_example_continue(self) -> None:
        """예제 정답 화면의 "계속하기": 본 문제를 시작한다."""
        if self._example_waiting and not self._paused:
            self._example_waiting = False
            self._next_trial()

    def current_is_example(self) -> bool:
        return self._active is not None and self._active.planned.is_example

    def on_block_end_done(self) -> None:
        if self.state is State.BLOCK_END:
            self._next_trial()

    # ------------------------------------------------------------ 일시정지 / Skip (하루 흐름)
    def pause(self) -> None:
        """재생·타이머·입력을 멈춘다. 진행 중이던 문항은 기록하지 않고 버리며, resume() 뒤 처음부터 다시 재생한다."""
        if self._paused or self.state in (State.COMPLETE, State.ENDED, State.IDLE):
            return
        self._paused = True
        if self._active is not None and self.state in (State.ITI, State.AWAIT_ONSET, State.PLAYING):
            trial = self._active
            self.scheduler.cancel(trial.end_token)
            self.scheduler.cancel(self._timer_token)
            self._active = None
            self._restart_pending = True  # 이 문항을 처음부터 다시 한다
            self._playing = False  # 멈춘 소리는 곧 끝난다(늦게 오는 종료 신호는 해롭지 않다)
            self._pending_next = True
            self.state = State.PAUSED
        elif self.state is State.BLOCK_END:
            pass  # 블록 종료 화면은 FlowHost가 맡는다. resume 때 그대로 이어진다.
        else:
            self._pending_next = True
            self.state = State.PAUSED

    def resume(self) -> None:
        if not self._paused:
            return
        self._paused = False
        if self.state is State.PAUSED:
            self.state = State.FEEDBACK
            self._pending_next = False
            self._next_trial()

    def skip_current(self) -> None:
        """테스트 모드 Skip: 지금 문항을 건너뛰고(기록 값 "skip") 다음 문항으로 간다."""
        trial = self._active
        if trial is None or self.state not in (State.ITI, State.AWAIT_ONSET, State.PLAYING):
            return
        self.scheduler.cancel(trial.end_token)
        self.scheduler.cancel(self._timer_token)
        trial.invalid_reason = "skip"
        record = self._record(trial, score=None, t_end=None, end_reason=None)
        record.tags = list(record.tags) + ["skip"]
        self._save(record)
        self._active = None
        self.state = State.FEEDBACK
        stop = getattr(self.view, "stop_playback", None)
        if stop is not None:
            stop()  # 재생 중이던 소리를 끊는다. 끝났다는 신호가 올 때까지 다음 문항은 기다린다(_playing).
        self._after_trial(record, trial)

    # ------------------------------------------------------------ 중단/종료
    def interrupt(self) -> None:
        if self.state in (State.COMPLETE, State.ENDED):
            return
        if self._active is not None and self.state in (State.ITI, State.AWAIT_ONSET, State.PLAYING):
            trial = self._active
            self.scheduler.cancel(trial.end_token)
            trial.invalid_reason = "interrupted"
            self._save(self._record(trial, score=None, t_end=None, end_reason=None))
            self._active = None
        self.scheduler.cancel(self._timer_token)
        self.state = State.ENDED
        self.end_reason = "interrupted"
        self.view.session_ended("interrupted")

    def finalize(self, mood_response: str | None = None) -> SessionRecord:
        """자기평가 응답까지 받은 뒤 호출. 세션 JSON/CSV를 만든다."""
        reason = self.end_reason or ("completed" if self.state is State.COMPLETE else "interrupted")
        session = SessionRecord(
            userid=self.userid, sessionid=self.sessionid, dayindex=self.dayindex, activityid=config.ACTIVITY_ID,
            config_snapshot_id=self.snapshot_id, config_snapshot=config.config_snapshot(), seed=self.seed,
            tts_settings={"voice": config.TTS_VOICE, "rate": config.TTS_RATE, "pitch": config.TTS_PITCH,
                          **{k: v for k, v in self.manifest.get("tts", {}).items() if k == "edge_tts_version"}},
            manifest_hash=self.manifest.get("manifest_hash"), output_device=self.output_device,
            keyboard_info=self.keyboard_info, mood_response=mood_response, end_reason=reason,
            output_bluetooth_guess=self.output_bluetooth_guess,
            aggregate=aggregate_session(self.records, self.cfg),
            **environment_versions(),
        )
        self.store.finalize_session(session)
        return session
