"""글씨 크기 공통 모듈: 코드에서는 숫자 대신 역할 이름(title, body, caption ...)만 쓴다.

크기는 core/integration/config.py의 UI_FONT(역할별 px)와 UI_FONT_SCALE(전체 배율)에서만 온다. 호출할 때마다 config를 읽으므로
값을 바꾸면 다음에 만드는 화면부터 바로 반영된다.
"""
from __future__ import annotations

from PyQt5.QtGui import QFont, QGuiApplication

from core.integration import config


def size_px(role: str) -> int:
    return max(1, round(config.UI_FONT[role] * config.UI_FONT_SCALE))


def css(role: str, bold: bool = False) -> str:
    """스타일시트에 넣는 글자 크기 조각. 예: f"color: red; {css('caption')}" """
    return f"font-size: {size_px(role)}px;" + (" font-weight: bold;" if bold else "")


def font_for(role: str, bold: bool = False, base: QFont | None = None) -> QFont:
    font = QFont(base) if base is not None else QFont()
    font.setPixelSize(size_px(role))
    font.setBold(bold)
    return font


def set_font(widget, role: str, bold: bool = False) -> None:
    widget.setFont(font_for(role, bold, widget.font()))


def widget_rules() -> str:
    """스타일시트가 없는 일반 위젯(버튼, 입력칸, 목록 ...)의 기본 크기. 라벨은 건드리지 않는다(라벨은 역할 크기를 직접 지정한다)."""
    return f"""
        QPushButton {{ font-size: {size_px('button')}px; }}
        QLineEdit, QPlainTextEdit, QTextEdit, QSpinBox, QComboBox, QCheckBox, QRadioButton {{ font-size: {size_px('body')}px; }}
        QListWidget, QTableWidget, QHeaderView {{ font-size: {size_px('detail')}px; }}
    """


def enable_high_dpi() -> None:
    """윈도우 화면 배율을 앱에 반영한다(QApplication을 만들기 전에 불러야 한다). config.HIGH_DPI_SCALING이 False면 아무것도 하지 않는다.
    배율이 150%처럼 정수가 아니어도 그대로 따르도록 PassThrough 정책을 쓴다(Qt 5.14 이상)."""
    if not getattr(config, "HIGH_DPI_SCALING", True):
        return
    from PyQt5.QtCore import QCoreApplication, Qt

    QCoreApplication.setAttribute(Qt.AA_EnableHighDpiScaling, True)
    QCoreApplication.setAttribute(Qt.AA_UseHighDpiPixmaps, True)
    policy = getattr(Qt, "HighDpiScaleFactorRoundingPolicy", None)
    if policy is not None and hasattr(QGuiApplication, "setHighDpiScaleFactorRoundingPolicy"):
        QGuiApplication.setHighDpiScaleFactorRoundingPolicy(policy.PassThrough)


def apply_app_default_font(app) -> None:
    """QApplication 기본 글꼴 크기를 body 역할로 맞춘다(스타일시트가 닿지 않는 위젯 대비)."""
    font = QFont(app.font())
    font.setPixelSize(size_px("body"))
    app.setFont(font)
