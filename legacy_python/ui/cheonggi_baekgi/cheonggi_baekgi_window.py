"""지시키 누르기 사용자 창. 컨트롤러(순수 로직)에 화면·재생·입력·저장을 연결하는 접착 코드."""
from __future__ import annotations

import random
import threading
import uuid
from datetime import datetime
from pathlib import Path
from typing import Callable, Optional

from PyQt5.QtCore import QObject, Qt, QTimer, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QStackedWidget, QVBoxLayout, QWidget

from activities.cheonggi_baekgi import config, repository
from activities.cheonggi_baekgi.controller import SessionController
from activities.cheonggi_baekgi.items import PlannedTrial, assemble_session, parse_dsl
from activities.cheonggi_baekgi.manifest import load_manifest, pool_from_manifest
from activities.cheonggi_baekgi.playback import ItemPlayback
from activities.cheonggi_baekgi.texts import load_texts
from ui.cheonggi_baekgi.audio_device import default_output_device
from ui.cheonggi_baekgi.input_capture import keyboard_info, perf_counter_ms
from ui.cheonggi_baekgi.screens import (
    PracticeFeedbackScreen,
    ResultScreen,
    TrialScreen,
    WaitingScreen,
    ExampleAnswerScreen,
)
from ui.typography import css, font_for, set_font
from ui.design_tokens import COLOR_WORDMARK_TEXT, app_stylesheet, load_app_font_family

ACTIVITY_NAME = "지시키 누르기"


class QtScheduler:
    """컨트롤러용 단발 타이머 스케줄러."""

    def __init__(self, owner: QObject):
        self._owner = owner

    def call_later(self, delay_ms: float, fn: Callable[[], None]):
        timer = QTimer(self._owner)
        timer.setTimerType(Qt.PreciseTimer)
        timer.setSingleShot(True)
        timer.timeout.connect(fn)
        timer.start(max(0, int(round(delay_ms))))
        return timer

    def cancel(self, token) -> None:
        if token is not None:
            token.stop()
            token.deleteLater()


class _Clock:
    @staticmethod
    def now_ms() -> float:
        return perf_counter_ms()


class SpeechRunner(QObject):
    """블로킹 tts.speak를 백그라운드 스레드에서 순서대로 재생하고 끝나면 done(token)을 보낸다."""

    done = pyqtSignal(int)

    def __init__(self, tts, parent=None):
        super().__init__(parent)
        self._tts = tts
        self._token = 0
        self._thread: threading.Thread | None = None

    def speak(self, lines: list[str]) -> int:
        self._token += 1
        token = self._token

        def run() -> None:
            try:
                for line in lines:
                    self._tts.speak(line)
            except Exception:  # noqa: BLE001 - 음성 실패가 활동을 멈추면 안 된다(다음 단계로 계속 진행)
                pass
            self.done.emit(token)

        self._thread = threading.Thread(target=run, daemon=True)
        self._thread.start()
        return token

    def wait(self, timeout: float | None = None) -> None:
        if self._thread is not None:
            self._thread.join(timeout)


class _RepositoryStore:
    def __init__(self, base_dir: Path, on_trial=None):
        self._base_dir = base_dir
        self._on_trial = on_trial

    def append_trial(self, trial) -> None:
        repository.append_trial(trial, self._base_dir)
        if self._on_trial is not None:
            self._on_trial(trial)

    def finalize_session(self, session) -> None:
        repository.finalize_session(session, self._base_dir)


