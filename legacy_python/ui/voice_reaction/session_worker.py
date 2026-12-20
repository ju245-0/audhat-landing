import random
import threading
import time
from pathlib import Path

from PyQt5.QtCore import QThread, pyqtSignal

from activities.dictation.pipeline import SIGNAL_BEEP_DURATION_MS, SIGNAL_BEEP_FREQUENCY_HZ
from activities.voice_reaction.attribution import ProblemAttributor
from activities.voice_reaction.audio_player import AudioPlayer
from activities.voice_reaction.config import (
    BETWEEN_PROBLEMS_S,
    BLOCKS_PER_SESSION,
    CONFIRM_FADE_MS,
    CONFIRM_HOLD_MS,
    CONFIRM_RAMP_UP_MS,
    GAP_MS,
    IMPLAUSIBLE_MS,
    MODE,
    NORMAL_MS,
    PROBLEMS_PER_BLOCK,
    VOICE_POOL,
    WINDOW_MS,
)
from activities.voice_reaction.manifest import load_manifest
from activities.voice_reaction.problem_builder import build_problem
from activities.voice_reaction.repository import save_session
from activities.voice_reaction.schema import ProblemRecord, SessionConfigSnapshot
from activities.voice_reaction.scripts_loader import load_scripts
from core.flow.pause import PauseControl

_REPO_ROOT = Path(__file__).resolve().parents[2]
RESTART_TAG = "재시작"


def available_script_ids(scripts: dict, manifest) -> list[str]:
    """문제로 쓸 수 있는 대본: 대본 파일(data/voice_scripts.json)에 있고 모든 화자 음성의 음원이 manifest에 있는 것.
    새 대본을 JSON에 추가하고 tts_prerender로 음원을 만들면 코드 수정 없이 자동으로 출제 대상이 된다."""
    ready = []
    for script_id, utterances in scripts.items():
        try:
            for utterance in utterances:
                for voice in VOICE_POOL:
                    manifest.utterance(script_id, utterance.index, voice)
        except KeyError:
            continue
        ready.append(script_id)
    return ready


def _default_play_sound(path: str) -> None:
    from speech.service import default_service

    default_service().play_file(path)  # 공통 TTS 모듈 경유(멈출 수 있다)


def _edge_tts_version() -> str:
    from speech.service import edge_tts_version

    return edge_tts_version()


