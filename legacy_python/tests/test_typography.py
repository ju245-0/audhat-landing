"""글씨 크기: 같은 역할은 모든 화면에서 같은 크기이고, 값은 core/integration/config.py(UI_FONT, UI_FONT_SCALE) 한 곳에서만 온다."""
import pathlib
import re

import pytest

from PyQt5.QtWidgets import QApplication, QPushButton

from core.integration import config
from ui import typography
from ui.design_tokens import app_stylesheet, pill_button_style
from ui.flow.screens import ActivityStartScreen, BlockEndScreen, DailyEvaluationScreen, InstructionScreen, ParticipationScreen, ResultsReadyScreen
from ui.daily_flow.screen_login import LoginScreen
from ui.daily_flow.screen_today_plan import TodayPlanScreen

_APP = QApplication.instance() or QApplication([])


@pytest.fixture(autouse=True)
def _full_size_screens(monkeypatch):
    """이 파일은 역할별 글씨 크기 자체를 검사하므로 화면별 비율(SCREEN_SCALE, tests/test_screen_scale.py가 검사)은 끄고 본다."""
    monkeypatch.setattr(config, "SCREEN_SCALE", {})


ROOT = pathlib.Path(__file__).resolve().parents[1]


def _px(label):
    return label.font().pixelSize()


def test_roles_and_scale_live_in_the_config():
    assert config.UI_FONT_SCALE == 1.0 and {"title", "heading", "body", "caption", "button", "big_number", "activity_name", "instruction"} <= set(config.UI_FONT)
    assert typography.size_px("title") == config.UI_FONT["title"]


def test_scale_multiplies_every_role_at_once(monkeypatch):
    monkeypatch.setattr(config, "UI_FONT_SCALE", 1.5)
    assert typography.size_px("body") == round(config.UI_FONT["body"] * 1.5)
    screen = ActivityStartScreen()
    assert _px(screen.title_label) == round(config.UI_FONT["activity_name"] * 1.5)
    assert f"{round(config.UI_FONT['button'] * 1.5)}px" in pill_button_style("#000")


def test_the_same_role_has_the_same_size_on_every_screen():
    start, instruction, interest, evaluation, ready = ActivityStartScreen(), InstructionScreen(), ParticipationScreen(), DailyEvaluationScreen(), ResultsReadyScreen()
    login, plan = LoginScreen(), TodayPlanScreen()
    title = config.UI_FONT["title"]
    assert _px(instruction.title_label) == _px(plan.title_label) == title  # 화면 제목
    assert _px(interest.title_label) == config.UI_FONT["heading"]
    block = BlockEndScreen()
    assert _px(block.count_label) == config.UI_FONT["big_number"] and _px(start.title_label) == config.UI_FONT["activity_name"]
    assert _px(block.message_label) == _px(plan.count_label) == config.UI_FONT["body"]
    assert "font-size: %dpx" % config.UI_FONT["instruction"] in instruction.text_label.styleSheet()  # 안내문
    assert "font-size: %dpx" % config.UI_FONT["caption"] in start.counselor_link.styleSheet()  # 보조 문구
    # 모든 둥근 버튼은 같은 크기, 일반 버튼도 앱 스타일시트에서 같은 값
    pill = {b.styleSheet() for s in (start, block, interest, evaluation, ready) for b in s.findChildren(QPushButton) if "border-radius" in b.styleSheet()}
    assert len(pill) == 1 and "font-size: %dpx" % config.UI_FONT["button"] in next(iter(pill))
    assert "QPushButton { font-size: %dpx; }" % config.UI_FONT["button"] in app_stylesheet("x")


def test_no_ui_code_hardcodes_a_font_size_any_more():
    offenders = []
    for path in (ROOT / "ui").rglob("*.py"):
        if path.name == "typography.py":
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            if re.search(r"font-size:\s*\d|setPointSize\(|setPixelSize\(\s*\d", line):
                offenders.append(f"{path.relative_to(ROOT).as_posix()}:{number}")
    assert offenders == [], offenders


def test_speaker_icons_are_drawn_at_double_size_and_other_icons_are_not():
    from ui.icon_badge import IconBadge

    assert config.SPEAKER_ICON_SCALE == 2.0
    assert IconBadge("speaker", "#fff", "#000").width() == 280 and IconBadge("speaker", "#fff", "#000", diameter=80).width() == 160
    assert IconBadge("headphone", "#fff", "#000").width() == 140 and IconBadge("check", "#fff", "#000").width() == 140
    start = ActivityStartScreen()
    start.configure("recall_answer", "기억하고 답변하기", 2, 100)  # 스피커 아이콘을 쓰는 활동
    assert start.icon.width() == 280
    start.configure("dictation", "받아 말하기", 3, 100)
    assert start.icon.width() == 140


def test_voice_reaction_key_cards_show_only_while_the_dialog_plays():
    from ui.voice_reaction.voice_reaction_window import VoiceReactionWindow

    window = VoiceReactionWindow(tts=None)
    window.show()
    screen = window.problem_screen
    try:
        assert screen.f_card.isHidden() and screen.j_card.isHidden()  # 처음에는 없다
        window._on_cue_stage_started()  # 기준 목소리(cue)를 듣는 동안에도 없다
        assert screen.f_card.isHidden()
        window._on_cue_playback_done()
        assert screen.f_card.isHidden() and not screen.start_now_button.isHidden()
        window._on_beep_started()  # 대화(제시문)가 시작되면 보인다
        assert not screen.f_card.isHidden() and not screen.j_card.isHidden()
        assert screen.f_caption.text() == "목표 목소리" and screen.j_caption.text() == "비목표 목소리"  # 카드 아래 설명
        assert not screen.f_caption.isHidden() and not screen.j_caption.isHidden()
        assert screen.f_caption.minimumWidth() >= screen.f_caption.fontMetrics().horizontalAdvance("목표 목소리")  # 글씨에 맞춰 늘어남
        window.flow_pause()  # 일시정지하면 다시 숨긴다
        assert screen.f_card.isHidden() and screen.f_caption.isHidden() and screen.j_caption.isHidden()
        window._on_beep_started()
        screen.set_key_cards_visible(False)  # problem_ended와 같은 처리
        assert screen.j_card.isHidden()
    finally:
        window.close()
