from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QButtonGroup, QCheckBox, QGroupBox, QHBoxLayout, QLabel, QPushButton, QRadioButton, QVBoxLayout, QWidget

from core.daily.daily_schema import PlannedActivity
from core.daily.personalization import ActivityPlanItem
from ui.typography import css, set_font
from ui.typography import css, set_font
from ui.typography import css, set_font
from ui.screen_scale import rescale_screen
from ui.wrap_label import WrapLabel
from ui.daily_flow.bottom_nav import BottomNav
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT, pill_button_style

_ADJUSTMENT_OPTIONS = [("조금", -1), ("보통", 0), ("많이", 1)]


class TodayPlanScreen(QWidget):
    """3-2. 오늘의 활동. 추천 이유는 표시하지 않는다."""

    start_clicked = pyqtSignal(list)  # list[PlannedActivity]
    preference_start_clicked = pyqtSignal(str)  # 통합 흐름: 오늘 가장 마음에 드는 활동의 activity_id
    test_activities_chosen = pyqtSignal(list)  # 테스트 모드: 사용자가 고른 활동 id 목록(고른 순서)

    def __init__(self, parent=None):
        super().__init__(parent)
        self._plan_items: list[ActivityPlanItem] = []
        self._display_names: dict[str, str] = {}
        self._adjustment_group: QButtonGroup | None = None
        self._adjustment_delta = 0
        self._preference_mode = False
        self._chosen_activity_id: str | None = None

        self.layout_ = QVBoxLayout(self)
        self.layout_.setAlignment(Qt.AlignCenter)
        self.layout_.setSpacing(14)

        self.title_label = self._label("오늘의 활동", COLOR_TITLE_TEXT, "title", bold=True)
        self.layout_.addWidget(self.title_label)

        self.count_label = self._label("", COLOR_BODY_TEXT, "body")
        self.layout_.addWidget(self.count_label)

        self.activity_list_label = self._label("", COLOR_TITLE_TEXT, "body")
        self.layout_.addWidget(self.activity_list_label)

        self.adjustment_caption = QLabel("")
        self.adjustment_caption.setAlignment(Qt.AlignHCenter)
        self.adjustment_caption.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('caption')}")
        self.layout_.addWidget(self.adjustment_caption)

        self.adjustment_row = QHBoxLayout()
        self.layout_.addLayout(self.adjustment_row)

        self.start_button = QPushButton("시작하기")
        self.start_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.start_button.setCursor(Qt.PointingHandCursor)
        self.start_button.clicked.connect(self._on_start_clicked)
        self.layout_.addWidget(self.start_button, alignment=Qt.AlignHCenter)

        # 테스트 모드에서만 보이는 활동 선택(원하는 활동만 골라 실행). 일반 모드에서는 만들어지지 않는다.
        self.test_picker: QGroupBox | None = None
        self.test_checkboxes: dict[str, QCheckBox] = {}
        self.test_run_button: QPushButton | None = None
        self._test_order: list[str] = []

        self.bottom_nav = BottomNav()
        self.bottom_nav.set_active("today")
        self.layout_.addWidget(self.bottom_nav)
        rescale_screen(self, "today_plan")  # config.SCREEN_SCALE["today_plan"] (오늘의 활동 · 선호 선택 화면)

    def set_test_picker(self, options: list[tuple[str, str]]) -> None:
        """options: (activity_id, 표시 이름). 테스트 모드에서 원하는 활동을 골라 바로 실행하는 영역."""
        if self.test_picker is not None:
            self.layout_.removeWidget(self.test_picker)
            self.test_picker.deleteLater()
        self.test_picker = QGroupBox("테스트 모드: 원하는 활동 선택")
        box = QVBoxLayout(self.test_picker)
        self.test_checkboxes = {}
        self._test_order = []
        for activity_id, name in options:
            checkbox = QCheckBox(name)
            checkbox.toggled.connect(lambda checked, a=activity_id: self._on_test_toggled(a, checked))
            box.addWidget(checkbox)
            self.test_checkboxes[activity_id] = checkbox
        self.test_run_button = QPushButton("선택한 활동 실행 (테스트)")
        self.test_run_button.setEnabled(False)
        self.test_run_button.clicked.connect(lambda: self.test_activities_chosen.emit(list(self._test_order)))
        box.addWidget(self.test_run_button)
        self.layout_.insertWidget(self.layout_.count() - 1, self.test_picker)  # 하단 내비게이션 바로 위
        rescale_screen(self, "today_plan")

    def _on_test_toggled(self, activity_id: str, checked: bool) -> None:
        if checked and activity_id not in self._test_order:
            self._test_order.append(activity_id)
        elif not checked and activity_id in self._test_order:
            self._test_order.remove(activity_id)
        self.test_run_button.setEnabled(bool(self._test_order))

    def _label(self, text: str, color: str, role: str, bold: bool = False) -> QLabel:
        label = WrapLabel(text)
        label.setAlignment(Qt.AlignHCenter)
        set_font(label, role, bold)
        label.setStyleSheet(f"color: {color}; background: transparent;")
        label.setWordWrap(True)
        return label

    def set_plan(self, plan_items: list[ActivityPlanItem], display_names: dict[str, str]) -> None:
        self._plan_items = plan_items
        self._display_names = display_names
        self._adjustment_delta = 0

        self.count_label.setText(f"오늘은 활동 {len(plan_items)}개를 준비했어요")
        names_text = "\n".join(display_names.get(item.activity_id, item.activity_id) for item in plan_items)
        self.activity_list_label.setText(names_text)

        while self.adjustment_row.count():
            item = self.adjustment_row.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        if not plan_items:
            self.adjustment_caption.setText("")
            return

        adjustable = plan_items[0]  # 스펙: 활동 1개에 대해서만 조절 가능 (여기서는 첫 번째 활동)
        self.adjustment_caption.setText(f"{display_names.get(adjustable.activity_id, adjustable.activity_id)} 얼마나 할까요?")

        self._adjustment_group = QButtonGroup(self)
        for label, delta in _ADJUSTMENT_OPTIONS:
            radio = QRadioButton(label)
            radio.setChecked(delta == 0)
            self._adjustment_group.addButton(radio)
            radio.toggled.connect(self._make_adjustment_handler(delta))
            self.adjustment_row.addWidget(radio)
        rescale_screen(self, "today_plan")

    def _make_adjustment_handler(self, delta: int):
        def handler(checked: bool) -> None:
            if checked:
                self._adjustment_delta = delta

        return handler

    def set_preference_plan(self, activity_ids: list[str], display_names: dict[str, str], selectable_ids: list[str]) -> None:
        """오늘의 활동 이름만 보여 주고(추천 이유 없음) 가장 마음에 드는 활동 1개를 고르게 한다.
        선택지에서 제외된 활동(쏠림 방지)도 오늘 수행하지만, 이유는 말하지 않고 목록에서만 뺀다."""
        self._preference_mode = True
        self._chosen_activity_id = None
        self._plan_items = []
        self.count_label.setText(f"오늘은 활동 {len(activity_ids)}개를 준비했어요")
        self.activity_list_label.setText("\n".join(display_names.get(a, a) for a in activity_ids))
        self.adjustment_caption.setText("오늘 가장 마음에 드는 활동을 골라주세요.")
        while self.adjustment_row.count():
            item = self.adjustment_row.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        self._adjustment_group = QButtonGroup(self)
        self.preference_radios = {}
        for activity_id in selectable_ids:
            radio = QRadioButton(display_names.get(activity_id, activity_id))
            self._adjustment_group.addButton(radio)
            radio.toggled.connect(self._make_choice_handler(activity_id))
            self.adjustment_row.addWidget(radio)
            self.preference_radios[activity_id] = radio
        rescale_screen(self, "today_plan")
        self.start_button.setEnabled(False)

    def _make_choice_handler(self, activity_id: str):
        def handler(checked: bool) -> None:
            if checked:
                self._chosen_activity_id = activity_id
                self.start_button.setEnabled(True)

        return handler

    def _on_start_clicked(self) -> None:
        if self._preference_mode:
            if self._chosen_activity_id:
                self.preference_start_clicked.emit(self._chosen_activity_id)
            return
        planned = []
        for i, item in enumerate(self._plan_items):
            delta = self._adjustment_delta if i == 0 else 0
            adjusted = max(1, item.system_blocks + delta)
            planned.append(
                PlannedActivity(activity_id=item.activity_id, system_blocks=item.system_blocks, user_adjusted_blocks=adjusted)
            )
        self.start_clicked.emit(planned)
