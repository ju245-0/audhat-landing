import uuid
from datetime import datetime
from typing import Callable, Optional

from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QStackedWidget, QVBoxLayout, QWidget

from activities.dictation.config import BATCH_SIZE, compute_total_blocks
from activities.dictation.question_bank import load_question_bank
from activities.dictation.schema import TrialRecord
from activities.dictation.session_ordering import build_balanced_session_order
from ui.typography import css, font_for, set_font
from ui.design_tokens import COLOR_WORDMARK_TEXT, app_stylesheet, load_app_font_family
from ui.dictation_screens import ListeningScreen, SpeakingScreen
from ui.dictation_session_worker import DictationSessionWorker
from ui.flow.key_gate import GlobalKeyFilter


class DictationUserWindow(QWidget):
    """받아 말하기 화면(LISTENING/SPEAKING 두 상태). 시작 화면·활동 안내·블록 종료 화면·보상 음성은 하루 흐름(FlowHost)이 맡고,
    이 창은 FlowHost 훅(flow_*)만 구현한다. 상태 전이 로직은 DictationSessionWorker가 담당하고 이 클래스는 시그널을 받아 화면만 바꾼다.

    - flow_begin(): 문항 반복을 시작한다.
    - 문장 음성이 끝나면 녹음이 시작되고, 사용자가 Enter를 누르면 녹음을 끝내고 다음 문항으로 간다(음성 재생 중 Enter는 무시).
    """

    flow_block_completed = pyqtSignal(int, int)
    flow_item_recorded = pyqtSignal(dict)
    session_finished = pyqtSignal(list)  # list[TrialRecord] (콜백 on_session_completed와 같은 시점)

    def __init__(
        self,
        tts,
        stt,
        user_id: str = "local_user",
        session_id: Optional[str] = None,
        block_count: Optional[int] = None,
        on_session_completed: Optional[Callable[[list[TrialRecord]], None]] = None,
        parent=None,
        batch_size: Optional[int] = None,
    ):
        super().__init__(parent)
        self.tts = tts  # 문장 음성(설정의 dictation_sentence 음성)
        self.stt = stt
        self.user_id = user_id
        self.session_id_override = session_id
        self.block_count = block_count
        self.on_session_completed_override = on_session_completed
        self.worker: DictationSessionWorker | None = None
        self.batch_size = batch_size if batch_size is not None else BATCH_SIZE  # 통합 모드에서 분량 config가 넘긴다
        self._programmatic_stop = False
        self._began = False

        font_family = load_app_font_family()
        self.setStyleSheet(app_stylesheet(font_family))
        self.setWindowTitle("AUDHAT - 받아 말하기")
        self.resize(480, 640)
        self.setFocusPolicy(Qt.StrongFocus)

        root_layout = QVBoxLayout(self)
        root_layout.setContentsMargins(24, 16, 24, 24)

        top_bar = QHBoxLayout()
        wordmark = QLabel("AUDHAT")
        wordmark.setStyleSheet(f"color: {COLOR_WORDMARK_TEXT}; background: transparent; {css('caption')}")
        top_bar.addWidget(wordmark, alignment=Qt.AlignLeft)
        top_bar.addStretch(1)
        root_layout.addLayout(top_bar)

        self.stack = QStackedWidget()
        root_layout.addWidget(self.stack, stretch=1)
        self.listening_screen = ListeningScreen()
        self.speaking_screen = SpeakingScreen()
        for screen in (self.listening_screen, self.speaking_screen):
            self.stack.addWidget(screen)

        self._sentences = load_question_bank()
        if self.block_count is not None:
            # 오늘의 활동에서 정한 블록 수만큼만 수행하도록, 난이도 균형 순서를 미리 뽑아서 앞부분만 자른다
            # (문제은행에 문장이 모자라면 있는 만큼만 출제하고 planned_trials로 알린다).
            self._sentences = build_balanced_session_order(self._sentences)[: self.block_count * self.batch_size]
            from core.integration import question_sets

            if question_sets.is_demo():  # 시연 문장: 난이도가 고르게 뽑힌 뒤 출제 순서도 섞는다
                import random

                random.shuffle(self._sentences)
        self.planned_trials = len(self._sentences)
        self.total_blocks = compute_total_blocks(self.planned_trials, self.batch_size)

        self._key_filter = GlobalKeyFilter(self._on_key, receiver=self, parent=self)
        self._key_filter.install()

    # ------------------------------------------------------------ FlowHost 훅
    def flow_begin(self) -> None:
        if self._began:
            return
        self._began = True
        session_id = self.session_id_override or f"SESSION_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.worker = DictationSessionWorker(
            sentences=self._sentences, tts=self.tts, stt=self.stt, session_id=session_id, user_id=self.user_id,
            batch_size=self.batch_size,
        )
        self.worker.listening_started.connect(lambda: self.stack.setCurrentWidget(self.listening_screen))
        self.worker.speaking_started.connect(lambda: self.stack.setCurrentWidget(self.speaking_screen))
        self.worker.trial_completed.connect(self._on_trial_completed)
        self.worker.trial_skipped.connect(self._on_trial_skipped)
        self.worker.block_checkpoint.connect(self.flow_block_completed.emit)
        self.worker.session_completed.connect(self._on_session_completed)
        self.worker.start()

    def flow_continue_block(self) -> None:
        if self.worker:
            self.worker.continue_after_checkpoint()

    def flow_pause(self) -> None:
        if self.worker:
            self.worker.pause()

    def flow_resume(self) -> None:
        if self.worker:
            self.worker.resume()
            self.setFocus()

    def flow_skip_item(self) -> None:
        if self.worker:
            self.worker.skip_current()

    # ------------------------------------------------------------ 입력
    def _on_key(self, key: int, _text: str, _ts: float) -> bool:
        if key in (Qt.Key_Return, Qt.Key_Enter) and self.worker is not None:
            self.worker.notify_enter()  # 녹음 중일 때만 의미가 있다(음성 재생 중 Enter는 무시)
            return True
        return False

    # ------------------------------------------------------------ 기록
    def _on_trial_completed(self, trial: TrialRecord) -> None:
        self.flow_item_recorded.emit({
            "block": trial.block_index, "stimulus": trial.original_text, "response": trial.stt_text,
            "rt_ms": None if trial.response_delay_sec is None else trial.response_delay_sec * 1000,
            "outcome": "correct" if trial.sentence_meaning_score >= 1 else "error",
            "score": trial.sentence_meaning_score, "tags": list(trial.tags),
        })

    def _on_trial_skipped(self, trial_index: int, block_index: int, sentence_id: str) -> None:
        self.flow_item_recorded.emit({"block": block_index, "stimulus": sentence_id, "value": "skip", "tags": []})

    def _on_session_completed(self, trials: list[TrialRecord]) -> None:
        self._key_filter.remove()
        self.session_finished.emit(trials)
        if self.on_session_completed_override:
            self.on_session_completed_override(trials)

    def stop_session(self, wait_ms: int = 3000) -> bool:
        """프로그램이 부르는 중단(확인창 없음). 워커가 끝났으면 True."""
        self._programmatic_stop = True
        self._key_filter.remove()
        if self.worker is None:
            return True
        self.worker.stop()
        return self.worker.wait(wait_ms) if self.worker.isRunning() else True

    def closeEvent(self, event) -> None:
        self._key_filter.remove()
        if self.worker and self.worker.isRunning():
            self.worker.stop()
        super().closeEvent(event)
