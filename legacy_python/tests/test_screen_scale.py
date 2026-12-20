"""화면별 크기 비율(config.SCREEN_SCALE): 지정한 화면만 글씨·아이콘·버튼·여백·간격이 같은 비율로 바뀌고 나머지는 그대로다."""
import pytest
from PyQt5.QtWidgets import QApplication, QPushButton

from core.integration import config
from ui.daily_flow.screen_login import LoginScreen
from ui.daily_flow.screen_today_plan import TodayPlanScreen
from ui.flow.screens import ActivityStartScreen, BlockEndScreen, ParticipationScreen
from ui.screen_scale import rescale_screen, scale_css, scale_for

_APP = QApplication.instance() or QApplication([])
FOUR = {"login": 0.5, "today_plan": 0.5, "activity_start": 0.5, "block_end": 0.5}


def test_config_defaults_halve_the_four_screens_and_leave_the_rest_alone():
    assert config.HIGH_DPI_SCALING is True
    assert {k: config.SCREEN_SCALE[k] for k in FOUR} == FOUR
    assert scale_for("interest") == 1.0 and scale_for("anything_not_listed") == 1.0


def test_css_pixel_values_are_scaled_together():
    assert scale_css("padding: 24px 48px; border-radius: 28px; font-size: 24px; color: #123456;", 0.5) ==         "padding: 12px 24px; border-radius: 14px; font-size: 12px; color: #123456;"


def test_activity_start_screen_shrinks_icon_text_button_and_spacing(monkeypatch):
    monkeypatch.setattr(config, "SCREEN_SCALE", {"activity_start": 0.5})
    screen = ActivityStartScreen()
    screen.configure("dictation", "받아 말하기", 3, 100)
    assert screen.icon.width() == 70  # 140 x 0.5
    screen.configure("recall_answer", "기억하고 답변하기", 2, 100)
    assert screen.icon.width() == 140  # 스피커 모양은 기존처럼 2배(280) x 0.5
    assert screen.title_label.font().pixelSize() == round(config.UI_FONT["activity_name"] * 0.5)
    sheet = screen.start_button.styleSheet()
    assert "padding: 12px 24px" in sheet and f"font-size: {round(config.UI_FONT['button'] * 0.5)}px" in sheet
    assert screen.content_layout.spacing() == 10  # 20 x 0.5


def test_rescaling_twice_does_not_shrink_again(monkeypatch):
    monkeypatch.setattr(config, "SCREEN_SCALE", {"block_end": 0.5})
    screen = BlockEndScreen()
    before = (screen.count_label.font().pixelSize(), screen.continue_button.styleSheet(), screen.content_layout.spacing())
    rescale_screen(screen, "block_end")
    assert (screen.count_label.font().pixelSize(), screen.continue_button.styleSheet(), screen.content_layout.spacing()) == before
    assert before[0] == round(config.UI_FONT["big_number"] * 0.5)


def test_login_and_today_plan_scale_including_widgets_added_later(monkeypatch):
    monkeypatch.setattr(config, "SCREEN_SCALE", {"login": 0.5, "today_plan": 0.5})
    login = LoginScreen()
    assert login.existing_button.styleSheet().count("padding: 12px 24px") == 1
    assert login.id_combo.width() == 130 or login.id_combo.minimumWidth() == 130 or login.id_combo.maximumWidth() == 130  # 고정 폭 260 x 0.5
    plan = TodayPlanScreen()
    plan.set_preference_plan(["a", "b"], {"a": "가", "b": "나"}, ["a", "b"])
    radio_sheet = plan.preference_radios["a"].styleSheet()
    assert f"font-size: {round(config.UI_FONT['body'] * 0.5)}px" in radio_sheet  # 나중에 만든 라디오 버튼도 줄어든다
    assert plan.title_label.font().pixelSize() == round(config.UI_FONT["title"] * 0.5)


def test_screens_not_in_the_list_keep_their_current_size(monkeypatch):
    monkeypatch.setattr(config, "SCREEN_SCALE", FOUR)
    interest = ParticipationScreen()
    assert interest.title_label.font().pixelSize() == config.UI_FONT["heading"]
    assert interest.next_button.styleSheet().count("padding: 24px 48px") == 1
    monkeypatch.setattr(config, "SCREEN_SCALE", {})
    start = ActivityStartScreen()
    assert start.icon.width() == 140 and start.title_label.font().pixelSize() == config.UI_FONT["activity_name"]


@pytest.mark.parametrize("factor", [0.5, 1.5])
def test_scaled_screens_are_not_clipped_at_their_minimum_size(monkeypatch, factor):
    monkeypatch.setattr(config, "SCREEN_SCALE", {"login": factor, "activity_start": factor, "block_end": factor})
    for screen in (LoginScreen(), ActivityStartScreen(), BlockEndScreen()):
        screen.resize(480, 760)
        screen.show()
        _APP.processEvents()
        hint = screen.minimumSizeHint()
        assert hint.width() <= 480 * max(1.0, factor) and hint.height() <= 760 * max(1.0, factor)
        for button in screen.findChildren(QPushButton):
            if button.isVisible():
                assert button.width() >= button.sizeHint().width() - 2
        screen.close()
