from datetime import datetime
from pathlib import Path

from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QStackedWidget, QVBoxLayout, QWidget

from activities.recall_answer.config import (
    BLOCKS_PER_SESSION,
    QUESTIONS_PER_BLOCK,
    SCORING_VERSION,
    SESSIONS_DIR,
    STORIES_PER_BLOCK,
    config_snapshot_id,
)
from activities.recall_answer.question_bank import draw_questions, load_question_bank
from activities.recall_answer.repository import save_trial
from activities.recall_answer.schema import Question, QuestionBank, TrialRecord
from activities.recall_answer.scoring import ScoreResult, score_response
from activities.recall_answer.tts_audio_sequence import RecallTTSAudioSequence
from core.flow.pause import PauseControl
from speech.tts import TextToSpeech
from ui.typography import css, font_for, set_font
from ui.design_tokens import COLOR_WORDMARK_TEXT, app_stylesheet, load_app_font_family
from ui.recall_answer.screens import RecallAnswerScreen
from ui.recall_answer.session_worker import RecallAnswerSessionWorker

ACTIVITY_ID = "recall_answer"
ACTIVITY_NAME = "기억하고 답변하기"


class RecallAnswerWindow(QWidget):
    """기억하고 답변하기 화면. 시작 화면·안내문·블록 종료 화면·보상 음성은 하루 흐름(FlowHost)이 맡고, 이 창은 flow_* 훅을 구현한다.
    문제 1개 = 지문 1개 + 질문 2개. 블록 수(blocks)와 블록당 문제 수(stories_per_block)는 호출하는 쪽(분량 config)이 넘기고,
    문제은행의 지문이 모자라면 있는 만큼만 출제한다(planned_questions로 알린다)."""

    activity_completed = pyqtSignal(list)
    aborted = pyqtSignal(str)  # 완료 전에 창이 닫힘
    flow_block_completed = pyqtSignal(int, int)
    flow_item_recorded = pyqtSignal(dict)

    def __init__(
        self,
        user_id: str,
        session_id: str,
        dayindex: int,
        tts: TextToSpeech | None = None,
        parent=None,
        *,
        question_bank: QuestionBank | None = None,
        sessions_dir: Path = SESSIONS_DIR,
        blocks: int | None = None,
        stories_per_block: int | None = None,
        integrated: bool = True,
        activity_id: str = ACTIVITY_ID,
        activity_name: str = ACTIVITY_NAME,
        scorer=None,
    ):
        super().__init__(parent)
        self.activity_id = activity_id  # [v2] 소음 속 듣기가 같은 창을 다른 활동 ID로 재사용한다
        self._score_response = scorer or score_response
        if tts is None:
            from speech.service import default_service

            tts = default_service().view("recall_story")
        self.user_id = user_id
        self.session_id = session_id
        self.dayindex = dayindex
        self.question_bank = draw_questions(question_bank or load_question_bank())  # 시연 은행: 지문마다 질문 풀에서 2개를 무작위로(일반 은행은 그대로)
        self.sessions_dir = sessions_dir
        self._integrated = integrated
        self._completed = False
        self._began = False
        self.records: list[TrialRecord] = []
        self.score_results: list[ScoreResult] = []

        requested_blocks = BLOCKS_PER_SESSION if blocks is None else blocks
        per_block = STORIES_PER_BLOCK if stories_per_block is None else stories_per_block
        available = len(self.question_bank.stories)
        usable_stories = min(requested_blocks * per_block, available)
        self.stories_per_block = per_block
        self.blocks = min(requested_blocks, -(-usable_stories // per_block)) if usable_stories else 0
        self.stories_used = list(self.question_bank.stories[:usable_stories])
        self.planned_questions = len(self.stories_used) * QUESTIONS_PER_BLOCK
        self.shortfall_warning = (
            f"문제은행의 지문({available}개)이 요청한 {requested_blocks * per_block}개보다 적어 {len(self.stories_used)}개만 출제합니다."
            if usable_stories < requested_blocks * per_block else None)

        self.setStyleSheet(app_stylesheet(load_app_font_family()))
        self.setWindowTitle(f"AUDHAT - {activity_name}")
        self.resize(480, 640)
        self.setFocusPolicy(Qt.StrongFocus)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 16, 24, 24)
        top_bar = QHBoxLayout()
        wordmark = QLabel("AUDHAT")
        wordmark.setStyleSheet(f"color: {COLOR_WORDMARK_TEXT}; background: transparent; {css('caption')}")
        top_bar.addWidget(wordmark, alignment=Qt.AlignLeft)
        top_bar.addStretch(1)
        layout.addLayout(top_bar)
        self.stack = QStackedWidget(self)
        layout.addWidget(self.stack, stretch=1)

        self.activity_screen = RecallAnswerScreen()
        self.stack.addWidget(self.activity_screen)
        self.stack.setCurrentWidget(self.activity_screen)

        self.pause_control = PauseControl()
        self.audio_sequence = RecallTTSAudioSequence(tts)
        self.worker = RecallAnswerSessionWorker(
            self.question_bank, self.audio_sequence, self, blocks=self.blocks, stories_per_block=per_block,
            pause_control=self.pause_control)
        self.worker.playback_started.connect(self.activity_screen.show_content_playback)
        self.worker.answer_window_started.connect(self.activity_screen.begin_answer_window)
        self.worker.answer_window_closed.connect(self.activity_screen.show_content_playback)
        self.worker.answer_window_cancelled.connect(self.activity_screen.cancel_answer_window)
        self.worker.block_completed.connect(self.flow_block_completed.emit)
        self.worker.trial_recorded.connect(self._on_trial_recorded)
        self.worker.trial_invalid.connect(self._on_trial_invalid)
        self.worker.trial_skipped.connect(self._on_trial_skipped)
        self.worker.session_completed.connect(self._on_session_completed)
        self.worker.failed.connect(self._on_session_failed)
        self.activity_screen.response_submitted.connect(self.worker.submit_response)

    # ------------------------------------------------------------ FlowHost 훅
    def flow_begin(self) -> None:
        if not self._began:
            self._began = True
            self.worker.start()

    def flow_continue_block(self) -> None:
        self.worker.continue_after_block()

    def flow_pause(self) -> None:
        self.worker.pause()

    def flow_resume(self) -> None:
        self.worker.resume()
        self.setFocus()

    def flow_skip_item(self) -> None:
        self.worker.skip_current()

    def _on_trial_recorded(self, index: int, response, tags: list) -> None:
        """Score and persist each trial as soon as it is answered (interruption keeps completed trials)."""
        question = self._ordered_questions()[index]
        story = next(story for story in self.question_bank.stories if story.story_id == question.story_id)
        score = self._score_response(question, story, response.response_text_raw, auto_submitted=response.auto_submitted)
        record = self._trial_record(index, question, response, score)
        record.tags = list(tags)
        save_trial(record, self.sessions_dir)
        self.records.append(record)
        self.score_results.append(score)
        self.flow_item_recorded.emit({
            "block": record.blockindex, "stimulus": question.question_text, "response": record.response_text_raw,
            "rt_ms": record.first_key_latency_ms, "outcome": record.status, "score": record.score, "tags": list(tags),
        })

    def _on_trial_invalid(self, index: int, phase: str, message: str) -> None:
        question = self._ordered_questions()[index]
        record = self._invalid_record(index, question, phase, message)
        save_trial(record, self.sessions_dir)
        self.records.append(record)
        self.flow_item_recorded.emit({"block": record.blockindex, "stimulus": question.question_text, "response": "",
                                      "outcome": "invalid", "invalid_reason": record.invalid_reason, "tags": []})

    def _on_trial_skipped(self, index: int) -> None:
        question = self._ordered_questions()[index]
        record = self._invalid_record(index, question, "skipped", "test mode skip")
        record.tags = ["skip"]
        save_trial(record, self.sessions_dir)
        self.records.append(record)
        self.flow_item_recorded.emit({"block": record.blockindex, "stimulus": question.question_text, "value": "skip", "tags": []})

    def _on_session_completed(self, _responses: list) -> None:
        self._completed = True
        self.activity_completed.emit(self.records)

    def stop_session(self, wait_ms: int = 3000) -> None:
        if self.worker.isRunning():
            self.worker.stop()
            self.worker.wait(wait_ms)

    def closeEvent(self, event) -> None:
        if self._integrated and not self._completed:
            self.aborted.emit("window closed before completion")
        if self.worker.isRunning():
            self.worker.stop()
            self.worker.wait(1000)
        super().closeEvent(event)

    def _on_session_failed(self, _message: str) -> None:
        self.activity_screen.show_error()

    def _ordered_questions(self) -> list[Question]:
        questions = []
        for story in self.stories_used:
            questions.extend(
                sorted(
                    (question for question in self.question_bank.questions if question.story_id == story.story_id),
                    key=lambda question: question.order_in_block,
                )
            )
        return questions

    def _trial_record(self, index: int, question: Question, response, score: ScoreResult) -> TrialRecord:
        return TrialRecord(
            userid=self.user_id,
            sessionid=self.session_id,
            dayindex=self.dayindex,
            activityid=self.activity_id,
            blockindex=index // (QUESTIONS_PER_BLOCK * self.stories_per_block) + 1,
            trialindex=index + 1,
            order_in_block=question.order_in_block,
            story_id=question.story_id,
            question_id=question.question_id,
            question_type=question.question_type,
            answer_category=question.answer_category,
            response_text_raw=score.response_text_raw,
            response_units=score.response_units,
            matched_units=score.matched_units,
            wrong_unit_types=score.wrong_unit_types,
            extra_units=score.extra_units,
            status=score.status,
            error_type=score.error_type,
            score=score.score,
            needs_review=score.needs_review,
            t0_ms=response.t0_ms,
            first_key_ms=response.first_key_ms,
            submit_ms=response.submit_ms,
            first_key_latency_ms=response.first_key_latency_ms,
            submit_latency_ms=response.submit_latency_ms,
            typing_duration_ms=response.typing_duration_ms,
            auto_cut=response.auto_submitted,
            wall_clock_iso=datetime.now().isoformat(),
            scoring_version=SCORING_VERSION,
            config_snapshot_id=config_snapshot_id(),
        )

    def _invalid_record(self, index: int, question: Question, phase: str, message: str) -> TrialRecord:
        return TrialRecord(
            userid=self.user_id,
            sessionid=self.session_id,
            dayindex=self.dayindex,
            activityid=self.activity_id,
            blockindex=index // (QUESTIONS_PER_BLOCK * self.stories_per_block) + 1,
            trialindex=index + 1,
            order_in_block=question.order_in_block,
            story_id=question.story_id,
            question_id=question.question_id,
            question_type=question.question_type,
            answer_category=question.answer_category,
            response_text_raw="",
            response_units=[],
            matched_units=[],
            wrong_unit_types=[],
            extra_units=[],
            status="invalid",
            error_type=None,
            score=0.0,
            needs_review=False,
            t0_ms=0.0,
            first_key_ms=None,
            submit_ms=0.0,
            first_key_latency_ms=None,
            submit_latency_ms=0.0,
            typing_duration_ms=None,
            wall_clock_iso=datetime.now().isoformat(),
            story_audio_ok=phase != "story",
            question_audio_ok=phase not in ("story", "question"),
            input_ok=True,
            invalid=True,
            invalid_reason=f"{phase}: {message}",
            scoring_version=SCORING_VERSION,
            config_snapshot_id=config_snapshot_id(),
        )
