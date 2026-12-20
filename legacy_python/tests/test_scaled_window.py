"""상담가 모드 전체 크기(config.SCREEN_SCALE["counselor"]): 창째로 같은 비율로 줄이고, 사용자 화면에는 영향이 없다."""
from PyQt5.QtCore import QRect, QSize
from PyQt5.QtTest import QTest
from PyQt5.QtWidgets import QApplication, QLabel, QPushButton, QVBoxLayout, QWidget

from core.integration import config
from ui.scaled_window import ScaledWindow, scaled
from ui.screen_scale import scale_for

_APP = QApplication.instance() or QApplication([])


class _Inner(QWidget):
    def __init__(self):
        super().__init__()
        self.clicks = 0
        self.closed = False
        layout = QVBoxLayout(self)
        self.label = QLabel("상담가")
        self.button = QPushButton("눌러보기")
        self.button.clicked.connect(lambda: setattr(self, "clicks", self.clicks + 1))
        layout.addWidget(self.label)
        layout.addWidget(self.button)
        self.resize(400, 300)

    def closeEvent(self, event) -> None:  # noqa: N802
        self.closed = True
        super().closeEvent(event)


def test_config_scales_the_counselor_and_leaves_user_screens_to_their_own_keys():
    assert config.SCREEN_SCALE["counselor"] == 0.5
    assert scale_for("counselor") == 0.5 and scale_for("interest") == 1.0  # 목록에 없는 사용자 화면은 1.0


def test_scale_of_one_returns_the_widget_itself(monkeypatch):
    monkeypatch.setattr(config, "SCREEN_SCALE", {})
    inner = _Inner()
    assert scaled(inner, "counselor") is inner
    monkeypatch.setattr(config, "SCREEN_SCALE", {"counselor": 1.0})
    assert scaled(inner, "counselor") is inner


def test_scaled_window_shows_the_whole_inner_layout_at_the_scale(monkeypatch):
    monkeypatch.setattr(config, "SCREEN_SCALE", {"counselor": 0.5})
    inner = _Inner()
    window = scaled(inner, "counselor")
    assert isinstance(window, ScaledWindow) and inner._scaled_holder is window
    window.show()
    _APP.processEvents()
    try:
        assert (window.width(), window.height()) == (200, 150)  # 창도 같은 비율로 작아진다
        assert (round(window.proxy.size().width()), round(window.proxy.size().height())) == (400, 300)  # 안쪽은 평소 크기로 레이아웃된다(글자가 잘리지 않는다)
        assert window.transform().m11() == 0.5 and window.transform().m22() == 0.5
        QTest.mouseClick(inner.button, 1)
        assert inner.clicks == 1  # 안쪽 버튼이 그대로 동작한다
    finally:
        window.close()
    assert inner.closed


def test_window_grows_when_the_inner_widget_needs_more_room(monkeypatch):
    class _Screen:
        def availableGeometry(self):
            return QRect(0, 0, 3000, 2000)

    monkeypatch.setattr(config, "SCREEN_SCALE", {"counselor": 0.5})
    monkeypatch.setattr(QApplication, "primaryScreen", staticmethod(lambda: _Screen()))
    inner = _Inner()
    window = scaled(inner, "counselor")
    window.show()
    _APP.processEvents()
    try:
        inner.label.setMinimumWidth(1600)  # 세션을 고르면 넓은 결과 화면이 열리는 것과 같다
        inner.layout().invalidate()
        QTest.qWait(50)
        assert window.width() >= 800 and round(window.proxy.size().width()) >= 1600  # 잘리지 않게 창이 넓어진다
    finally:
        window.close()


def test_counselor_entry_points_use_the_scaled_wrapper(tmp_path, monkeypatch):
    import inspect

    import counselor_main

    assert "scaled(CounselorHome()" in inspect.getsource(counselor_main.main)
    from ui.daily_flow.daily_flow_controller import DailyFlowController

    assert 'scaled(window, "counselor")' in inspect.getsource(DailyFlowController.open_counselor_window)
    assert QSize(1, 1).isValid()