class VoiceReactionSessionWorker(QThread):
    """받아말하기 DictationSessionWorker와 같은 패턴: TTS/오디오 재생은 블로킹이라
    백그라운드 스레드에서 돌리고, 화면 전환 시점마다 시그널만 emit한다.

    활동 안내문과 블록 보상 음성은 하루 흐름(FlowHost)이 맡는다. 블록이 끝나면 block_completed를 내고 continue_after_block()을 기다린다.
    일시정지(pause)가 오면 재생과 입력을 멈추고 그 문제를 버렸다가 resume 뒤 cue부터 다시 재생한다(기록에는 "재시작" 태그)."""

    guide_started = pyqtSignal()
    cue_stage_started = pyqtSignal()
    cue_playback_done = pyqtSignal()
    beep_started = pyqtSignal()
    utterance_started = pyqtSignal(int, int)  # index, duration_ms
    utterance_ended = pyqtSignal()
    problem_ended = pyqtSignal()
    problem_recorded = pyqtSignal(dict)  # 흐름용 문항 기록(문제 1개 = 기록 1개)
    block_completed = pyqtSignal(int, int)  # (완료한 블록 번호, 전체 블록 수)
    session_completed = pyqtSignal(list)  # list[UtteranceEvent]

    def __init__(self, session_id: str, user_id: str, tts, on_session_completed=None, parent=None,
                 sessions_dir=None, audio_player=None, play_sound=None, beep=None, *,
                 blocks: int | None = None, problems_per_block: int | None = None, pause_control: PauseControl | None = None):
        super().__init__(parent)
        self.session_id = session_id
        self.user_id = user_id
        self.tts = tts
        self.on_session_completed = on_session_completed
        self.audio_player = audio_player or AudioPlayer()
        self.blocks = BLOCKS_PER_SESSION if blocks is None else blocks
        self.problems_per_block = PROBLEMS_PER_BLOCK if problems_per_block is None else problems_per_block
        self.pause_control = pause_control or PauseControl()
        # 통합 계층/테스트가 저장 위치와 재생 장치를 바꿔 끼울 수 있게 하는 선택 인자(기본값은 기존 동작)
        self.sessions_dir = sessions_dir
        self._play_sound = play_sound or _default_play_sound
        if beep is None:
            import winsound

            beep = winsound.Beep
        self._beep = beep

        self.manifest = load_manifest()
        self.scripts = load_scripts()

        self._stop_event = threading.Event()
        self._cue_event = threading.Event()
        self._continue_event = threading.Event()
        self._replay_requested = False
        self._skip_requested = False
        self._pending_presses: list[tuple[str, float, str, bool]] = []
        self.listening = False  # 신호음~마지막 간격까지만 True (cue/안내/칭찬 중 입력은 버림)
        self._start_latencies: list[float] = []

        self._all_presses = []
        self._all_events = []
        self._all_problems = []
        self._raw_problems: list[dict] = []  # 새 채점 체계용 원자료(문제별 발화 onset, 원 키 입력, 기준 음성 다시 듣기)
        # 요청한 문제 수가 출제 가능한 대본 수보다 많으면 가능한 만큼만 출제한다(경고 문구를 남긴다)
        requested = self.blocks * self.problems_per_block
        ready = len(available_script_ids(self.scripts, self.manifest))
        self.planned_problems = min(requested, ready) if ready else requested
        self.blocks = -(-self.planned_problems // self.problems_per_block) if self.planned_problems else self.blocks
        self.shortfall_warning = (f"출제할 수 있는 대본이 {ready}개라 요청한 {requested}문제 중 {self.planned_problems}문제만 출제합니다."
                                  if ready and requested > ready else None)

    # --- 외부(GUI 스레드)에서 호출 ---
    @property
    def stop_requested(self) -> bool:
        return self._stop_event.is_set()

    @property
    def presses(self) -> list:
        return list(self._all_presses)

    @property
    def raw_problems(self) -> list[dict]:
        return list(self._raw_problems)

    @property
    def events(self) -> list:
        return list(self._all_events)

    @property
    def problems(self) -> list:
        return list(self._all_problems)

    @property
    def start_latencies(self) -> list[float]:
        return list(self._start_latencies)

    def stop(self) -> None:
        """통합 모드의 중단 요청. 여러 번 불러도 안전하다. 재생 중인 한 발화/안내가 끝나는 즈음에
        다음 단계로 넘어가지 않고 스레드가 끝나며, 중단된 세션은 저장·완료 알림을 하지 않는다."""
        self._stop_event.set()
        self.listening = False
        self._cue_event.set()
        self._continue_event.set()
        self.pause_control.resume()
        self.audio_player.stop()

    def pause(self) -> None:
        self.pause_control.pause()
        self.listening = False
        self.audio_player.stop()
        self._cue_event.set()  # cue 선택 대기를 깨운다

    def resume(self) -> None:
        self.audio_player.reset()
        self.pause_control.resume()

    def skip_current(self) -> None:
        self._skip_requested = True
        self.listening = False
        self.audio_player.stop()
        self._cue_event.set()

    def continue_after_block(self) -> None:
        self._continue_event.set()

    def continue_from_cue(self, replay: bool) -> None:
        self._replay_requested = replay
        self._cue_event.set()

    def record_key(self, key: str, ts: float, event_type: str = "KeyPress", is_autorepeat: bool = False) -> None:
        if self.listening:
            self._pending_presses.append((key, ts, event_type, is_autorepeat))

    # --- 스레드 본체 ---
    def _build_problems(self) -> list:
        ids = available_script_ids(self.scripts, self.manifest)
        if not ids:
            raise RuntimeError("no voice-reaction script has rendered audio (run tts_prerender)")
        order: list[str] = []
        while len(order) < self.planned_problems:  # 정상 설정에서는 한 바퀴로 충분하다(문제 수는 대본 수를 넘지 않는다)
            round_ids = list(ids)
            random.shuffle(round_ids)
            order.extend(round_ids)
        problems = []
        for script_id in order[: self.planned_problems]:
            seed = random.randint(0, 2**31 - 1)
            problems.append(build_problem(script_id, self.scripts[script_id], self.manifest, seed))
        return problems

    def run(self) -> None:
        problems = self._build_problems()

        # 재생 직전 디코딩으로 발화 간격이 500ms보다 늘어나지 않도록 미리 전부 디코드해 둔다.
        for problem in problems:
            for u in problem.utterances:
                self.audio_player.preload(str(_REPO_ROOT / u.file))

        if self._stop_event.is_set():
            return
        self.guide_started.emit()

        index = 0
        for block in range(self.blocks):
            for _ in range(self.problems_per_block):
                if index >= self.planned_problems:
                    break
                if self._stop_event.is_set():
                    return
                if not self._run_problem_with_pause(index, problems[index], block + 1):
                    return
                index += 1
            self._continue_event.clear()
            self.block_completed.emit(block + 1, self.blocks)
            self._continue_event.wait()
            if self._stop_event.is_set():
                return

        snapshot = SessionConfigSnapshot(
            session_id=self.session_id,
            edge_tts_version=_edge_tts_version(),
            voice_pool=VOICE_POOL,
            mode=MODE,
            manifest_hash=self.manifest.hash(),
            config={
                "gap_ms": GAP_MS, "normal_ms": NORMAL_MS, "window_ms": WINDOW_MS,
                "between_problems_s": BETWEEN_PROBLEMS_S, "problems_per_block": self.problems_per_block,
                "blocks_per_session": self.blocks, "implausible_ms": IMPLAUSIBLE_MS,
                "confirm_ramp_up_ms": CONFIRM_RAMP_UP_MS, "confirm_hold_ms": CONFIRM_HOLD_MS,
                "confirm_fade_ms": CONFIRM_FADE_MS,
            },
        )
        if self._stop_event.is_set():
            return
        if self.sessions_dir is None:
            save_session(self.session_id, self._all_presses, self._all_events, self._all_problems, snapshot)
        else:
            save_session(self.session_id, self._all_presses, self._all_events, self._all_problems, snapshot,
                         base_dir=str(self.sessions_dir))
        latency_ms = [latency * 1000 for latency in self._start_latencies]
        latency_summary = (
            f"start_latency_ms_mean={sum(latency_ms) / len(latency_ms):.1f} "
            f"start_latency_ms_max={max(latency_ms):.1f}"
            if latency_ms else "start_latency_ms=unavailable"
        )
        print(f"[voice-reaction] session={self.session_id} presses={len(self._all_presses)} {latency_summary}")
        self.session_completed.emit(self._all_events)
        if self.on_session_completed:
            self.on_session_completed(self._all_events)

    def _run_problem_with_pause(self, index: int, problem, block: int) -> bool:
        """문제 하나를 끝까지 한다. 일시정지가 끼면 그 시도를 버리고 resume 뒤 cue부터 다시 한다. 중단이면 False."""
        restarted = False
        while True:
            if self._stop_event.is_set():
                return False
            generation = self.pause_control.generation
            self._skip_requested = False
            recorded = self._run_problem(index, problem)
            if self._stop_event.is_set():
                return False
            if self._skip_requested:
                self.listening = False
                self.problem_ended.emit()
                self.problem_recorded.emit({"block": block, "stimulus": problem.script_id, "value": "skip", "tags": []})
                self._wait_between_problems()
                return True
            if recorded is not None and not self.pause_control.changed_since(generation):
                events, presses = self._commit(recorded)
                rts = [e.first_rt_ms for e in events if e.first_rt_ms is not None]
                self.problem_recorded.emit({
                    "block": block, "stimulus": problem.script_id,
                    "response": ", ".join(f"{p.key}" for p in presses) if presses and hasattr(presses[0], "key") else "",
                    "rt_ms": (sum(rts) / len(rts)) if rts else None,
                    "outcome": ",".join(str(e.primary_outcome) for e in events if e.is_transition),
                    "tags": [RESTART_TAG] if restarted else [],
                })
                self._wait_between_problems()
                return True
            restarted = True
            self.listening = False
            if not self.pause_control.wait_resume(self._stop_event):
                return False

    def _wait_between_problems(self) -> None:
        self._stop_event.wait(BETWEEN_PROBLEMS_S)  # 정상 진행에서는 sleep과 같고, 중단 요청이면 바로 깨어난다
        self.pause_control.wait_resume(self._stop_event)  # 대기 중 일시정지가 오면 resume까지 기다린다

    def _interrupted(self, generation: int | None = None) -> bool:
        return self._stop_event.is_set() or self._skip_requested or self.pause_control.paused

    def _run_problem(self, index: int, problem):
        """문제 하나를 재생·기록한다. 일시정지/Skip/중단으로 끊기면 None, 끝까지 갔으면 (events, presses)."""
        self._pending_presses = []
        self._cue_event.clear()
        self._replay_requested = False
        latencies: list[float] = []

        ref_voice = problem.speaker_voice_map[problem.reference_speaker]
        cue_entry = self.manifest.voice_line("cue", ref_voice)

        self.cue_stage_started.emit()
        self._play_sound(str(_REPO_ROOT / cue_entry.file))
        if self._interrupted():
            return None
        self.cue_playback_done.emit()  # 재생이 끝난 뒤에야 버튼이 보여야 함
        self._cue_event.wait()
        if self._interrupted():
            return None
        if self._replay_requested:
            self._play_sound(str(_REPO_ROOT / cue_entry.file))
            # 재생 후 자동으로 진행(추가 대기 없음)
            if self._interrupted():
                return None

        self._beep(SIGNAL_BEEP_FREQUENCY_HZ, SIGNAL_BEEP_DURATION_MS)
        if self._interrupted():
            return None
        self.beep_started.emit()
        self.listening = True  # 신호음 직후부터 입력을 받는다(첫 발화 onset 전 입력은 pre_onset)

        onsets_ts: list[float] = []
        for u in problem.utterances:
            def on_onset(onset_ts: float, utterance_index: int = u.index) -> None:
                onsets_ts.append(onset_ts)
                self.utterance_started.emit(utterance_index, u.duration_ms)

            _, start_latency = self.audio_player.play(str(_REPO_ROOT / u.file), on_onset=on_onset)
            if self._interrupted():
                self.listening = False
                return None
            latencies.append(start_latency)
            self.utterance_ended.emit()
            time.sleep(GAP_MS / 1000)
            if self._interrupted():
                self.listening = False
                return None

        self.listening = False
        attributor = ProblemAttributor(self.session_id, index, problem, onsets_ts)
        for key, ts, event_type, is_autorepeat in self._pending_presses:
            attributor.record_press(key, ts, event_type, is_autorepeat)
        events = attributor.finalize()
        raw = {
            "problem_index": index, "script_id": problem.script_id, "reference_speaker": problem.reference_speaker,
            "replays": 1 if self._replay_requested else 0,
            "utterances": [{"index": u.index, "spk": u.script_speaker, "t_ms": onsets_ts[i] * 1000, "duration_ms": u.duration_ms,
                            "voice": u.tts_voice_id} for i, u in enumerate(problem.utterances)],
            "presses": [{"key": key, "t_ms": ts * 1000, "event_type": event_type, "autorepeat": is_autorepeat}
                        for key, ts, event_type, is_autorepeat in self._pending_presses],
        }
        record = ProblemRecord(
            session_id=self.session_id, problem_index=index, script_id=problem.script_id, mode=problem.mode,
            speaker_voice_map=problem.speaker_voice_map, reference_speaker=problem.reference_speaker,
            seed=problem.seed, n=problem.n, m=problem.m, quality_flags=problem.quality_flags,
        )
        return {"events": events, "presses": attributor.presses(), "raw": raw, "record": record, "latencies": latencies}

    def _commit(self, recorded: dict):
        """끝까지 간(일시정지가 끼지 않은) 문제의 기록을 세션 기록에 넣는다."""
        self._start_latencies.extend(recorded["latencies"])
        self._raw_problems.append(recorded["raw"])
        self._all_presses.extend(recorded["presses"])
        self._all_events.extend(recorded["events"])
        self._all_problems.append(recorded["record"])
        self.problem_ended.emit()
        return recorded["events"], recorded["presses"]
