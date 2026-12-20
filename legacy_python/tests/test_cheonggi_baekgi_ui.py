import json

from PyQt5.QtCore import QPropertyAnimation
from PyQt5.QtWidgets import QApplication, QLabel, QProgressBar, QPushButton

from activities.cheonggi_baekgi import config
from activities.cheonggi_baekgi.repository import load_session, load_trials
from activities.cheonggi_baekgi.schema import TrialRecord
from activities.cheonggi_baekgi.texts import load_texts
from cheonggi_baekgi_helpers import (
    correct_presses,
    make_window,
    next_trial,
    pump,
    run_full_session,
    start_session,
)
from ui.cheonggi_baekgi.screens import ExampleAnswerScreen, ResultScreen, example_tokens

_APP = QApplication.instance() or QApplication([])


def _record(**overrides):
    values = dict(
        userid="u", sessionid="s", dayindex=1, activityid="cheonggi_baekgi", blockindex=1, trialindex=1,
        is_practice=False, item_id="i", dsl="F1,J2", condition="positive", num_actions=2, num_negations=0,
        num_positive_actions=2, num_keypresses=3, sequence_length=4, num_unique_keys=2, target_events="F␣JJ",
        target_keys="FJJ", clauses=[], response_events="F␣JJ", trial_accuracy=True,
    )
    values.update(overrides)
    return TrialRecord(**values)


def test_window_has_no_own_start_or_guide_screen_and_speaks_nothing(tmp_path):
    """시작 화면·안내문·음성은 FlowHost가 맡는다: 창은 flow_begin() 전까지 조용하고, 시작하면 곧바로 연습 trial로 간다."""
    window, ft, pb, tts = make_window(tmp_path)
    try:
        assert window.controller.state.value == "idle" and tts.spoken == []
        window.flow_begin()
        assert window.controller.state.value == "iti" and tts.spoken == []
        assert window.stack.currentWidget() is window.trial_screen
    finally:
        window.close()


def test_trial_screen_shows_only_a_static_microphone_icon(tmp_path):
    window, ft, pb, _tts = make_window(tmp_path)
    try:
        start_session(window)
        screen = window.trial_screen
        assert window.stack.currentWidget() is screen and not screen.icon.isVisibleTo(screen)  # ITI: 빈 배경
        for _ in range(30):
            ft.advance_to(ft.now + 100)
        pb.started.emit(ft.now + 10)
        assert window.stack.currentWidget() is screen and screen.icon.isVisibleTo(screen)
        for forbidden in (QLabel, QProgressBar, QPushButton, QPropertyAnimation):
            assert screen.findChildren(forbidden) == []
        visible = [c for c in screen.children() if hasattr(c, "isVisibleTo") and c.isVisibleTo(screen)]
        assert visible == [screen.icon]
    finally:
        window.close()


def test_practice_trials_never_show_the_input_or_the_target_during_the_activity(tmp_path):
    window, ft, pb, _tts = make_window(tmp_path)
    try:
        start_session(window)
        next_trial(window, ft, pb, [("F", 600), ("SPACE", 800), ("J", 1000), ("J", 1200)])
        assert window.stack.currentWidget() is not window.feedback_screen  # 활동 중에는 정답·내 입력을 보여 주지 않는다
        assert [r.is_practice for r in window.controller.records] == [True]
    finally:
        window.close()


def test_block_end_is_reported_to_the_flow_host_and_waits_for_continue(tmp_path):
    window, ft, pb, tts = make_window(tmp_path)
    ended = []
    window.flow_block_completed.connect(lambda m, n: ended.append((m, n)))
    try:
        start_session(window)
        for planned in window.plan[: 2 + config.TRIALS_PER_BLOCK]:
            next_trial(window, ft, pb, correct_presses(planned.item))
        assert ended == [(1, config.BLOCKS)]
        assert window.controller.state.value == "block_end" and tts.spoken == []  # 보상 음성은 FlowHost가 낸다
        ft.advance_to(ft.now + 60000)
        assert window.controller.state.value == "block_end"  # 계속하기 전에는 넘어가지 않는다
        window.flow_continue_block()
        assert window.controller.state.value == "iti"
    finally:
        window.close()


def test_every_finished_trial_is_reported_as_a_flow_item_except_practice(tmp_path):
    window, ft, pb, _tts = make_window(tmp_path)
    items = []
    window.flow_item_recorded.connect(items.append)
    try:
        start_session(window)
        for planned in window.plan[: 2 + 2]:
            next_trial(window, ft, pb, correct_presses(planned.item))
        assert len(items) == 2 and all(i["block"] == 1 and "stimulus" in i for i in items)
    finally:
        window.close()


