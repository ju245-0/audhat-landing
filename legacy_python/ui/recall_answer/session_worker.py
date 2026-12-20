import threading
from typing import Optional, Protocol

from PyQt5.QtCore import QThread, pyqtSignal

from activities.recall_answer.config import QUESTIONS_PER_BLOCK
from activities.recall_answer.schema import QuestionBank
from core.flow.pause import PauseControl

RESTART_TAG = "재시작"


class RecallAudioSequence(Protocol):
    def play_story(self, story) -> None: ...

    def wait_story_question_gap(self) -> None: ...

    def play_next_question(self) -> None: ...

    def play_question(self, question) -> float: ...


class RecallAnswerSessionWorker(QThread):
    """기억하고 답변하기 진행: 블록마다 지문 stories_per_block개를 하나씩(지문 -> 질문 2개 -> 답 입력) 진행한다.
    활동 안내문과 블록 보상 음성은 하루 흐름(FlowHost)이 맡고, 이 워커는 블록이 끝날 때마다 block_completed를 내고
    continue_after_block()이 불릴 때까지 기다린다.

    일시정지(pause)가 오면 재생·답 입력 창을 멈추고 지금 단계(지문이면 지문부터, 질문이면 그 질문부터)를 resume 뒤 처음부터 다시 한다.
    다시 한 문항에는 "재시작" 태그가 붙는다.
    """

    playback_started = pyqtSignal()
    answer_window_started = pyqtSignal(float)  # question audio-finished monotonic timestamp in ms
    answer_window_closed = pyqtSignal()
    answer_window_cancelled = pyqtSignal()
    block_completed = pyqtSignal(int, int)  # (완료한 블록 번호, 전체 블록 수)
    session_completed = pyqtSignal(list)
    trial_recorded = pyqtSignal(int, object, list)  # trial index, captured response, tags
    trial_invalid = pyqtSignal(int, str, str)  # trial index, phase, message
    trial_skipped = pyqtSignal(int)
    failed = pyqtSignal(str)

    def __init__(self, question_bank: QuestionBank, audio: RecallAudioSequence, parent=None, *, blocks: int = 2,
                 stories_per_block: int = 1, pause_control: Optional[PauseControl] = None):
        super().__init__(parent)
        self.question_bank = question_bank
        self.audio = audio
        self.blocks = blocks
        self.stories_per_block = stories_per_block
        self.pause_control = pause_control or PauseControl()
        self._response_event = threading.Event()
        self._stop_event = threading.Event()
        self._continue_event = threading.Event()
        self._response_lock = threading.Lock()
        self._awaiting_response = False
        self._response = None
        self._skip_requested = False

    def submit_response(self, response: object) -> bool:
        with self._response_lock:
            if not self._awaiting_response:
                return False
            self._response = response
            self._awaiting_response = False
            self._response_event.set()
            return True

    def continue_after_block(self) -> None:
        self._continue_event.set()

    def pause(self) -> None:
        self.pause_control.pause()
        with self._response_lock:
            self._awaiting_response = False
        self._response_event.set()  # 답 입력 대기를 깨운다(받은 응답은 버린다)

    def resume(self) -> None:
        self.pause_control.resume()

    def skip_current(self) -> None:
        self._skip_requested = True
        with self._response_lock:
            self._awaiting_response = False
        self._response_event.set()

    def stop(self) -> None:
        self._stop_event.set()
        self._continue_event.set()
        self._response_event.set()
        self.pause_control.resume()

    # --- 한 단계를 일시정지에 안전하게 수행
    def _step(self, action):
        """action()을 수행하고 (완료 여부, 재시작 여부)를 돌려준다. 일시정지가 끼면 resume을 기다렸다 처음부터 다시 한다."""
        restarted = False
        while True:
            if self._stop_event.is_set():
                return False, restarted
            generation = self.pause_control.generation
            result = action()
            if self._stop_event.is_set():
                return False, restarted
            if not self.pause_control.changed_since(generation):
                return result, restarted
            restarted = True
            if not self.pause_control.wait_resume(self._stop_event):
                return False, restarted

    def run(self) -> None:
        responses = []
        total_stories = self.blocks * self.stories_per_block
        stories = self.question_bank.stories[:total_stories]
        try:
            for block_index in range(self.blocks):
                if self._stop_event.is_set():
                    return
                for story_offset in range(self.stories_per_block):
                    story_number = block_index * self.stories_per_block + story_offset
                    if story_number >= len(stories):
                        break
                    if not self._run_story(stories[story_number], story_number * QUESTIONS_PER_BLOCK, responses):
                        return
                self._continue_event.clear()
                self.block_completed.emit(block_index + 1, self.blocks)
                self._continue_event.wait()
                if self._stop_event.is_set():
                    return
            self.session_completed.emit(responses)
        except Exception as exc:
            with self._response_lock:
                self._awaiting_response = False
            self.failed.emit(str(exc))

    def _run_story(self, story, base_index: int, responses: list) -> bool:
        questions = sorted(
            (question for question in self.question_bank.questions if question.story_id == story.story_id),
            key=lambda question: question.order_in_block,
        )
        if len(questions) != QUESTIONS_PER_BLOCK:
            raise ValueError(f"story {story.story_id} must have exactly two questions")

        def play_story() -> bool:
            self.playback_started.emit()
            self.audio.play_story(story)
            self.audio.wait_story_question_gap()
            return True

        try:
            done, story_restarted = self._step(play_story)
        except Exception as exc:
            # 오디오 오류: 이 지문의 문항을 모두 invalid로 남기고 건너뛴다.
            for offset in range(len(questions)):
                self.trial_invalid.emit(base_index + offset, "story", str(exc))
            return True
        if not done:
            return False

        for offset, question in enumerate(questions):
            trial_index = base_index + offset
            if self._stop_event.is_set():
                self.trial_invalid.emit(trial_index, "interrupted", "interrupted")
                return False
            outcome, restarted = self._step(lambda q=question: self._ask(q))
            if outcome is False:
                if self._stop_event.is_set():
                    self.trial_invalid.emit(trial_index, "interrupted", "interrupted")
                return False
            tags = [RESTART_TAG] if (restarted or story_restarted) else []
            if outcome == "skip":
                self.trial_skipped.emit(trial_index)
            elif isinstance(outcome, tuple) and outcome[0] == "invalid":
                self.trial_invalid.emit(trial_index, "question", outcome[1])
            else:
                responses.append(outcome)
                self.trial_recorded.emit(trial_index, outcome, tags)
                self.answer_window_closed.emit()
        return True

    def _ask(self, question):
        """질문을 재생하고 답을 받는다. 응답 객체, "skip", ("invalid", 메시지), 또는 일시정지로 버려졌을 때 None."""
        self._skip_requested = False
        try:
            if question.order_in_block == 2:
                self.playback_started.emit()
                self.audio.play_next_question()
            self.playback_started.emit()
            question_finished_s = self.audio.play_question(question)
        except Exception as exc:
            return ("invalid", str(exc))
        if self.pause_control.paused or self._stop_event.is_set():
            return None
        self._response_event.clear()
        with self._response_lock:
            self._response = None
            self._awaiting_response = True
        self.answer_window_started.emit(question_finished_s * 1000)
        while not self._response_event.wait(0.05):
            if self._stop_event.is_set():
                return None
        with self._response_lock:
            response = self._response
        if self._skip_requested:
            self.answer_window_cancelled.emit()
            return "skip"
        if self.pause_control.paused or self._stop_event.is_set() or response is None:
            self.answer_window_cancelled.emit()
            return None
        return response
