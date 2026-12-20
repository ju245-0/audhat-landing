import pytest
from PyQt5.QtCore import QCoreApplication
from PyQt5.QtWidgets import QApplication, QLabel

from activities.recall_answer.input_capture import CapturedResponse
from activities.recall_answer.question_bank import load_question_bank
from ui.recall_answer.screens import RecallAnswerScreen
from ui.recall_answer.session_worker import RecallAnswerSessionWorker

_APP = QApplication.instance() or QApplication([])


class FakeClock:
    def __init__(self, seconds=0.0):
        self.seconds = seconds

    def __call__(self):
        return self.seconds


def test_playback_screen_contains_only_static_audio_icon():
    screen = RecallAnswerScreen()
    screen.show()
    screen.show_content_playback()
    QCoreApplication.processEvents()

    assert screen.stack.currentWidget() is screen.playback_page
    assert screen.playback_page.findChildren(QLabel) == []
    assert screen.audio_icon.isVisible()
    assert screen.answer_input.isEnabled() is False
    screen.close()


def test_answer_screen_shows_input_and_playbar_then_reuses_input():
    clock = FakeClock(10.0)
    screen = RecallAnswerScreen(clock=clock)
    screen.show()

    screen.begin_answer_window(10000)
    assert screen.stack.currentWidget() is screen.answer_page
    assert screen.answer_input.isEnabled()
    assert screen.playbar.isVisible()
    assert screen.playbar.isTextVisible() is False
    assert screen.playbar.value() == 1000
    clock.seconds = 15.0
    screen._update_playbar()
    assert screen.playbar.value() == 500

    clock.seconds = 10.0
    screen.answer_input.setText("답")
    screen.answer_input._submit_manually()
    QCoreApplication.processEvents()
    assert not screen.answer_input.isEnabled()

    clock.seconds = 11.0
    screen.begin_answer_window(11000)
    assert screen.answer_input.isEnabled()
    assert screen.answer_input.text() == ""

    screen.close()




class FakeAudioSequence:
    def __init__(self):
        self.calls = []
        self.question_index = 0

    def play_story(self, story):
        self.calls.append(("story", story.story_id))

    def wait_story_question_gap(self):
        self.calls.append("silent_gap")

    def play_next_question(self):
        self.calls.append("next_question")

    def play_question(self, question):
        self.calls.append(("question", question.question_id))
        self.question_index += 1
        return 20.0 + self.question_index


def _worker(audio, **kwargs):
    worker = RecallAnswerSessionWorker(load_question_bank(), audio, **kwargs)
    worker.block_completed.connect(lambda _m, _n: worker.continue_after_block())  # 블록 종료 화면의 계속하기를 대신 누른다
    return worker


def _answer(worker, t0_ms):
    worker.submit_response(CapturedResponse("raw", t0_ms, None, t0_ms + 500, None, 500, None, True))


def test_session_worker_runs_five_blocks_and_collects_ten_responses():
    audio = FakeAudioSequence()
    worker = _worker(audio, blocks=5)
    t0_values, completed, failures, blocks = [], [], [], []

    def submit_at_window(t0_ms):
        t0_values.append(t0_ms)
        _answer(worker, t0_ms)

    worker.answer_window_started.connect(submit_at_window)
    worker.session_completed.connect(completed.append)
    worker.failed.connect(failures.append)
    worker.block_completed.connect(lambda m, n: blocks.append((m, n)))
    worker.run()

    assert failures == []
    assert len(completed) == 1 and len(completed[0]) == 10
    assert t0_values == [21_000 + index * 1_000 for index in range(10)]
    assert blocks == [(i, 5) for i in range(1, 6)]  # 블록마다(마지막 블록 포함) 블록 종료를 알린다
    assert audio.calls[0] == ("story", "S01")  # 안내문은 FlowHost가 읽는다: 활동 안에서는 바로 지문
    assert audio.calls.count("next_question") == 5
    assert audio.calls.count("silent_gap") == 5
    assert sum(1 for call in audio.calls if isinstance(call, tuple) and call[0] == "story") == 5
    assert sum(1 for call in audio.calls if isinstance(call, tuple) and call[0] == "question") == 10