def test_result_screen_shows_only_valid_main_trials_and_marks_match_trial_accuracy():
    screen = ResultScreen("결과")
    records = [
        _record(is_practice=True, response_events="X"),
        _record(trialindex=1, response_events="F␣JJ", trial_accuracy=True),
        _record(trialindex=2, response_events="F␣J", trial_accuracy=False),
        _record(trialindex=3, invalid=True, invalid_reason="audio_error", response_events="", trial_accuracy=None),
        _record(trialindex=4, dsl="~F1,J2", target_events="␣JJ", response_events="␣JJ", trial_accuracy=True),
    ]

    screen.set_records(records)

    rows = [[screen.table.item(r, c).text() for c in range(4)] for r in range(screen.table.rowCount())]
    assert rows == [["1", "F␣JJ", "F␣JJ", "○"], ["2", "F␣J", "F␣JJ", "×"], ["3", "␣JJ", "␣JJ", "○"]]
    assert screen.count_label.text() == "정답 2 / 3"
    assert [screen.table.horizontalHeaderItem(i).text() for i in range(4)] == ["번호", "입력", "정답", "정오"]


def test_example_answer_screen_shows_the_blank_instruction_slot_in_both_rows():
    screen = ExampleAnswerScreen()
    screen.set_values("FF␣␣J", "FF␣␣J", ended_with_enter=True)

    expected = ["F", "F", "SPACE", "BLANK", "SPACE", "J", "ENTER"]
    assert screen.target_row.tokens == expected
    assert screen.response_row.tokens == expected
    assert "dashed" in screen.response_row.boxes[3].styleSheet()
    assert example_tokens("FF␣␣J", with_blanks=True, ended_with_enter=False) == expected[:-1]


def test_full_session_persists_and_reports_completion_without_own_mood_or_result_screens(tmp_path):
    window, ft, pb, tts = make_window(tmp_path)
    total = config.BLOCKS * config.TRIALS_PER_BLOCK
    done = []
    window.activity_completed.connect(done.append)
    try:
        run_full_session(window, ft, pb)
        assert len(done) == 1 and tts.spoken == []
        sessions = tmp_path / "sessions"
        assert len(load_trials("S_TEST", sessions)) == 2 + total
        session = load_session("S_TEST", sessions)
        assert session.end_reason == "completed" and session.seed == 7
        assert (sessions / "S_TEST.csv").exists()
        assert not (tmp_path / "mood").exists()
    finally:
        window.close()


def test_callback_mode_does_not_call_mood_in_window_and_hands_over_records(tmp_path):
    received = []
    window, ft, pb, _tts = make_window(tmp_path, on_session_completed=received.append)
    try:
        run_full_session(window, ft, pb)

        assert len(received) == 1 and len(received[0]) == 2 + config.BLOCKS * config.TRIALS_PER_BLOCK
        assert not (tmp_path / "mood").exists()
        assert load_session("S_TEST", tmp_path / "sessions").end_reason == "completed"
    finally:
        window.close()


def test_closing_mid_session_saves_interrupted_session(tmp_path):
    window, ft, pb, _tts = make_window(tmp_path)
    start_session(window)
    next_trial(window, ft, pb, [("F", 600)])
    before = len(pb.played)
    for _ in range(100):
        if len(pb.played) > before:
            break
        ft.advance_to(ft.now + 100)  # 연습 피드백 -> ITI -> 다음 trial 재생 요청까지
    assert len(pb.played) == before + 1
    window.close()

    sessions = tmp_path / "sessions"
    trials = load_trials("S_TEST", sessions)
    assert trials[-1].invalid and trials[-1].invalid_reason == "interrupted"
    assert load_session("S_TEST", sessions).end_reason == "interrupted"


def test_closing_before_start_creates_no_session_files(tmp_path):
    window, *_ = make_window(tmp_path)
    window.close()

    assert not (tmp_path / "sessions").exists()


def test_there_is_no_click_the_window_text_and_the_keyboard_focus_goes_to_the_key_widget(tmp_path):
    window, ft, pb, tts = make_window(tmp_path)
    try:
        window.show()
        assert window.flow_focus_widget() is window.trial_screen  # FlowHost가 포커스를 여기로 준다
        texts = [w.text() for w in window.waiting_screen.findChildren(QLabel)]
        assert "".join(texts) == ""  # "창을 한 번 클릭해 주세요" 문구가 없다
        window.flow_begin()
        assert window.trial_screen.hasFocus() or window.trial_screen.isActiveWindow() is False  # 시작과 함께 포커스를 가져간다
        window.show_waiting_focus()  # 포커스를 잃으면 문구 없이 자동으로 되찾는다
        assert window._refocus_timer.isActive()
        window.show_blank()
        assert not window._refocus_timer.isActive()
    finally:
        window.close()


def test_practice_intro_sentences_are_gone_from_the_texts_file():
    texts = load_texts()
    assert "practice_notice" not in texts and "main_notice" not in texts and "waiting_focus" not in texts
