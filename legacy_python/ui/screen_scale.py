"""화면별 크기 비율(config.SCREEN_SCALE): 그 화면의 글씨, 아이콘, 버튼, 카드, 여백, 간격을 같은 비율로 줄이거나 늘린다.

비율이 1.0이거나 목록에 없는 화면은 아무것도 바꾸지 않는다. 화면은 다 만든 뒤(또는 위젯을 새로 추가한 뒤)
`rescale_screen(화면, "화면 이름")`만 부르면 된다. 이미 비율을 적용한 위젯·레이아웃은 표시해 두어 다시 적용해도 두 번 줄어들지 않는다.
"""
from __future__ import annotations

import re

from PyQt5.QtWidgets import (
    QCheckBox, QComboBox, QHeaderView, QLayout, QLineEdit, QListWidget, QPlainTextEdit, QPushButton, QRadioButton, QSpinBox,
    QTableWidget, QTextEdit, QWidget,
)

from core.integration import config
from ui.typography import size_px

_DONE = "_screen_scale_done"
_PX = re.compile(r"(?<![\w.#-])(\d+(?:\.\d+)?)px")
_QT_MAX = 16777215
# app 스타일시트(typography.widget_rules)가 글자 크기를 정하는 위젯 종류 -> 역할
_RULE_ROLES = (
    (QPushButton, "button"),
    ((QLineEdit, QPlainTextEdit, QTextEdit, QSpinBox, QComboBox, QCheckBox, QRadioButton), "body"),
    ((QListWidget, QTableWidget, QHeaderView), "detail"),
)


def scale_for(key: str) -> float:
    try:
        return float(getattr(config, "SCREEN_SCALE", {}).get(key, 1.0))
    except (TypeError, ValueError):
        return 1.0


def scale_px(value: float, factor: float) -> int:
    return max(1, round(value * factor))


def scale_css(stylesheet: str, factor: float) -> str:
    """스타일시트 안의 "N px" 값(글자 크기, 여백, 모서리 둥글기 ...)을 모두 비율만큼 바꾼다."""
    return _PX.sub(lambda m: f"{scale_px(float(m.group(1)), factor)}px", stylesheet)


def _rule_role(widget: QWidget) -> tuple[str, str] | None:
    """(역할, Qt 클래스 이름). 예: QPushButton -> ("button", "QPushButton")"""
    for kinds, role in _RULE_ROLES:
        for kind in (kinds if isinstance(kinds, tuple) else (kinds,)):
            if isinstance(widget, kind):
                return role, kind.__name__
    return None


def _all_layouts(layout: QLayout):
    yield layout
    for i in range(layout.count()):
        child = layout.itemAt(i).layout()
        if child is not None:
            yield from _all_layouts(child)


def rescale_screen(root: QWidget, key: str) -> None:
    factor = scale_for(key)
    if abs(factor - 1.0) < 1e-9:
        return
    from ui.icon_badge import IconBadge
    from ui.wrap_label import WrapLabel

    widgets = [root] + root.findChildren(QWidget)
    plan = []
    for widget in widgets:  # 1단계: 바꿀 값을 먼저 모두 읽는다(부모 글꼴을 먼저 바꾸면 자식이 이어받은 값이 달라지므로)
        if widget.property(_DONE):
            continue
        sheet = widget.styleSheet()
        has_css_font = "font-size" in sheet
        role = None if has_css_font else _rule_role(widget)
        pixel = None if has_css_font or role else widget.font().pixelSize()
        plan.append((widget, sheet, role, pixel))
    for widget, sheet, role, pixel in plan:  # 2단계: 적용
        widget.setProperty(_DONE, True)
        if isinstance(widget, IconBadge):
            widget.base_diameter = scale_px(widget.base_diameter, factor)
            widget._apply_size()
            continue
        new_sheet = scale_css(sheet, factor) if sheet else ""
        if role:  # app 스타일시트가 글자 크기를 정하는 위젯: 이 위젯에만 비율을 적용한 크기를 지정한다
            role_name, cls = role
            if new_sheet and "{" not in new_sheet:
                new_sheet = f"{cls} {{ {new_sheet} }}"
            new_sheet += f" {cls} {{ font-size: {scale_px(size_px(role_name), factor)}px; }}"
        if new_sheet != sheet:
            widget.setStyleSheet(new_sheet)
        if pixel and pixel > 0:
            font = widget.font()
            font.setPixelSize(scale_px(pixel, factor))
            widget.setFont(font)
        low, high = widget.minimumSize(), widget.maximumSize()
        if low == high and low.width() > 0:
            widget.setFixedSize(scale_px(low.width(), factor), scale_px(low.height(), factor))
            continue
        if low.width() > 0:
            widget.setMinimumWidth(scale_px(low.width(), factor))
        if low.height() > 0 and not isinstance(widget, WrapLabel):  # WrapLabel의 최소 높이는 줄바꿈에 맞춰 스스로 다시 잡는다
            widget.setMinimumHeight(scale_px(low.height(), factor))
        if 0 < high.width() < _QT_MAX:
            widget.setMaximumWidth(scale_px(high.width(), factor))
        if 0 < high.height() < _QT_MAX:
            widget.setMaximumHeight(scale_px(high.height(), factor))
    for widget in widgets:  # 레이아웃의 여백과 간격
        top = widget.layout()
        if top is None:
            continue
        for layout in _all_layouts(top):
            if layout.property(_DONE):
                continue
            layout.setProperty(_DONE, True)
            left, up, right, down = layout.getContentsMargins()
            layout.setContentsMargins(*(scale_px(v, factor) if v > 0 else v for v in (left, up, right, down)))
            spacing = layout.spacing()
            layout.setSpacing(scale_px(spacing if spacing >= 0 else 6, factor))
    root.updateGeometry()
