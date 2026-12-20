import os
from typing import Optional

from PyQt5.QtGui import QFontDatabase

from ui.typography import css, widget_rules

from ui.typography import css, widget_rules

from ui.typography import css, widget_rules

COLOR_BACKGROUND = "#FAF7F2"
COLOR_ACCENT_LISTEN = "#3D8B85"
COLOR_ACCENT_SPEAK = "#E07856"
COLOR_TITLE_TEXT = "#2B2B2B"
COLOR_BODY_TEXT = "#6B6459"
COLOR_CAPTION_TEXT = "#9C9184"
COLOR_WORDMARK_TEXT = "#B0A798"
COLOR_CARD_BACKGROUND = "#FFFFFF"
COLOR_ICON_BG_TEAL = "#E9F1EF"
COLOR_ICON_BG_CORAL = "#FBEBE4"

_FONT_FILE_PATH = os.path.join(os.path.dirname(__file__), "assets", "fonts", "GowunDodum-Regular.ttf")
_FALLBACK_FONT_FAMILY = "Malgun Gothic"  # Gowun Dodum 파일을 못 구했을 때만 쓰이는 대체 폰트

_loaded_font_family: Optional[str] = None


def load_app_font_family() -> str:
    """Gowun Dodum 폰트 파일을 로드해 패밀리명을 반환한다. 파일이 없으면 맑은 고딕으로 대체한다."""
    global _loaded_font_family
    if _loaded_font_family:
        return _loaded_font_family

    if os.path.exists(_FONT_FILE_PATH):
        font_id = QFontDatabase.addApplicationFont(_FONT_FILE_PATH)
        families = QFontDatabase.applicationFontFamilies(font_id)
        if families:
            _loaded_font_family = families[0]
            return _loaded_font_family

    _loaded_font_family = _FALLBACK_FONT_FAMILY
    return _loaded_font_family


def pill_button_style(background_color: str, text_color: str = "#FFFFFF") -> str:
    return f"""
        QPushButton {{
            background-color: {background_color};
            color: {text_color};
            border: none;
            border-radius: 28px;
            padding: 24px 48px;
            font-weight: bold;
            {css('button')}
        }}
        QPushButton:pressed {{
            background-color: {background_color};
        }}
    """


def app_stylesheet(font_family: str) -> str:
    return f"""
        QWidget {{
            background-color: {COLOR_BACKGROUND};
            font-family: '{font_family}';
        }}
        {widget_rules()}
    """
