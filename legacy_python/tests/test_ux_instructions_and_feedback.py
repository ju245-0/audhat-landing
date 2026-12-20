"""화면 UX: 활동 화면에는 점수·정답이 없고, 블록 종료·흥미도·오늘의 평가 화면이 명세대로이며, 키보드 입력 피드백은 공통 입력 표시뿐이다."""
from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QApplication, QLabel, QPushButton

from ui.flow.screens import (
    ActivityStartScreen,
    BlockEndScreen,
    DailyEvaluationScreen,
    InstructionScreen,
    ParticipationScreen,
    ResultsReadyScreen,
    overview_text,
)
from ui.voice_reaction.problem_screen import ProblemScreen

_APP = QApplication.instance() or QApplication([])


def _texts(widget):
    return [w.text() for w in widget.findChildren(QLabel) if w.text()]


def test_voice_reaction_has_no_key_feedback_dot_of_its_own():
    screen = ProblemScreen()
    assert not hasattr(screen, "confirm_dot")  # 입력 표시는 공통 InputDot(FlowHost)이 맡는다


def test_overview_line_follows_the_spec_wording():
    assert overview_text(3, 400) == "오늘은 블록 3개 · 예상 시간 약 7분"
    assert overview_text(1, 30) == "오늘은 블록 1개 · 예상 시간 약 1분"
    assert overview_text(2, None) == "오늘은 블록 2개 · 예상 시간 약 1분"


def test_start_screen_has_icon_name_start_button_and_the_overview_below():
    screen = ActivityStartScreen()
    screen.configure("recall_answer", "기억하고 답변하기", 2, 120, show_counselor_link=False)
    assert screen.title_label.text() == "기억하고 답변하기" and screen.start_button.text() == "시작하기"
    assert screen.overview_label.text() == "오늘은 블록 2개 · 예상 시간 약 2분"
    assert screen.icon.width() >= 100  # 연한 원형 아이콘 배경
    assert screen.counselor_link.isHidden()


def test_instruction_screen_shows_title_and_the_text():
    screen = InstructionScreen()
    screen.configure("지시키 누르기", "안내 문장입니다.")
    assert "지시키 누르기" in _texts(screen) and "안내 문장입니다." in _texts(screen)


def test_block_end_screen_has_no_reward_label_only_check_count_message_and_button():
    screen = BlockEndScreen()
    screen.configure(1, 3)
    assert sorted(_texts(screen)) == sorted(["1 / 3", "블록을 마쳤어요"])
    assert [b.text() for b in screen.findChildren(QPushButton)] == ["계속하기"]


def test_participation_screen_five_faces_in_a_row_with_single_yellow_selection_and_disabled_next():
    screen = ParticipationScreen()
    screen.configure("받아 말하기")
    screen.show()
    names = [screen.faces[v].name_label.text() for v in range(1, 6)]
    assert names == ["전혀 참여하지 않았어요", "조금 참여했어요", "보통이에요", "적극적으로 참여했어요", "매우 적극적으로 참여했어요"]
    assert screen.title_label.text() == "받아 말하기 활동 참여도 평가"
    assert any(label.text() == "이번 활동에 얼마나 적극적으로 참여했나요?" for label in screen.findChildren(QLabel))
    xs = [screen.faces[v].mapTo(screen, screen.faces[v].rect().topLeft()).x() for v in range(1, 6)]
    assert xs == sorted(xs) and len(set(xs)) == 5  # 가로 배치, 왼쪽이 전혀 참여하지 않았어요
    assert not screen.next_button.isEnabled()  # 선택하기 전에는 "다음"이 비활성
    assert all(not f.selected for f in screen.faces.values())
    screen.select(2)
    assert screen.next_button.isEnabled() and [v for v, f in screen.faces.items() if f.selected] == [2]
    assert screen.faces[2].icon.bg_color.name().lower() == "#f5c84c"  # 선택한 이모티콘만 노란색
    assert screen.faces[1].icon.bg_color.name().lower() != "#f5c84c"
    screen.select(4)  # 다른 것을 누르면 선택이 옮겨 간다
    assert [v for v, f in screen.faces.items() if f.selected] == [4]
    got = []
    screen.submitted.connect(got.append)
    screen.next_button.click()
    assert got == [4]
    screen.configure("다음 활동")
    assert not screen.next_button.isEnabled()  # 다음 활동에서는 다시 비활성으로 시작
    screen.close()


def test_daily_evaluation_screen_is_a_multiline_box_with_a_submit_button():
    screen = DailyEvaluationScreen()
    assert "오늘의 활동 평가하기" in _texts(screen)
    got = []
    screen.submitted.connect(got.append)
    screen.text_edit.setPlainText("첫 줄\n둘째 줄")
    assert screen.submit_button.text() == "제출"
    screen.submit_button.click()
    assert got == ["첫 줄\n둘째 줄"]


def test_results_ready_screen_has_only_the_show_results_button():
    screen = ResultsReadyScreen()
    assert [b.text() for b in screen.findChildren(QPushButton)] == ["결과 확인하기"]
    assert not [t for t in _texts(screen) if "점" in t]
