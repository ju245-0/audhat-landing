import os
from typing import Optional

from PyQt5.QtGui import QFontDatabase

from ui.typography import widget_rules

from ui.typography import widget_rules

from ui.typography import widget_rules

COLOR_BACKGROUND = "#F5F3EF"
COLOR_CARD_BACKGROUND = "#FFFFFF"
COLOR_REFERENCE_CARD_BACKGROUND = "#F1EDE5"  # "점수 아님" 참고 지표 카드 (일반 카드와 구분)

COLOR_ACCENT = "#3D8B85"
COLOR_WARNING = "#B45A3C"
COLOR_WARNING_MEDIUM = "#B0895A"

COLOR_TITLE_TEXT = "#2B2B2B"
COLOR_BODY_TEXT = "#6B6459"
COLOR_CAPTION_TEXT = "#9C9184"
COLOR_MUTED_TEXT = "#8C8477"

# 오류 유형별 색상 (전 화면 공통 범례)
ERROR_TYPE_COLORS = {
    "correct": {"bg": "#EAF3F1", "text": "#245C57"},
    "omission": {"bg": "#B0A798", "text": "#FFFFFF"},
    "insertion": {"bg": "#6E8CAE", "text": "#FFFFFF"},
    "substitution_phonetic": {"bg": "#D9A441", "text": "#2B2B2B"},
    "substitution_pronunciation_based_correct": {"bg": "#EAF3F1", "text": "#245C57"},
    "substitution_semantic": {"bg": "#8A6FB0", "text": "#FFFFFF"},
    "substitution_unrelated": {"bg": "#C77B63", "text": "#FFFFFF"},
    "transposition_adjacent": {"bg": "#E07856", "text": "#FFFFFF"},
    "transposition_non_adjacent": {"bg": "#B45A3C", "text": "#FFFFFF"},
}

ERROR_TYPE_LABELS_KO = {
    "correct": "정반응",
    "omission": "누락",
    "insertion": "추가",
    "substitution_phonetic": "발음유사",
    "substitution_pronunciation_based_correct": "발음기반정답",
    "substitution_semantic": "의미유사",
    "substitution_unrelated": "무관",
    "transposition_adjacent": "인접도치",
    "transposition_non_adjacent": "원거리도치",
}

_TITLE_FONT_FILE = os.path.join(os.path.dirname(__file__), "assets", "fonts", "GowunDodum-Regular.ttf")
_BODY_FONT_FILE = os.path.join(os.path.dirname(__file__), "assets", "fonts", "IBMPlexSansKR-Regular.ttf")
_TITLE_FALLBACK = "Malgun Gothic"
_BODY_FALLBACK = "Malgun Gothic"

_loaded_title_family: Optional[str] = None
_loaded_body_family: Optional[str] = None


def _load_family(font_path: str, fallback: str) -> str:
    if os.path.exists(font_path):
        font_id = QFontDatabase.addApplicationFont(font_path)
        families = QFontDatabase.applicationFontFamilies(font_id)
        if families:
            return families[0]
    return fallback


def load_title_font_family() -> str:
    global _loaded_title_family
    if not _loaded_title_family:
        _loaded_title_family = _load_family(_TITLE_FONT_FILE, _TITLE_FALLBACK)
    return _loaded_title_family


def load_body_font_family() -> str:
    global _loaded_body_family
    if not _loaded_body_family:
        _loaded_body_family = _load_family(_BODY_FONT_FILE, _BODY_FALLBACK)
    return _loaded_body_family


_matplotlib_configured = False


def configure_matplotlib_for_korean() -> None:
    """차트에 한글 폰트를 적용한다. QApplication이 생성된 뒤(위젯 생성 시점)에만 호출해야 한다 -
    QFontDatabase는 QApplication 이전에 호출하면 세그폴트가 난다.

    QFontDatabase.addApplicationFont()는 Qt 내부에만 폰트를 등록하고 matplotlib는 이를
    전혀 모른다(별도의 폰트 매니저를 씀). 그래서 matplotlib에는 폰트 파일을 직접
    font_manager.addfont()로 등록해야 findfont 경고 없이 실제로 적용된다.
    """
    global _matplotlib_configured
    if _matplotlib_configured:
        return
    import matplotlib
    import matplotlib.font_manager as font_manager

    if os.path.exists(_BODY_FONT_FILE):
        font_manager.fontManager.addfont(_BODY_FONT_FILE)
        family = font_manager.FontProperties(fname=_BODY_FONT_FILE).get_name()
    else:
        family = _BODY_FALLBACK

    matplotlib.rcParams["font.family"] = family
    matplotlib.rcParams["axes.unicode_minus"] = False
    _matplotlib_configured = True


def accuracy_color(accuracy: float) -> str:
    """정확도 셀 색상 규칙: 90%↑ teal, 60~90% amber, 60%↓ 경고색."""
    if accuracy >= 0.9:
        return COLOR_ACCENT
    if accuracy >= 0.6:
        return COLOR_WARNING_MEDIUM
    return COLOR_WARNING


def app_stylesheet(body_font_family: str) -> str:
    return f"""
        QWidget {{
            background-color: {COLOR_BACKGROUND};
            font-family: '{body_font_family}';
            color: {COLOR_TITLE_TEXT};
        }}
        QTableWidget {{
            background-color: {COLOR_CARD_BACKGROUND};
            gridline-color: #E5E0D8;
        }}
        QHeaderView::section {{
            background-color: {COLOR_BACKGROUND};
            color: {COLOR_BODY_TEXT};
            border: none;
            padding: 6px;
        }}
        {widget_rules()}
    """
