from datetime import date
from typing import Callable, Optional

from ui.wrap_label import WrapLabel
from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from core.daily.daily_aggregates import current_streak_days, this_week_participation, todays_summary
from ui.daily_flow.bottom_nav import BottomNav
from ui.typography import css, set_font
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_CAPTION_TEXT, COLOR_CARD_BACKGROUND, COLOR_TITLE_TEXT

_WEEKDAY_LABELS_KO = ["월", "화", "수", "목", "금", "토", "일"]


class HomeScreen(QWidget):
    """3-7. 홈(대시보드). 정확도 추이는 여기 표시하지 않는다 - 내 기록에서만."""

    switch_user_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.user_id: str | None = None
        self.today: Callable[[], date] = date.today  # 컨트롤러가 자기 날짜 공급자로 바꿔 끼운다
        self.hidden_date: Optional[Callable[[], Optional[str]]] = None  # 참여 평가 대기 중인 세션의 날짜(그 날짜 자료만 가린다)
        self.notice_check: Optional[Callable[[], bool]] = None  # True면 미평가 세션 안내를 보여 준다

        outer = QVBoxLayout(self)
        outer.setContentsMargins(24, 24, 24, 12)
        outer.setSpacing(16)

        title = QLabel("홈")
        set_font(title, "title", True)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)

        self.unrated_label = WrapLabel("아직 결과를 확인하지 않은 활동 기록이 있어요. 오늘의 활동을 마치고 \"결과 확인하기\"를 누르면 볼 수 있어요.")
        self.unrated_label.setWordWrap(True)
        self.unrated_label.setStyleSheet(f"color: {COLOR_ACCENT_LISTEN}; background: transparent; {css('body', True)}")
        self.unrated_label.setVisible(False)
        outer.addWidget(self.unrated_label)

        self.today_card = QWidget()
        self.today_card.setStyleSheet(f"background-color: {COLOR_CARD_BACKGROUND}; border-radius: 12px;")
        today_layout = QVBoxLayout(self.today_card)
        self.today_label = QLabel("")
        self.today_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent; {css('body', True)}")
        self.today_score_label = QLabel("")
        self.today_score_label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        today_layout.addWidget(self.today_label)
        today_layout.addWidget(self.today_score_label)
        outer.addWidget(self.today_card)

        self.streak_label = QLabel("")
        self.streak_label.setStyleSheet(f"color: {COLOR_ACCENT_LISTEN}; background: transparent; {css('body', True)}")
        outer.addWidget(self.streak_label)

        week_label = QLabel("이번 주 참여")
        week_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('caption')}")
        outer.addWidget(week_label)

        self.week_row = QHBoxLayout()
        outer.addLayout(self.week_row)

        outer.addStretch(1)

        self.switch_user_button = QPushButton("다른 ID로 시작하기")
        self.switch_user_button.setFlat(True)
        self.switch_user_button.setCursor(Qt.PointingHandCursor)
        self.switch_user_button.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; border: none; {css('caption')}")
        self.switch_user_button.clicked.connect(self.switch_user_clicked.emit)
        outer.addWidget(self.switch_user_button, alignment=Qt.AlignHCenter)

        self.bottom_nav = BottomNav()
        self.bottom_nav.set_active("home")
        outer.addWidget(self.bottom_nav)

        self.refresh()

    def set_user(self, user_id: str) -> None:
        self.user_id = user_id
        self.refresh()

    def refresh(self) -> None:
        if not self.user_id:
            return

        self.unrated_label.setVisible(bool(self.notice_check and self.notice_check()))
        hidden = self.hidden_date() if self.hidden_date else None
        today_hidden = hidden is not None and hidden == self.today().isoformat()
        summary = None if today_hidden else todays_summary(self.user_id)
        if today_hidden:
            self.today_label.setText("오늘의 기록은 결과를 확인한 뒤에 볼 수 있어요")
            self.today_score_label.setText("")
        elif summary:
            self.today_label.setText(f"오늘의 기록: 완료 활동 {summary['completed_activity_count']}개")
            if summary.get("activity_results"):
                # 활동별로 따로 보여준다(활동 간 합산·평균 없음)
                self.today_score_label.setText("\n".join(
                    f"{r['display_name']} {r['display_percent']}%" if r.get("display_percent") is not None
                    else f"{r['display_name']} {r['allocation_score']:.0f}%" if r.get("allocation_score") is not None
                    else f"{r['display_name']} 완료"
                    for r in summary["activity_results"]
                ))
            else:
                self.today_score_label.setText(f"오늘의 결과: {summary['overall_score_percent']:.0f}점")
        else:
            self.today_label.setText("아직 오늘 활동을 하지 않았어요")
            self.today_score_label.setText("")

        streak = current_streak_days(self.user_id)
        self.streak_label.setText(f"연속 참여 {streak}일째")

        while self.week_row.count():
            item = self.week_row.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        participation = this_week_participation(self.user_id)
        for label, participated in zip(_WEEKDAY_LABELS_KO, participation):
            col = QVBoxLayout()
            dot = QLabel("●" if participated else "○")
            dot.setAlignment(Qt.AlignHCenter)
            dot.setStyleSheet(f"color: {COLOR_ACCENT_LISTEN if participated else COLOR_CAPTION_TEXT}; background: transparent;")
            day_label = QLabel(label)
            day_label.setAlignment(Qt.AlignHCenter)
            day_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('small')}")
            col.addWidget(dot)
            col.addWidget(day_label)
            self.week_row.addLayout(col)
