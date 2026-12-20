"""창 전체를 한 비율로 줄이거나 늘려서 보여 주는 래퍼(config.SCREEN_SCALE["counselor"] 등).

화면 안의 모든 것(글씨, 표, 버튼, 그림, matplotlib 그래프, 여백, 간격)이 같은 비율로 바뀌고, 나중에 만들어지는 위젯(세션을 고를 때 열리는
활동별 결과 화면 등)도 자동으로 따라온다. 안쪽 위젯은 비율을 모른 채 평소 크기(논리 픽셀)로 레이아웃하므로 글자가 잘리거나 겹치지 않는다.
비율이 1.0(또는 목록에 없음)이면 래퍼 없이 위젯을 그대로 쓴다. 팝업 대화상자(정정 창 등)는 별도 창이라 이 비율을 받지 않는다.
"""
from __future__ import annotations

from PyQt5.QtCore import QEvent, QSize, Qt, QTimer
from PyQt5.QtGui import QPainter, QTransform
from PyQt5.QtWidgets import QApplication, QFrame, QGraphicsScene, QGraphicsView, QWidget

from ui.screen_scale import scale_for


class ScaledWindow(QGraphicsView):
    """inner 위젯을 factor배로 보여 주는 최상위 창. inner에는 아무것도 바꾸지 않는다(inner.close()는 창을 닫을 때 부른다)."""

    def __init__(self, inner: QWidget, factor: float, parent=None):
        super().__init__(parent)
        self.inner = inner
        self.factor = float(factor)
        self.setFrameShape(QFrame.NoFrame)
        self.setHorizontalScrollBarPolicy(Qt.ScrollBarAsNeeded)  # 안쪽 위젯의 최소 크기가 창보다 크면 잘리지 않고 스크롤된다
        self.setVerticalScrollBarPolicy(Qt.ScrollBarAsNeeded)
        self.setRenderHints(QPainter.Antialiasing | QPainter.TextAntialiasing | QPainter.SmoothPixmapTransform)
        self.setAlignment(Qt.AlignLeft | Qt.AlignTop)
        self.setViewportUpdateMode(QGraphicsView.FullViewportUpdate)
        self._scene = QGraphicsScene(self)
        self.setScene(self._scene)
        self.setTransform(QTransform.fromScale(self.factor, self.factor))
        self.proxy = self._scene.addWidget(inner)
        self.setWindowTitle(inner.windowTitle())
        inner_size = inner.size() if inner.size().isValid() and not inner.size().isEmpty() else inner.sizeHint()
        hint = inner.minimumSizeHint()
        self.resize(QSize(max(1, round(max(inner_size.width(), hint.width()) * self.factor)),
                          max(1, round(max(inner_size.height(), hint.height()) * self.factor))))
        self._fit()
        inner.installEventFilter(self)  # 안쪽 위젯이 더 넓어야 하게 바뀌면(세션을 고르면 결과 화면이 열리는 등) 창을 넓힌다
        inner._scaled_holder = self  # 안쪽 위젯이 살아 있는 동안 래퍼도 살려 둔다

    def _fit(self) -> None:
        hint = self.inner.minimumSizeHint()
        width = max(self.viewport().width() / self.factor, hint.width())
        height = max(self.viewport().height() / self.factor, hint.height())
        self.proxy.resize(width, height)
        self._scene.setSceneRect(0, 0, width, height)

    def eventFilter(self, obj, event) -> bool:  # noqa: N802
        if obj is self.inner and event.type() == QEvent.LayoutRequest:
            QTimer.singleShot(0, self._grow_if_needed)
        return super().eventFilter(obj, event)

    def _grow_if_needed(self) -> None:
        """안쪽 위젯의 최소 크기가 지금 창보다 크면 창을 그만큼 넓힌다(화면 크기까지). 그래도 모자라면 스크롤된다."""
        hint = self.inner.minimumSizeHint()
        need_w = round(hint.width() * self.factor)
        need_h = round(hint.height() * self.factor)
        screen = QApplication.primaryScreen()
        limit = screen.availableGeometry().size() if screen is not None else QSize(10 ** 6, 10 ** 6)
        width = max(self.width(), min(need_w, limit.width()))
        height = max(self.height(), min(need_h, limit.height()))
        if (width, height) != (self.width(), self.height()):
            self.resize(width, height)
        self._fit()

    def resizeEvent(self, event) -> None:  # noqa: N802
        super().resizeEvent(event)
        self._fit()

    def closeEvent(self, event) -> None:  # noqa: N802
        self.inner.close()
        super().closeEvent(event)


def scaled(widget: QWidget, key: str) -> QWidget:
    """config.SCREEN_SCALE[key]가 1.0이 아니면 ScaledWindow로 감싸서 돌려주고, 아니면 widget 그대로 돌려준다. 보여 줄 때는 이 반환값을 show() 한다."""
    factor = scale_for(key)
    if abs(factor - 1.0) < 1e-9:
        return widget
    return ScaledWindow(widget, factor)
