import subprocess
import sys
import uuid
from datetime import datetime
from pathlib import Path
from typing import Callable, Optional

from PyQt5.QtCore import QThread, Qt, pyqtSignal
from PyQt5.QtWidgets import QApplication, QStackedWidget, QVBoxLayout, QWidget

from activities.voice_reaction.key_mapping import map_key_event
from core import keypad
from core.flow.pause import PauseControl
from ui.design_tokens import app_stylesheet, load_app_font_family
from ui.flow.key_gate import GlobalKeyFilter
from ui.voice_reaction.problem_screen import ProblemScreen
from ui.voice_reaction.session_worker import VoiceReactionSessionWorker

ACTIVITY_DISPLAY_NAME = "목소리 반응하기"


class VoiceReactionWindow(QWidget):
    """목소리 반응하기 사용자 화면. 시작 화면·안내문·블록 종료 화면·보상 음성은 하루 흐름(FlowHost)이 맡고, 이 창은 flow_* 훅을 구현한다.

    integrated=True(통합 모드): 세션이 끝나면 activity_completed(list)만 내보낸다.
    완료 전에 닫히거나 stop_session()이 불리면 aborted(str)를 한 번 내보낸다. 두 시그널은 GUI 스레드에서 나간다.
    키 입력은 공통 KeyPressGate 규칙(누르는 순간 1회, 자동 반복 무시)으로 받는다."""

    activity_completed = pyqtSignal(list)
    aborted = pyqtSignal(str)
    flow_block_completed = pyqtSignal(int, int)
    flow_item_recorded = pyqtSignal(dict)

    def __init__(
        self,
        tts,
        stt=None,
        user_id: str = "local_user",
        session_id: Optional[str] = None,
        block_count: Optional[int] = None,
        on_session_completed: Optional[Callable[[list], None]] = None,
        parent=None,
        integrated: bool = True,
        sessions_dir=None,
        worker_kwargs: Optional[dict] = None,
        problems_per_block: Optional[int] = None,
    ):
        super().__init__(parent)
        self.integrated = integrated
        self.sessions_dir = sessions_dir
        self.worker_kwargs = dict(worker_kwargs or {})
        self._session_done = False
        self._aborted_emitted = False
        self.tts = tts
        self.user_id = user_id
        self.session_id_override = session_id
        self.block_count = block_count
        self.problems_per_block = problems_per_block
        self.on_session_completed_override = on_session_completed
        self.worker: Optional[VoiceReactionSessionWorker] = None
        self._began = False
        self._awaiting_cue_choice = False
        self.pause_control = PauseControl()

        font_family = load_app_font_family()
        self.setStyleSheet(app_stylesheet(font_family))
        self.setWindowTitle(f"AUDHAT - {ACTIVITY_DISPLAY_NAME}")
        self.resize(480, 640)
        self.setFocusPolicy(Qt.StrongFocus)

        layout = QVBoxLayout(self)
        self.stack = QStackedWidget()
        layout.addWidget(self.stack)

        self.problem_screen = ProblemScreen()
        self.stack.addWidget(self.problem_screen)
        self.problem_screen.listen_again_clicked.connect(lambda: self._on_cue_choice(True))
        self.problem_screen.start_now_clicked.connect(lambda: self._on_cue_choice(False))
        self.stack.setCurrentWidget(self.problem_screen)

        self._key_filter = GlobalKeyFilter(self._on_key, receiver=self, parent=self)
        self._key_filter.install()

    # ------------------------------------------------------------ FlowHost 훅
    def flow_begin(self) -> None:
        if self._began:
            return
        self._began = True
        session_id = self.session_id_override or f"SESSION_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        callback = None if self.integrated else self._on_worker_completed
        self.worker = VoiceReactionSessionWorker(
            session_id, self.user_id, self.tts, on_session_completed=callback, sessions_dir=self.sessions_dir,
            blocks=self.block_count, problems_per_block=self.problems_per_block, pause_control=self.pause_control,
            **self.worker_kwargs)
        if self.integrated:
            # 워커 스레드에서 emit -> GUI 스레드 슬롯으로 큐잉된다(콜백을 직접 부르면 워커 스레드에서 위젯을 만지게 된다)
            self.worker.session_completed.connect(self._on_integrated_completed)
        self.worker.cue_stage_started.connect(self._on_cue_stage_started)
        self.worker.cue_playback_done.connect(self._on_cue_playback_done)
        self.worker.beep_started.connect(self._on_beep_started)
        self.worker.problem_ended.connect(lambda: (self.problem_screen.set_voice_playing(False), self.problem_screen.set_key_cards_visible(False)))
        self.worker.block_completed.connect(self.flow_block_completed.emit)
        self.worker.problem_recorded.connect(self.flow_item_recorded.emit)
        self.worker.start()
        self.setFocus()

    def _capacity_probe(self):
        """워커를 만들지 않고 (출제 문제 수, 경고)를 미리 계산한다: 요청이 대본 수보다 많으면 가능한 만큼만."""
        from activities.voice_reaction.config import BLOCKS_PER_SESSION, PROBLEMS_PER_BLOCK
        from activities.voice_reaction.manifest import load_manifest
        from activities.voice_reaction.scripts_loader import load_scripts
        from ui.voice_reaction.session_worker import available_script_ids

        requested = (self.block_count or BLOCKS_PER_SESSION) * (self.problems_per_block or PROBLEMS_PER_BLOCK)
        try:
            ready = len(available_script_ids(load_scripts(), load_manifest()))
        except (OSError, KeyError, ValueError):
            return requested, None
        planned = min(requested, ready) if ready else requested
        warning = (f"출제할 수 있는 대본이 {ready}개라 요청한 {requested}문제 중 {planned}문제만 출제합니다."
                   if ready and requested > ready else None)
        return planned, warning

    @property
    def planned_problems(self) -> int:
        if self.worker is not None:
            return self.worker.planned_problems
        return self._capacity_probe()[0]

    @property
    def shortfall_warning(self):
        return self.worker.shortfall_warning if self.worker is not None else self._capacity_probe()[1]

    def flow_continue_block(self) -> None:
        if self.worker:
            self.worker.continue_after_block()

    def flow_pause(self) -> None:
        self._awaiting_cue_choice = False
        self.problem_screen.set_key_cards_visible(False)
        if self.worker:
            self.worker.pause()
        else:
            self.pause_control.pause()

    def flow_resume(self) -> None:
        if self.worker:
            self.worker.resume()
        else:
            self.pause_control.resume()
        self.setFocus()

    def flow_skip_item(self) -> None:
        self._awaiting_cue_choice = False
        self.problem_screen.set_key_cards_visible(False)
        if self.worker:
            self.worker.skip_current()

    # ------------------------------------------------------------ 화면
    def _on_cue_stage_started(self) -> None:
        self.stack.setCurrentWidget(self.problem_screen)
        self.problem_screen.set_key_cards_visible(False)
        self.problem_screen.set_voice_playing(True)
        self.problem_screen.set_cue_buttons_visible(False)
        self._awaiting_cue_choice = False

    def _on_cue_playback_done(self) -> None:
        self.problem_screen.set_voice_playing(False)
        self.problem_screen.set_cue_buttons_visible(True)
        self._awaiting_cue_choice = True

    def _on_beep_started(self) -> None:
        self.problem_screen.set_cue_buttons_visible(False)
        self.problem_screen.set_key_cards_visible(True)  # 제시문(대화)이 나오는 동안만 F/J를 보여 준다
        self.problem_screen.set_voice_playing(True)  # 문제가 끝날 때까지 아이콘 유지(화면 변화 없음)
        self._awaiting_cue_choice = False

    def _on_cue_choice(self, replay: bool) -> None:
        if not self._awaiting_cue_choice:
            return
        self._awaiting_cue_choice = False
        self.problem_screen.set_cue_buttons_visible(False)
        if self.worker:
            self.worker.continue_from_cue(replay)

    def _on_integrated_completed(self, events: list) -> None:
        if self._session_done or self._aborted_emitted:
            return
        self._session_done = True
        self._key_filter.remove()
        self.activity_completed.emit(list(events))

    def _remove_event_filter(self) -> None:
        self._key_filter.remove()

    # ------------------------------------------------------------ 입력(키를 누르는 순간 1회)
    def _on_key(self, key: int, _text: str, press_ts: float) -> bool:
        if self._awaiting_cue_choice and key == Qt.Key_Space:
            self._on_cue_choice(True)
            return True
        mapped = map_key_event(key, False)
        if mapped is None and key in keypad.NAVIGATION_KEYS and QApplication.keyboardModifiers() & Qt.KeypadModifier:
            import logging

            logging.getLogger("audhat.pad").warning("Num Lock appears off during 목소리 반응하기")  # 숫자 키패드가 방향키로 온다: 패드 입력이 아니다
            self.problem_screen.setToolTip(keypad.NUMLOCK_MESSAGE)
        if mapped and self.worker and self.worker.listening:
            self.worker.record_key(mapped, press_ts, "KeyPress", False)
        return False

    def stop_session(self, wait_ms: int = 3000) -> None:
        """통합 모드의 중단. 앱 전역 키 필터를 제거하고 워커를 멈춘다. 여러 번 불러도 안전하다."""
        self._remove_event_filter()
        worker = self.worker
        if worker is not None:
            worker.stop()
            if worker.isRunning() and QThread.currentThread() is not worker:
                worker.wait(wait_ms)
        if not self._session_done and not self._aborted_emitted:
            self._aborted_emitted = True
            self.aborted.emit("stopped before completion")

    def _on_worker_completed(self, events: list) -> None:
        if self.on_session_completed_override:
            self.on_session_completed_override(events)

    def _open_viewer(self) -> None:
        if self.worker:
            script = Path(__file__).resolve().parents[2] / "reports" / "view_session.py"
            subprocess.Popen([sys.executable, str(script), self.worker.session_id])

    def closeEvent(self, event) -> None:
        self._remove_event_filter()
        if self.integrated and not self._session_done and not self._aborted_emitted:
            stop = getattr(self.worker, "stop", None)
            if stop is not None:
                stop()
            self._aborted_emitted = True
            self.aborted.emit("window closed before completion")
        super().closeEvent(event)
