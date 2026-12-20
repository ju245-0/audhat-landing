from typing import Callable, Optional

from ui.wrap_label import WrapLabel
from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QLabel, QPushButton, QVBoxLayout, QWidget

from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_ICON_BG_TEAL, COLOR_TITLE_TEXT, pill_button_style
from ui.icon_badge import IconBadge
from ui.typography import css, set_font


class ResultRevealScreen(QWidget):
    """3-6. 결과 공개. 활동별 카드를 한 장씩 차례로 보여 주고(활동 전체 종합 점수 없음), 활동이 자기 결과 화면(result_panel)을
    갖고 있으면 카드 아래에 그것을 보여 준다. 상담가용 세부 지표(오류유형/신뢰도 등)는 표시하지 않는다.

    gate_check()가 True(참여 평가 전)이면 어떤 setter를 불러도 카드·점수를 그리지 않는다."""

    confirmed = pyqtSignal()
    LOCKED_TEXT = "참여 평가를 마친 뒤에 결과를 볼 수 있어요"

    def __init__(self, parent=None):
        super().__init__(parent)
        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(16)

        outer.addWidget(IconBadge("check", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)

        self.summary_label = QLabel("")
        self.summary_label.setAlignment(Qt.AlignHCenter)
        set_font(self.summary_label, "heading", True)
        self.summary_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(self.summary_label)

        self.score_label = QLabel("")
        self.score_label.setAlignment(Qt.AlignHCenter)
        self.score_label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent; {css('body')}")
        outer.addWidget(self.score_label)

        self.detail_label = WrapLabel("")  # 활동별 맞은 횟수 같은 원자료 요약(사용자에게 보여줄 값만)
        self.detail_label.setAlignment(Qt.AlignHCenter)
        self.detail_label.setWordWrap(True)
        self.detail_label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent; {css('detail')}")
        outer.addWidget(self.detail_label)

        self._panel_holder = QVBoxLayout()
        outer.addLayout(self._panel_holder)

        self.next_button = QPushButton("확인")
        self.next_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.next_button.setCursor(Qt.PointingHandCursor)
        self.next_button.clicked.connect(self._on_next)
        outer.addWidget(self.next_button, alignment=Qt.AlignHCenter)

        self.gate_check: Optional[Callable[[], bool]] = None
        self.cards: list[tuple[str, str]] = []  # (활동 이름, 표시 문구) 순서대로
        self._panels: list[Optional[QWidget]] = []
        self._details: list[list[str]] = []
        self._index = 0
        self._current_panel: Optional[QWidget] = None

    @property
    def current_index(self) -> int:
        return self._index

    def _locked(self) -> bool:
        return bool(self.gate_check and self.gate_check())

    def _show_locked(self) -> None:
        self.cards, self._panels, self._details, self._index = [], [], [], 0
        self.detail_label.setText("")
        self._set_panel(None)
        self.summary_label.setText("")
        self.score_label.setText(self.LOCKED_TEXT)
        self.next_button.setText("확인")

    def set_activities(self, items: list) -> None:
        """items: (활동 이름, 표시 문구, 결과 화면 또는 None[, 설명 문장 목록])를 보여 줄 순서대로. 활동 간 종합 점수는 만들지 않는다."""
        if self._locked():
            self._show_locked()
            return
        self.cards = [(item[0], item[1]) for item in items]
        self._panels = [item[2] for item in items]
        self._details = [list(item[3]) if len(item) > 3 else [] for item in items]
        self._index = 0
        self.summary_label.setText(f"{len(items)}개의 활동을 완료했어요")
        self._render()

    def set_cards(self, cards: list) -> None:
        """활동별 결과 카드(활동 이름, 표시 문구)만 있는 경우."""
        self.set_activities([(name, text, None) for name, text in cards])

    def _render(self) -> None:
        if not self.cards:
            self.score_label.setText("")
            self.detail_label.setText("")
            self._set_panel(None)
            self.next_button.setText("확인")
            return
        name, text = self.cards[self._index]
        self.score_label.setText(f"{name}: {text}")
        self.detail_label.setText("\n".join(self._details[self._index]))
        self._set_panel(self._panels[self._index])
        self.next_button.setText("다음" if self._index < len(self.cards) - 1 else "확인")

    def _set_panel(self, panel: Optional[QWidget]) -> None:
        if self._current_panel is not None:
            self._panel_holder.removeWidget(self._current_panel)
            self._current_panel.hide()
            self._current_panel.setParent(None)
        self._current_panel = panel
        if panel is not None:
            self._panel_holder.addWidget(panel)
            panel.show()

    def _on_next(self) -> None:
        if self._locked():
            return
        if self._index < len(self.cards) - 1:
            self._index += 1
            self._render()
        else:
            self.confirmed.emit()
