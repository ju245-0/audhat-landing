"""줄바꿈되는 안내 글자 라벨. 가운데 정렬 레이아웃 안에서 QLabel은 줄바꿈 뒤의 높이를 제대로 잡지 못해
화면 배율(Windows 125~200%)이나 글자 크기가 클 때 마지막 줄이 잘린다. 현재 너비에서 필요한 높이를 최소 높이로 확보한다."""
from PyQt5.QtWidgets import QLabel


class WrapLabel(QLabel):
    def __init__(self, text: str = "", parent=None):
        super().__init__(text, parent)
        self.setWordWrap(True)

    def _fit_height(self) -> None:
        height = self.heightForWidth(self.width()) if self.width() > 0 else -1
        if height > 0 and height != self.minimumHeight():
            self.setMinimumHeight(height)

    def resizeEvent(self, event) -> None:  # noqa: N802
        super().resizeEvent(event)
        self._fit_height()

    def setText(self, text: str) -> None:  # noqa: N802
        super().setText(text)
        self.setMinimumHeight(0)  # 새 글자의 높이를 다시 계산한다
        self._fit_height()
        self.updateGeometry()
