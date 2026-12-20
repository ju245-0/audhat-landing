from datetime import date

from PyQt5.QtCore import Qt
from PyQt5.QtGui import QPainter
from PyQt5.QtPrintSupport import QPrinter
from PyQt5.QtWidgets import (
    QButtonGroup,
    QComboBox,
    QFileDialog,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QStackedWidget,
    QVBoxLayout,
    QWidget,
)

from core.integration.overall import build_overall
from core.scoring.dev_check import is_dev_mode
from core.integration.test_mode import BANNER_TEXT, record_label
from core.integration.report import ReportContext, ReportService
from ui.counselor import labels
from ui.counselor.screen_block_performance import BlockPerformanceScreen
from ui.counselor.screen_characteristics_summary import CharacteristicsSummaryScreen
from ui.counselor.screen_data_quality import DataQualityScreen
from ui.counselor.screen_generic import GenericAnalysisScreen, GenericDetailScreen, GenericTrialDetailScreen
from ui.counselor.screen_notes import NotesScreen
from ui.counselor.screen_overall import OverallScreen
from ui.counselor.screen_weights import WeightsScreen
from ui.counselor.screen_raw_transcript import RawDataScreen
from ui.counselor.screen_scoring import ScoringScreen
from ui.counselor.screen_session_overview import SessionOverviewScreen
from ui.counselor.screen_trend import TrendScreen
from ui.counselor.screen_trial_list import TrialListScreen
from ui.counselor.sidebar import CounselorSidebar
from ui.counselor_design_tokens import COLOR_ACCENT, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT, app_stylesheet, load_body_font_family

_TAB_STYLE = f"""
    QPushButton {{ border-radius: 14px; padding: 6px 14px; background: #EFEAE2; color: {COLOR_CAPTION_TEXT}; }}
    QPushButton:checked {{ background: {COLOR_ACCENT}; color: white; }}
    QPushButton:disabled {{ color: #C7C0B4; }}
"""


OVERALL_TAB_ID = "__overall__"
WEIGHTS_TAB_ID = "__weights__"  # [v2] 가중치 현황(요소별로 연결된 모든 지표·오류 유형과 가중치)
WEIGHTS_TAB_NAME = "가중치 현황"
OVERALL_TAB_NAME = "전체"


