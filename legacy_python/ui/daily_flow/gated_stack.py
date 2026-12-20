from typing import Callable

from PyQt5.QtWidgets import QStackedWidget, QWidget


class GatedStack(QStackedWidget):
    """보호된 화면(결과, 홈, 내 기록)으로의 전환을 잠긴 동안 코드 수준에서 거부한다.

    setCurrentWidget/setCurrentIndex를 직접 부르는 경우도 막는다. 거부된 시도는 on_blocked(이름)로 알린다."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self._protected: set[QWidget] = set()
        self.is_locked: Callable[[], bool] = lambda: False
        self.on_blocked: Callable[[str], None] = lambda name: None

    def protect(self, *widgets: QWidget) -> None:
        self._protected.update(widgets)

    def _blocked(self, widget: QWidget | None) -> bool:
        if widget is not None and widget in self._protected and self.is_locked():
            self.on_blocked(type(widget).__name__)
            return True
        return False

    def setCurrentWidget(self, widget: QWidget) -> None:  # noqa: N802 (Qt 이름)
        if self._blocked(widget):
            return
        super().setCurrentWidget(widget)

    def setCurrentIndex(self, index: int) -> None:  # noqa: N802
        if self._blocked(self.widget(index)):
            return
        super().setCurrentIndex(index)