def test_session_worker_reports_missing_audio_provider_failure():
    class FailingAudio(FakeAudioSequence):
        def play_story(self, _story):
            raise FileNotFoundError("missing local story audio")

    worker = _worker(FailingAudio(), blocks=5)
    failures, invalid, completed = [], [], []
    worker.failed.connect(failures.append)
    worker.trial_invalid.connect(lambda index, phase, message: invalid.append((index, phase, message)))
    worker.session_completed.connect(completed.append)

    worker.run()

    # 오디오 오류는 세션 실패가 아니라 해당 블록의 문항을 invalid로 남기고 다음 블록으로 넘어간다.
    assert failures == []
    assert invalid == [(i, "story", "missing local story audio") for i in range(10)]
    assert completed == [[]]


def test_session_worker_question_audio_error_invalidates_rest_of_block_only():
    class QuestionFails(FakeAudioSequence):
        def play_question(self, question):
            if question.question_id == "S01Q1":
                raise OSError("question audio broken")
            return super().play_question(question)

    worker = _worker(QuestionFails(), blocks=5)
    invalid, recorded = [], []
    worker.trial_invalid.connect(lambda index, phase, message: invalid.append((index, phase)))
    worker.trial_recorded.connect(lambda index, _response, _tags: recorded.append(index))
    worker.answer_window_started.connect(lambda t0: _answer(worker, t0))

    worker.run()

    assert invalid == [(0, "question")]  # 질문 오디오가 깨진 그 문항만 invalid
    assert recorded == list(range(1, 10))


def test_default_config_runs_two_blocks_and_four_questions():
    audio = FakeAudioSequence()
    worker = _worker(audio, blocks=2)
    recorded = []
    worker.trial_recorded.connect(lambda index, _response, _tags: recorded.append(index))
    worker.answer_window_started.connect(lambda t0: _answer(worker, t0))

    worker.run()

    assert recorded == [0, 1, 2, 3]


def test_problems_per_block_plays_that_many_stories_before_each_block_end():
    audio = FakeAudioSequence()
    worker = _worker(audio, blocks=2, stories_per_block=2)
    recorded, blocks = [], []
    worker.trial_recorded.connect(lambda index, _response, _tags: recorded.append(index))
    worker.block_completed.connect(lambda m, n: blocks.append((m, n, len(recorded))))
    worker.answer_window_started.connect(lambda t0: _answer(worker, t0))

    worker.run()

    assert recorded == list(range(8))  # 지문 4개 x 질문 2개
    assert blocks == [(1, 2, 4), (2, 2, 8)]  # 블록마다 지문 2개(질문 4개) 뒤에 블록 종료
    assert [c[1] for c in audio.calls if isinstance(c, tuple) and c[0] == "story"] == ["S01", "S02", "S03", "S04"]


def test_pause_during_a_question_discards_it_and_replays_it_with_the_restart_tag_after_resume():
    audio = FakeAudioSequence()
    worker = _worker(audio, blocks=1)
    recorded, cancelled = [], []
    worker.trial_recorded.connect(lambda index, _response, tags: recorded.append((index, tags)))
    worker.answer_window_cancelled.connect(lambda: cancelled.append(1))
    state = {"first": True}

    def on_window(t0):
        if state["first"]:
            state["first"] = False
            worker.pause()  # 첫 질문의 답 입력 중에 일시정지
            worker.resume()  # 곧바로 이어하기(대기는 즉시 풀린다)
            return
        _answer(worker, t0)

    worker.answer_window_started.connect(on_window)
    worker.run()

    assert cancelled == [1]
    assert recorded == [(0, ["재시작"]), (1, [])]  # 처음 질문은 다시 재생되고 "재시작" 태그가 남는다
    assert sum(1 for c in audio.calls if c == ("question", "S01Q1")) == 2


def test_skip_records_the_question_as_skipped_and_goes_on():
    worker = _worker(FakeAudioSequence(), blocks=1)
    skipped, recorded = [], []
    worker.trial_skipped.connect(skipped.append)
    worker.trial_recorded.connect(lambda index, _response, _tags: recorded.append(index))
    state = {"n": 0}

    def on_window(t0):
        state["n"] += 1
        if state["n"] == 1:
            worker.skip_current()
        else:
            _answer(worker, t0)

    worker.answer_window_started.connect(on_window)
    worker.run()

    assert skipped == [0] and recorded == [1]
