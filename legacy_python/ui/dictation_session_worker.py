import threading
from typing import Optional

from PyQt5.QtCore import QThread, pyqtSignal

from activities.dictation.config import BATCH_SIZE, compute_block_index, compute_total_blocks, is_block_boundary
from activities.dictation.pipeline import TrialAborted, run_trial
from activities.dictation.repository import save_session_summary, save_trial
from activities.dictation.schema import Sentence, TrialRecord
from activities.dictation.semantic import SemanticSimilarityJudge
from activities.dictation.session_ordering import build_balanced_session_order
from activities.dictation.timing import SessionTimer
from core.flow.pause import PauseControl
from report.dictation_report import build_session_summary
from speech.streaming_stt import StreamingSpeechToText
from speech.tts import TextToSpeech

RESTART_TAG = "재시작"


class DictationSessionWorker(QThread):
    """받아 말하기 세션 전체(문항 반복 -> 블록 체크포인트 -> 종료)를 백그라운드 스레드에서 진행하고,
    화면 전환이 필요한 시점마다 시그널을 emit한다. 활동 안내문과 블록 보상 음성은 하루 흐름(FlowHost)이 맡는다.

    TTS/STT/VAD 호출은 모두 블로킹이라 UI 스레드에서 직접 실행하면 화면이 멈춘다.
    문항 음성이 끝나면 녹음이 시작되고, 사용자가 Enter를 누르면(notify_enter) 녹음을 끝내고 다음 문항으로 넘어간다.
    """

    listening_started = pyqtSignal()
    speaking_started = pyqtSignal()
    trial_completed = pyqtSignal(object)  # TrialRecord
    trial_skipped = pyqtSignal(int, int, str)  # (trial_index, block_index, sentence_id): 테스트 모드 Skip
    block_checkpoint = pyqtSignal(int, int)  # (completed_block_index, total_blocks)
    session_completed = pyqtSignal(list)  # list[TrialRecord]

    def __init__(
        self,
        sentences: list[Sentence],
        tts: TextToSpeech,
        stt: StreamingSpeechToText,
        session_id: str,
        user_id: str,
        batch_size: int = BATCH_SIZE,
        semantic_judge: Optional[SemanticSimilarityJudge] = None,
        parent=None,
        pause_control: Optional[PauseControl] = None,
        enter_to_finish: bool = True,
    ):
        super().__init__(parent)
        self.sentences = sentences
        self.tts = tts
        self.stt = stt
        self.session_id = session_id
        self.user_id = user_id
        self.batch_size = batch_size
        self.semantic_judge = semantic_judge
        self.pause_control = pause_control or PauseControl()
        self.enter_to_finish = enter_to_finish

        self._continue_event = threading.Event()
        self._stop_event = threading.Event()
        self._abort_event = threading.Event()  # 현재 문항을 버려야 할 때(stop, 일시정지, Skip)
        self._enter_event = threading.Event()
        self._skip_requested = False
        self.recording = False  # 녹음 중일 때만 Enter가 의미가 있다

    def continue_after_checkpoint(self) -> None:
        """체크포인트 화면의 '계속하기' 버튼이 호출한다."""
        self._continue_event.set()

    def notify_enter(self) -> bool:
        """Enter 눌림. 문장이 재생되는 동안(녹음 전)에는 무시한다. 녹음을 끝냈으면 True."""
        if not self.recording:
            return False
        self._enter_event.set()
        return True

    def pause(self) -> None:
        """일시정지: 재생·녹음·입력을 멈추고 지금 문항은 버린다(resume 뒤 처음부터 다시 재생)."""
        self.pause_control.pause()
        self._abort_event.set()
        self.recording = False

    def resume(self) -> None:
        self.pause_control.resume()

    def skip_current(self) -> None:
        """테스트 모드 Skip: 지금 문항을 건너뛰고 다음 문항으로 간다."""
        self._skip_requested = True
        self._abort_event.set()
        self.recording = False

    def stop(self) -> None:
        """프로그램(통합 흐름)이 부르는 중단. 대기 중인 체크포인트와 듣기를 깨우고 다음 경계에서 끝낸다.
        여러 번 불러도 안전하다. 중단된 trial은 저장하지 않는다."""
        self._stop_event.set()
        self._abort_event.set()
        self._continue_event.set()
        self.pause_control.resume()
        self.recording = False

    @property
    def stop_requested(self) -> bool:
        return self._stop_event.is_set()

    def _run_one_trial(self, sentence, trial_index, block_index, session_timer):
        """문항 하나를 끝까지 한다. 일시정지가 끼면 그 시도를 버리고 resume 뒤 처음부터 다시 한다. (trial, restarted) 또는 None(Skip)."""
        restarted = False
        while True:
            if self._stop_event.is_set():
                return None, restarted
            generation = self.pause_control.generation
            self._abort_event.clear()
            self._enter_event.clear()
            self._skip_requested = False
            try:
                trial = run_trial(
                    sentence=sentence, tts=self.tts, stt=self.stt, session_timer=session_timer, session_id=self.session_id,
                    user_id=self.user_id, trial_index=trial_index, block_index=block_index,
                    semantic_judge=self.semantic_judge, on_listening_start=self.listening_started.emit,
                    on_speaking_start=self.speaking_started.emit, abort_event=self._abort_event,
                    enter_event=self._enter_event if self.enter_to_finish else None,
                    on_recording_start=self._on_recording_start,
                )
            except TrialAborted:
                trial = None
            self.recording = False
            if self._stop_event.is_set():
                return None, restarted
            if self._skip_requested:
                return None, restarted
            if trial is not None and not self.pause_control.changed_since(generation):
                return trial, restarted
            # 일시정지가 있었다: 이 시도는 버리고 resume을 기다렸다가 문항을 처음부터 다시 재생한다
            restarted = True
            if not self.pause_control.wait_resume(self._stop_event):
                return None, restarted

    def _on_recording_start(self) -> None:
        self.recording = True

    def run(self) -> None:
        ordered_sentences = build_balanced_session_order(self.sentences)
        total_trials = len(ordered_sentences)
        total_blocks = compute_total_blocks(total_trials, self.batch_size)
        session_timer = SessionTimer()
        trials: list[TrialRecord] = []

        if self._stop_event.is_set():
            return
        self.listening_started.emit()

        for trial_index, sentence in enumerate(ordered_sentences, start=1):
            if self._stop_event.is_set():
                return
            block_index = compute_block_index(trial_index, self.batch_size)

            trial, restarted = self._run_one_trial(sentence, trial_index, block_index, session_timer)
            if self._stop_event.is_set():
                return  # 중단된 trial은 저장하지 않는다
            if trial is None:  # Skip
                self.trial_skipped.emit(trial_index, block_index, sentence.sentence_id)
            else:
                if restarted:
                    trial.tags = list(trial.tags) + [RESTART_TAG]
                save_trial(trial)
                trials.append(trial)
                self.trial_completed.emit(trial)

            is_last_trial = trial_index == total_trials
            if is_last_trial or is_block_boundary(trial_index, self.batch_size):
                completed_block = compute_block_index(trial_index, self.batch_size)
                self._continue_event.clear()
                self.block_checkpoint.emit(completed_block, total_blocks)
                self._continue_event.wait()
                if self._stop_event.is_set():
                    return
            if is_last_trial:
                if trials:
                    save_session_summary(build_session_summary(self.session_id, self.user_id, trials))
                self.session_completed.emit(trials)
                return