class CheonggiBaekgiWindow(QWidget):
    """지시키 누르기 창. 시작 화면·안내문·블록 종료 화면·보상 음성은 하루 흐름(FlowHost)이 맡고, 이 창은 flow_* 훅을 구현한다.
    연습 trial 직후에도 입력/정답을 보여 주지 않는다(PRACTICE_FEEDBACK=False)."""

    activity_completed = pyqtSignal(list)
    session_aborted = pyqtSignal(str)  # 완료 전에 중단됨(통합 흐름용)
    flow_block_completed = pyqtSignal(int, int)
    flow_item_recorded = pyqtSignal(dict)

    def __init__(
        self,
        tts,
        stt=None,
        user_id: str = "local_user",
        session_id: Optional[str] = None,
        dayindex: int = 1,
        on_session_completed: Optional[Callable[[list], None]] = None,
        parent=None,
        *,
        manifest: dict | None = None,
        audio_dir: Path = config.AUDIO_DIR,
        sessions_dir: Path = config.SESSIONS_DIR,
        playback=None,
        scheduler=None,
        clock=None,
        seed: int | None = None,
        output_device_info: dict | None = None,
        blocks: int | None = None,
        items_per_block: int | None = None,
        example: bool = False,
        example_manifest: dict | None = None,
    ):
        super().__init__(parent)
        self.tts = tts
        self.user_id = user_id
        self.dayindex = dayindex
        self.session_id = session_id or f"SESSION_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.on_session_completed_override = on_session_completed
        self.texts = load_texts()
        self._finalized = False
        self._started = False

        self.setStyleSheet(app_stylesheet(load_app_font_family()))
        self.setWindowTitle(f"AUDHAT - {ACTIVITY_NAME}")
        self.resize(480, 640)

        root = QVBoxLayout(self)
        root.setContentsMargins(24, 16, 24, 24)
        top_bar = QHBoxLayout()
        wordmark = QLabel("AUDHAT")
        wordmark.setStyleSheet(f"color: {COLOR_WORDMARK_TEXT}; background: transparent; {css('caption')}")
        top_bar.addWidget(wordmark, alignment=Qt.AlignLeft)
        top_bar.addStretch(1)
        self.example_label = QLabel("예제")  # 예제 문제와 그 정답 화면에서만 위쪽에 작게 보인다
        self.example_label.setStyleSheet(f"color: white; background: #3D8B85; border-radius: 4px; padding: 1px 8px; {css('caption')}")
        self.example_label.hide()
        top_bar.addWidget(self.example_label, alignment=Qt.AlignCenter)
        top_bar.addStretch(1)
        root.addLayout(top_bar)
        self.stack = QStackedWidget()
        root.addWidget(self.stack, stretch=1)

        self.trial_screen = TrialScreen()
        self.feedback_screen = PracticeFeedbackScreen(self.texts["practice_input_label"], self.texts["practice_target_label"])
        self.example_screen = ExampleAnswerScreen()
        self.waiting_screen = WaitingScreen("")  # "창을 한 번 클릭해 주세요" 문구와 클릭 단계는 없다: 포커스는 자동으로 되찾는다
        self.block_wait_screen = QWidget()  # 블록 종료 화면은 FlowHost가 덮어 보여 준다
        self.result_screen = ResultScreen(self.texts["result_title"])
        for screen in (self.trial_screen, self.feedback_screen, self.example_screen, self.waiting_screen, self.block_wait_screen,
                       self.result_screen):
            self.stack.addWidget(screen)
        self.stack.setCurrentWidget(self.trial_screen)

        self._refocus_timer = QTimer(self)
        self._refocus_timer.setInterval(200)
        self._refocus_timer.timeout.connect(self._grab_keyboard_focus)
        self.manifest = manifest if manifest is not None else load_manifest()
        self.pool = pool_from_manifest(self.manifest)
        self.seed = seed if seed is not None else random.SystemRandom().randrange(2**31)
        self.blocks = config.BLOCKS if blocks is None else blocks  # 통합 흐름에서는 분량 config가 넘긴다
        self.items_per_block = config.TRIALS_PER_BLOCK if items_per_block is None else items_per_block
        self.plan = assemble_session(self.seed, self.pool, self.items_per_block, self.blocks)
        self.example_enabled = False
        if example:
            self.example_enabled = self._add_example(example_manifest)
        self._example_speech = SpeechRunner(tts, self) if self.example_enabled else None
        self._example_speech_token: int | None = None
        if self._example_speech is not None:
            self._example_speech.done.connect(self._on_example_speech_done)
        self.playback = playback or ItemPlayback(self.manifest, audio_dir)
        device = output_device_info if output_device_info is not None else default_output_device()
        self.controller = SessionController(
            plan=self.plan, manifest=self.manifest, playback=self.playback, view=self,
            store=_RepositoryStore(sessions_dir, self._on_trial_saved), scheduler=scheduler or QtScheduler(self),
            clock=clock or _Clock(),
            userid=user_id, sessionid=self.session_id, dayindex=dayindex, seed=self.seed,
            keyboard_info=keyboard_info(), output_device=device["name"],
            output_bluetooth_guess=device["bluetooth_guess"],
        )
        self._connect()

    def _add_example(self, example_manifest: dict | None) -> bool:
        """본 문제 앞에 예제 1개를 넣는다. 예제 음원·구간 정보는 기존 풀에 같은 문제가 있으면 그것을, 없으면 시연 전용 manifest(demo_content/)를 쓴다.
        예제는 풀(pool)에는 넣지 않으므로 본 문제로 뽑히지 않는다. 필요한 파일이 없으면 예제 없이 진행한다."""
        from core.integration import config as core_config
        from core.integration import question_sets

        dsl = parse_dsl(core_config.CHEONGGI_EXAMPLE_DSL).dsl
        if dsl not in self.manifest["items"]:
            source = example_manifest
            if source is None:
                source = load_manifest(question_sets.DEMO_CHEONGGI_MANIFEST)
            entry = source["items"].get(dsl)
            if entry is None:
                raise ValueError(f"example item {dsl!r} is missing from its manifest")
            entry = dict(entry)
            if example_manifest is None:  # 시연 전용 위치의 음원은 절대 경로로 연결한다(기존 audio_dir은 건드리지 않는다)
                audio_path = (question_sets.DEMO_CHEONGGI_AUDIO_DIR / entry["audio_file"]).resolve()
                if not audio_path.is_file():
                    raise FileNotFoundError(f"example audio file is missing: {audio_path}")
                entry["audio_file"] = str(audio_path)
            self.manifest = {**self.manifest, "items": {**self.manifest["items"], dsl: entry}}  # 사본에만 넣는다(기존 manifest 수정 없음)
        item = parse_dsl(dsl)
        known = self.manifest["items"][dsl]
        if not known.get("timing_ok") or len(known.get("clauses", [])) != item.num_actions:
            raise ValueError(f"example item {dsl!r} has no usable clause timing")
        item = item.with_clauses(known["clauses"])
        example = PlannedTrial(0, 0, True, item, is_example=True)
        self.plan = [example] + [planned for planned in self.plan if not planned.is_practice]
        return True

    def _connect(self) -> None:
        c, t = self.controller, self.trial_screen
        self.example_screen.continue_clicked.connect(c.on_example_continue)
        self.playback.started.connect(c.on_playback_started)
        self.playback.finished.connect(c.on_playback_finished)
        self.playback.error.connect(c.on_playback_error)
        t.key_event.connect(c.on_key)
        t.other_key.connect(c.on_other_key)
        t.enter_pressed.connect(c.on_enter)
        t.autorepeat_ignored.connect(c.on_autorepeat_ignored)
        t.focus_lost.connect(c.on_focus_lost)
        t.focus_regained.connect(c.on_focus_regained)
        self.result_screen.close_clicked.connect(self.close)

    @property
    def planned_trials(self) -> int:
        return sum(1 for p in self.plan if not p.is_practice)

    # ------------------------------------------------------------ FlowHost 훅
    def flow_focus_widget(self):
        return self.trial_screen  # 키 입력을 받는 위젯: FlowHost가 포커스를 여기로 준다

    def _grab_keyboard_focus(self) -> None:
        """창을 활성화하고 키 입력 위젯에 포커스를 준다(클릭 없이 바로 F, J, Space, Enter가 들어가게)."""
        window = self.window()
        if window is not None:
            window.activateWindow()
            window.raise_()
        self.trial_screen.setFocus(Qt.OtherFocusReason)

    def flow_begin(self) -> None:
        if self._started:
            return
        self._started = True
        self._grab_keyboard_focus()
        self.playback.preload([p.item.dsl for p in self.plan])
        if self._example_speech is not None:
            self._example_speech_token = self._example_speech.speak(["예제 문제입니다."])
            return
        self._begin_trials()

    def _on_example_speech_done(self, token: int) -> None:
        if token == self._example_speech_token and not self._finalized:
            self._begin_trials()

    def _begin_trials(self) -> None:
        self.controller.begin()

    def flow_continue_block(self) -> None:
        self.controller.on_block_end_done()

    def flow_pause(self) -> None:
        self.playback.stop()
        self.controller.pause()
        self.trial_screen.stop_monitoring()

    def flow_resume(self) -> None:
        self.playback.wait(1.0)
        self.playback.reset()
        self.controller.resume()

    def flow_skip_item(self) -> None:
        self.controller.skip_current()

    def stop_playback(self) -> None:
        self.playback.stop()

    def _on_trial_saved(self, record) -> None:
        """문항 1개가 저장될 때마다 흐름 기록으로도 알린다(연습 trial은 제외)."""
        if record.is_practice:
            return
        skipped = "skip" in record.tags
        item = {"block": record.blockindex, "stimulus": record.dsl, "tags": [t for t in record.tags if t != "skip"]}
        if skipped:
            item["value"] = "skip"
        else:
            item.update({"response": record.response_events, "rt_ms": record.first_rt_onset_ms,
                         "outcome": "invalid" if record.invalid else ("correct" if record.trial_accuracy else "error"),
                         "score": record.sequence_accuracy})
            if record.invalid:
                item["invalid_reason"] = record.invalid_reason
        self.flow_item_recorded.emit(item)

    # ------------------------------------------------------------ ControllerView
    def show_example_answer(self, response_events: str, target_events: str, ended_with_enter: bool) -> None:
        self.trial_screen.stop_monitoring()
        self.example_label.show()
        self.example_screen.set_values(response_events, target_events, ended_with_enter)
        self.stack.setCurrentWidget(self.example_screen)

    def show_blank(self) -> None:
        self.example_label.setVisible(self.controller.current_is_example())
        self._refocus_timer.stop()
        self.trial_screen.set_icon_visible(False)
        self.stack.setCurrentWidget(self.trial_screen)
        self.trial_screen.start_monitoring()

    def show_trial(self) -> None:
        self.trial_screen.set_icon_visible(True)
        self.stack.setCurrentWidget(self.trial_screen)

    def focus_input(self) -> None:
        self.trial_screen.start_monitoring()

    def show_practice_feedback(self, response_events: str, target_events: str, ms: float) -> None:
        self.trial_screen.stop_monitoring()
        self.feedback_screen.set_values(response_events, target_events)
        self.stack.setCurrentWidget(self.feedback_screen)

    def show_waiting_focus(self) -> None:
        """포커스를 잃었다: 아무 문구 없이 포커스를 자동으로 되찾는다(되찾으면 컨트롤러가 다음 문제를 이어 한다)."""
        self.stack.setCurrentWidget(self.waiting_screen)
        self._refocus_timer.start()

    def show_block_end(self, block_index: int, trial_count: int) -> None:
        self.trial_screen.stop_monitoring()
        self.stack.setCurrentWidget(self.block_wait_screen)
        self.flow_block_completed.emit(block_index, self.blocks)

    def session_complete(self) -> None:
        self._refocus_timer.stop()
        self.trial_screen.stop_monitoring()
        self._finalize(None)
        if self.on_session_completed_override:
            self.on_session_completed_override(self.controller.records)
        self.activity_completed.emit(self.controller.records)

    def session_ended(self, reason: str) -> None:
        self._refocus_timer.stop()
        self.trial_screen.stop_monitoring()
        self._finalize(None)
        self.session_aborted.emit(reason)

    def stop_session(self) -> None:
        self._refocus_timer.stop()
        """프로그램이 부르는 중단. controller.interrupt()를 쓰고 여러 번 불러도 안전하다(모달 없음)."""
        self.playback.stop()
        if self._started:
            self.controller.interrupt()
            self._finalize(None)
        self.trial_screen.stop_monitoring()

    def _finalize(self, mood_response: str | None) -> None:
        if not self._finalized:
            self._finalized = True
            self.controller.finalize(mood_response)

    def closeEvent(self, event) -> None:
        self._refocus_timer.stop()
        if self._started:
            self.playback.stop()
            self.controller.interrupt()  # 진행 중이면 현재 trial을 invalid로 저장하고 세션 종료
            self._finalize(None)
        super().closeEvent(event)