class CounselorMainWindow(QWidget):
    """상담가 모드 창. 좌측 고정 사이드바 + 우측 콘텐츠(QStackedWidget).

    활동 pill 탭(레지스트리 기반)과 세션 선택기를 바꾸면 모든 화면이 해당 활동의 ReportAdapter로 다시 바인딩된다.
    활동 이름을 코드에 하드코딩하지 않는다.
    """

    def __init__(self, user_id: str, session_id: str | None = None, service: ReportService | None = None,
                 activity_id: str | None = None, parent=None, daily_dir=None, today: str | None = None,
                 test_mode: bool = False):
        super().__init__(parent)
        if service is None:
            from core.integration.bootstrap import build_report_service

            service = build_report_service()
        self.service = service
        self.user_id = user_id
        self.session_id = session_id
        self.activity_id: str | None = None
        self.ctx: ReportContext | None = None
        self.screens: list[QWidget] = []
        self.daily_dir = daily_dir
        self.test_mode = test_mode
        self.today = today or date.today().isoformat()
        self.preferred_sessions: dict[str, str] = {}  # 활동 -> 열 세션(하루 세션을 고른 상담가 화면이 정해 준다). 없으면 가장 최근 세션

        self.setStyleSheet(app_stylesheet(load_body_font_family()))
        self.setWindowTitle("AUDHAT - 상담가 모드")
        self.resize(1200, 800)

        root = QHBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)
        self.sidebar = CounselorSidebar()
        root.addWidget(self.sidebar)

        right = QVBoxLayout()
        right.setContentsMargins(24, 20, 24, 20)
        root.addLayout(right, stretch=1)

        self.info_label = QLabel("")
        self.info_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; font-weight: bold;")
        self.test_banner = QLabel(BANNER_TEXT)
        self.test_banner.setAlignment(Qt.AlignCenter)
        self.test_banner.setStyleSheet("background: #B45A3C; color: white; font-weight: bold; padding: 4px;")
        self.test_banner.setVisible(test_mode)  # 테스트 모드에서만 모든 화면 상단에 띠를 보인다
        right.addWidget(self.test_banner)
        right.addLayout(self._build_top_bar())
        right.addLayout(self._build_tabs_row())

        self.stack = QStackedWidget()
        right.addWidget(self.stack, stretch=1)
        self.sidebar.navigate.connect(self.stack.setCurrentIndex)

        self._tabs = self.service.tabs(user_id)
        self._build_tab_buttons()
        self._select_initial(session_id, activity_id)

    # ------------------------------------------------------------ 상단 영역
    def _build_top_bar(self) -> QVBoxLayout:
        container = QVBoxLayout()
        row = QHBoxLayout()
        row.addWidget(self.info_label)
        row.addStretch(1)
        save_button = QPushButton("리포트 저장 (PDF)")
        save_button.setStyleSheet(f"background-color: {COLOR_ACCENT}; color: white; border-radius: 8px; padding: 8px 16px;")
        save_button.clicked.connect(self._on_save_report_clicked)
        row.addWidget(save_button)
        self.dev_check_button = QPushButton("기록 저장(검증)")  # 개발 모드(--dev / AUDHAT_DEV=1)에서만 보인다
        self.dev_check_button.clicked.connect(self._open_dev_check)
        self.dev_check_button.setVisible(is_dev_mode())
        row.addWidget(self.dev_check_button)
        container.addLayout(row)
        return container

    def _build_tabs_row(self) -> QVBoxLayout:
        container = QVBoxLayout()
        self.tabs_row = QHBoxLayout()
        container.addLayout(self.tabs_row)
        session_row = QHBoxLayout()
        self.subtitle_label = QLabel("")
        self.subtitle_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT};")
        session_row.addWidget(self.subtitle_label)
        session_row.addStretch(1)
        session_row.addWidget(QLabel("세션"))
        self.session_selector = QComboBox()
        self.session_selector.currentIndexChanged.connect(self._on_session_changed)
        session_row.addWidget(self.session_selector)
        container.addLayout(session_row)
        return container

    def _build_tab_buttons(self) -> None:
        self.tab_group = QButtonGroup(self)
        self.tab_group.setExclusive(True)
        self.tab_buttons: dict[str, QPushButton] = {}
        overall = QPushButton(OVERALL_TAB_NAME)  # 활동 탭 맨 앞
        overall.setCheckable(True)
        overall.setStyleSheet(_TAB_STYLE)
        overall.clicked.connect(lambda _checked: self.select_activity(OVERALL_TAB_ID))
        self.tab_group.addButton(overall)
        self.tabs_row.addWidget(overall)
        self.tab_buttons[OVERALL_TAB_ID] = overall
        weights = QPushButton(WEIGHTS_TAB_NAME)
        weights.setCheckable(True)
        weights.setStyleSheet(_TAB_STYLE)
        weights.clicked.connect(lambda _checked: self.select_activity(WEIGHTS_TAB_ID))
        self.tab_group.addButton(weights)
        self.tabs_row.addWidget(weights)
        self.tab_buttons[WEIGHTS_TAB_ID] = weights
        for tab in self._tabs:
            text = tab.display_name + (labels.COMING_SOON_SUFFIX if tab.coming_soon else "")
            button = QPushButton(text)
            button.setCheckable(True)
            button.setEnabled(tab.enabled)  # 기록이 없어도 탭은 열린다(안에서 "기록 없음"). 어댑터가 없는 활동만 "준비 중"
            button.setStyleSheet(_TAB_STYLE)
            button.clicked.connect(lambda _checked, a=tab.activity_id: self.select_activity(a))
            self.tab_group.addButton(button)
            self.tabs_row.addWidget(button)
            self.tab_buttons[tab.activity_id] = button
        self.tabs_row.addStretch(1)

    # ------------------------------------------------------------ 선택/바인딩
    def _select_initial(self, session_id: str | None, activity_id: str | None) -> None:
        enabled = [t for t in self._tabs if t.enabled and t.has_data]  # 처음 열 때는 기록이 있는 활동을 먼저 보여 준다
        target_activity = activity_id
        if session_id and not target_activity:
            for tab in enabled:
                if any(c.session_id == session_id for c in self.service.sessions(self.user_id, tab.activity_id)):
                    target_activity = tab.activity_id
                    break
        if target_activity is None and enabled:
            target_activity = enabled[0].activity_id
        if target_activity is None:
            self._show_empty()
            self.tab_buttons[OVERALL_TAB_ID].setChecked(True)
            return
        self.select_activity(target_activity, session_id)

    def _show_empty(self, activity_id: str | None = None) -> None:
        """기록이 없는 활동의 탭: 탭은 열리고 안에서 "기록 없음"을 보여 준다."""
        self._clear_stack()
        self.ctx = None
        self.sidebar.setEnabled(False)
        self.session_selector.setEnabled(False)
        tab = next((t for t in self._tabs if t.activity_id == activity_id), None)
        if activity_id is None:
            text = "이 사용자에게 표시할 세션 데이터가 없습니다."
        else:
            text = f"{tab.display_name if tab else activity_id}: 기록 없음"
            if tab is not None and tab.test_only:
                text += "\n테스트 세션 기록만 있음. test mode 화면에서 확인하세요."
        message = QLabel(text)
        message.setAlignment(Qt.AlignCenter)
        message.setStyleSheet(f"color: {COLOR_CAPTION_TEXT};")
        self.stack.addWidget(message)
        self.screens = [message]
        self.info_label.setText(f"사용자: {self.user_id}   ·   훈련 기간: -")
        if tab is not None:
            self.subtitle_label.setText(f"{tab.display_name} · 기록 없음")

    def _show_overall(self) -> None:
        """"전체" 탭: 한 화면. 활동별 세션 선택기와 11개 화면 사이드바는 해당이 없어 비활성화한다."""
        self.activity_id = OVERALL_TAB_ID
        self.ctx = None
        self.tab_buttons[OVERALL_TAB_ID].setChecked(True)
        self.session_selector.blockSignals(True)
        self.session_selector.clear()
        self.session_selector.blockSignals(False)
        self.session_selector.setEnabled(False)
        self.sidebar.setEnabled(False)
        self._clear_stack()
        self.overall_summary = build_overall(self.service, self.user_id, self.today, self.daily_dir)
        self.overall_screen = OverallScreen(self.overall_summary)
        self.screens = [self.overall_screen]
        self.stack.addWidget(self.overall_screen)
        self.info_label.setText(f"사용자: {self.user_id}   ·   전체 요약")
        self.subtitle_label.setText("전체 · 활동 간 점수 합산·순위 없음")

    def _show_weights(self) -> None:
        """"가중치 현황" 탭: 한 화면(요소 6개와 연결된 모든 지표·오류 유형의 가중치). 세션 선택은 해당이 없다."""
        self.activity_id = WEIGHTS_TAB_ID
        self.ctx = None
        self.tab_buttons[WEIGHTS_TAB_ID].setChecked(True)
        self.session_selector.blockSignals(True)
        self.session_selector.clear()
        self.session_selector.blockSignals(False)
        self.session_selector.setEnabled(False)
        self.sidebar.setEnabled(False)
        self._clear_stack()
        self.weights_screen = WeightsScreen()
        self.screens = [self.weights_screen]
        self.stack.addWidget(self.weights_screen)
        self.info_label.setText(f"사용자: {self.user_id}   ·   가중치 현황")
        self.subtitle_label.setText("가중치 현황 · 요소별 연결 지표와 현재 가중치")

    def select_activity(self, activity_id: str, session_id: str | None = None) -> None:
        if activity_id == WEIGHTS_TAB_ID:
            self._show_weights()
            return
        if activity_id == OVERALL_TAB_ID:
            self._show_overall()
            return
        self.session_selector.setEnabled(True)
        self.sidebar.setEnabled(True)
        self.activity_id = activity_id
        if activity_id in self.tab_buttons:
            self.tab_buttons[activity_id].setChecked(True)
        choices = self.service.sessions(self.user_id, activity_id)
        self.session_selector.blockSignals(True)
        self.session_selector.clear()
        for choice in reversed(choices):  # 최근 세션이 위, 기본 선택은 가장 최근
            label = record_label(choice.test_mode, choice.partial)
            suffix = f" {label}" if label else ("" if choice.status == "completed" else f" ({choice.status})")
            self.session_selector.addItem(f"{choice.session_date or '-'} · {choice.session_id}{suffix}", userData=choice.session_id)
        self.session_selector.blockSignals(False)
        if not choices:
            self._show_empty(activity_id)
            return
        preferred = self.preferred_sessions.get(activity_id)
        if not session_id and preferred and any(c.session_id == preferred for c in choices):
            session_id = preferred
        target = session_id if session_id and any(c.session_id == session_id for c in choices) else choices[-1].session_id
        for i in range(self.session_selector.count()):
            if self.session_selector.itemData(i) == target:
                self.session_selector.blockSignals(True)
                self.session_selector.setCurrentIndex(i)
                self.session_selector.blockSignals(False)
        self._update_info(choices)
        self._bind(activity_id, target)

    def focus_flow_session(self, mapping: dict[str, str]) -> None:
        """하루 세션 하나를 골랐을 때: 그 세션에서 한 활동별 세션을 각 활동 탭이 먼저 열게 하고, 첫 활동의 결과를 보여 준다.
        mapping이 비어 있으면(그 세션에서 남은 활동 기록이 없으면) 전체 탭을 보여 준다."""
        self.preferred_sessions = dict(mapping)
        if not mapping:
            self.select_activity(OVERALL_TAB_ID)
            return
        first = next((t.activity_id for t in self._tabs if t.activity_id in mapping), next(iter(mapping)))
        self.select_activity(first, mapping[first])

    def _on_session_changed(self, index: int) -> None:
        if index >= 0 and self.activity_id and self.activity_id not in (OVERALL_TAB_ID, WEIGHTS_TAB_ID):
            self._bind(self.activity_id, self.session_selector.itemData(index))

    def _update_info(self, choices) -> None:
        dates = sorted(c.session_date for c in choices if c.session_date)
        period = f"{dates[0]} ~ {dates[-1]}" if dates else "-"
        self.info_label.setText(f"사용자: {self.user_id}   ·   훈련 기간: {period}")

    def _clear_stack(self) -> None:
        while self.stack.count():
            widget = self.stack.widget(0)
            self.stack.removeWidget(widget)
            widget.deleteLater()

    def _bind(self, activity_id: str, session_id: str) -> None:
        self.ctx = self.service.load(self.user_id, activity_id, session_id)
        self.session_id = session_id
        current = max(0, self.stack.currentIndex())
        self._clear_stack()
        ctx, adapter = self.ctx, self.ctx.adapter

        def screen(name: str, generic):
            return adapter.custom_screen(name, ctx, self) or generic()

        self.trial_detail_screen = screen("trial_detail", lambda: GenericTrialDetailScreen(ctx))
        self.screens = [
            SessionOverviewScreen(ctx),
            RawDataScreen(ctx),
            TrialListScreen(ctx, on_row_selected=self.go_to_trial_detail),
            self.trial_detail_screen,
            BlockPerformanceScreen(ctx),
            screen("analysis", lambda: GenericAnalysisScreen(ctx)),
            screen("detail", lambda: GenericDetailScreen(ctx)),
            DataQualityScreen(ctx),
            TrendScreen(ctx, self.service),
            CharacteristicsSummaryScreen(ctx),
            NotesScreen(ctx),
            ScoringScreen(ctx, self.service.repository),
        ]
        for widget in self.screens:
            self.stack.addWidget(widget)
        self.stack.setCurrentIndex(min(current, len(self.screens) - 1))
        self.subtitle_label.setText(f"{ctx.manifest.display_name} · scoring_version {ctx.scoring_version or '기록 없음'}")

    def go_to_trial_detail(self, trial_index: int) -> None:
        self.trial_detail_screen.select_trial(trial_index)
        self.stack.setCurrentIndex(labels.IDX_TRIAL_DETAIL)
        self.sidebar.select(labels.IDX_TRIAL_DETAIL)

    def _open_dev_check(self) -> None:
        from ui.dev.scoring_check_window import ScoringCheckWindow

        self.dev_check_window = ScoringCheckWindow(self)
        self.dev_check_window.show()

    def _on_save_report_clicked(self) -> None:
        path, _ = QFileDialog.getSaveFileName(self, "리포트 저장", f"{self.session_id}.pdf", "PDF Files (*.pdf)")
        if not path:
            return
        printer = QPrinter(QPrinter.HighResolution)
        printer.setOutputFormat(QPrinter.PdfFormat)
        printer.setOutputFileName(path)
        painter = QPainter(printer)
        self.stack.currentWidget().render(painter)
        painter.end()
