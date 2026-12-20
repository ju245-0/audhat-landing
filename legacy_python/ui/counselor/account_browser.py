"""상담가 모드 첫 화면: 계정 ID 목록 -> 세션 목록(날짜순, 중단은 "중단") -> 세션 한 화면(활동 5개 기록, 활동별 참여도 평가(옛 기록은 흥미도 평가), 오늘의 활동 평가).

"일반 기록"과 "테스트 기록" 탭이 따로 있고, 두 탭은 서로 다른 저장소(data/ 와 data/test_mode/)만 읽는다.
"""
from __future__ import annotations

from pathlib import Path

from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import (
    QAbstractItemView,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QListWidget,
    QListWidgetItem,
    QPushButton,
    QScrollArea,
    QTableWidget,
    QTableWidgetItem,
    QStackedWidget,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)

from core.integration import demo_mode as demo_mode_module
from core.integration import test_mode as test_mode_module
from core.integration.storage import DATA_DIR
from core.store.catalog import SessionCatalog, session_label
from core.store.flow_sessions import NO_RECORD_INTERRUPTED
from ui.design_tokens import app_stylesheet, load_app_font_family

INTEREST_NAMES = {1: "매우 재미없음", 2: "재미없음", 3: "보통", 4: "재미있음", 5: "매우 재미있음"}  # 옛 흥미도 평가(이전 기록)
PARTICIPATION_NAMES = {1: "전혀 참여하지 않았어요", 2: "조금 참여했어요", 3: "보통이에요", 4: "적극적으로 참여했어요", 5: "매우 적극적으로 참여했어요"}
ITEM_COLUMNS = ["번호", "블록", "자극", "응답", "반응시간(ms)", "결과", "값", "태그", "비고"]


def participation_text(activity: dict) -> str:
    value = activity.get("participation_level")
    if isinstance(value, int):
        return f"{value} / 5 ({PARTICIPATION_NAMES.get(value, '')})"
    return "-" if value is None else str(value)


def evaluation_label_and_text(activity: dict) -> tuple[str, str]:
    """활동 끝 평가 한 줄. 새 기록은 "참여도 평가", 예전 기록(interest 필드)은 "흥미도 평가(이전 기록)"로 계속 보인다."""
    if "participation_level" in activity or "interest" not in activity:
        return "참여도 평가", participation_text(activity)
    return "흥미도 평가(이전 기록)", interest_text(activity)


def interest_text(activity: dict) -> str:
    interest = activity.get("interest")
    if isinstance(interest, int):
        return f"{interest} / 5 ({INTEREST_NAMES.get(interest, '')})"
    if interest is not None:
        return str(interest)
    legacy = activity.get("legacy_mood")
    if legacy:
        return f"기분 평가(이전 기록): {legacy['label']}"
    return "-"


def evaluation_text(record: dict) -> str:
    evaluation = record.get("daily_evaluation")
    if evaluation is None:
        return "-"
    if isinstance(evaluation, dict):
        return evaluation.get("text") or "(빈 평가)"
    return str(evaluation)


def _cell(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float):
        return f"{value:.0f}"
    return str(value)


class SessionDetailView(QScrollArea):
    """세션 하나를 한 화면에: 활동별 기록 표 + 활동별 참여도 평가 + 오늘의 활동 평가."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWidgetResizable(True)
        self._body = QWidget()
        self._layout = QVBoxLayout(self._body)
        self.setWidget(self._body)
        self.tables: list[QTableWidget] = []
        self.interest_labels: list[QLabel] = []
        self.evaluation_label: QLabel | None = None
        self.header_label: QLabel | None = None
        self.show_record(None)

    def _clear(self) -> None:
        while self._layout.count():
            item = self._layout.takeAt(0)
            if item.widget() is not None:
                item.widget().deleteLater()
        self.tables, self.interest_labels = [], []
        self.evaluation_label = self.header_label = None

    def show_record(self, record: dict | None) -> None:
        self._clear()
        if record is None:
            self._layout.addWidget(QLabel("세션을 선택하세요."))
            self._layout.addStretch(1)
            return
        status = {"completed": "완료", "interrupted": "중단", "in_progress": "진행 중"}.get(record.get("status"), record.get("status"))
        self.header_label = QLabel(f"{record.get('user_id')} · {str(record.get('started_at') or '')[:16].replace('T', ' ')} · {status}")
        font = self.header_label.font()
        font.setBold(True)
        self.header_label.setFont(font)
        self._layout.addWidget(self.header_label)
        for activity in record["activities"]:
            title = QLabel(f"[{activity['order']}] {activity['display_name']}  -  {activity['status']}")
            title_font = title.font()
            title_font.setBold(True)
            title.setFont(title_font)
            self._layout.addWidget(title)
            table = QTableWidget(len(activity["items"]), len(ITEM_COLUMNS))
            table.setHorizontalHeaderLabels(ITEM_COLUMNS)
            table.setEditTriggers(QAbstractItemView.NoEditTriggers)
            table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeToContents)
            table.horizontalHeader().setStretchLastSection(True)
            table.setMinimumHeight(min(260, 32 + 28 * max(1, len(activity["items"]))))
            for row, item in enumerate(activity["items"]):
                values = [item.get("index"), item.get("block"), item.get("stimulus"), item.get("response"), item.get("rt_ms"),
                          item.get("outcome"), item.get("value"), ", ".join(item.get("tags") or []), item.get("note")]
                for column, value in enumerate(values):
                    table.setItem(row, column, QTableWidgetItem(_cell(value)))
            self._layout.addWidget(table)
            self.tables.append(table)
            label, text = evaluation_label_and_text(activity)
            interest = QLabel(f"{label}: {text}")
            self._layout.addWidget(interest)
            self.interest_labels.append(interest)
        self.evaluation_label = QLabel(f"오늘의 활동 평가: {evaluation_text(record)}")
        self.evaluation_label.setWordWrap(True)
        self._layout.addWidget(self.evaluation_label)
        self._layout.addStretch(1)


class AccountBrowser(QWidget):
    """ID 목록 | 세션 목록 | (세션 기록 탭, 활동별 결과 탭, 추이 탭).

    "활동별 결과" 탭은 예전 상담가 화면(전체 탭 + 활동 탭 + 개요·원자료·시행 목록·채점 결과 등 화면)을 그대로 보여 준다.
    세션을 고르면 그 세션에서 한 활동별 세션이 각 활동 탭에서 먼저 열린다. 옛 기록도 같은 저장소(ReportRepository)를 읽어 계속 보인다.
    service_factory가 없으면 활동별 결과 탭은 만들지 않는다."""

    def __init__(self, catalog: SessionCatalog, parent=None, service_factory=None, test_mode: bool = False, daily_dir=None,
                 kind: str | None = None):
        """kind: "normal" | "test" | "demo"(추이 그래프가 읽는 기록). 없으면 test_mode로 정한다(True = "test")."""
        super().__init__(parent)
        self.kind = kind or ("test" if test_mode else "normal")
        self.catalog = catalog
        self.service_factory = service_factory
        self.test_mode = test_mode
        self.daily_dir = daily_dir
        self._records: list[dict] = []
        self._service = None
        self._analysis: dict[str, QWidget] = {}  # 계정 -> 활동별 결과 화면
        layout = QHBoxLayout(self)

        left = QVBoxLayout()
        left.addWidget(QLabel("계정 ID"))
        self.id_list = QListWidget()
        self.id_list.setMaximumWidth(150)
        left.addWidget(self.id_list)
        layout.addLayout(left)

        middle = QVBoxLayout()
        middle.addWidget(QLabel("세션 (날짜순)"))
        self.session_list = QListWidget()
        self.session_list.setMaximumWidth(260)
        middle.addWidget(self.session_list)
        layout.addLayout(middle)

        self.detail_tabs = QTabWidget()
        self.detail = SessionDetailView()
        self.detail_tabs.addTab(self.detail, "세션 기록")
        self.analysis_stack = QStackedWidget()
        self.analysis_placeholder = QLabel("세션을 선택하면 활동별 결과가 여기에 보입니다.")
        self.analysis_placeholder.setAlignment(Qt.AlignCenter)
        self.analysis_stack.addWidget(self.analysis_placeholder)
        if service_factory is not None:
            self.detail_tabs.addTab(self.analysis_stack, "활동별 결과")
        from ui.counselor.trend_graph import TrendGraphView

        self.trend_view = TrendGraphView(catalog.data_dir, kind=self.kind)  # 일반/테스트/시연 기록은 각자 위치와 표시로 따로 읽는다
        self.detail_tabs.addTab(self.trend_view, "추이")
        layout.addWidget(self.detail_tabs, stretch=1)

        self.id_list.currentRowChanged.connect(self._on_user_selected)
        self.session_list.currentRowChanged.connect(self._on_session_selected)
        self.refresh()

    def refresh(self) -> None:
        self.id_list.blockSignals(True)
        self.id_list.clear()
        for user_id in self.catalog.user_ids():
            self.id_list.addItem(user_id)
        self.id_list.blockSignals(False)
        self.session_list.clear()
        self.detail.show_record(None)
        self.analysis_stack.setCurrentWidget(self.analysis_placeholder)

    def current_user(self) -> str | None:
        item = self.id_list.currentItem()
        return item.text() if item else None

    def _on_user_selected(self, row: int) -> None:
        self.session_list.clear()
        self.detail.show_record(None)
        self.analysis_stack.setCurrentWidget(self.analysis_placeholder)
        user_id = self.current_user()
        if self.trend_view is not None:
            self.trend_view.set_user(user_id)
        self._records = self.catalog.sessions(user_id) if user_id else []
        for record in self._records:
            item = QListWidgetItem(session_label(record))
            if record.get("status") == "interrupted":
                item.setForeground(Qt.darkRed)
            self.session_list.addItem(item)
        if not self._records:
            self.session_list.addItem("(세션 없음)")

    def _on_session_selected(self, row: int) -> None:
        if 0 <= row < len(self._records):
            record = self._records[row]
            self.detail.show_record(record)
            self._show_analysis(record)

    # ------------------------------------------------------------ 활동별 결과 탭(예전 상담가 화면)
    def service(self):
        if self._service is None and self.service_factory is not None:
            self._service = self.service_factory()
        return self._service

    def activity_sessions_of(self, user_id: str, flow_session_id: str) -> dict[str, str]:
        """하루 세션(flow_session_id)에서 한 활동별 세션: {활동: 활동 세션 id}. 활동 결과 사본의 day_session_id로 이어진다."""
        service = self.service()
        mapping: dict[str, str] = {}
        if service is None:
            return mapping
        for tab in service.tabs(user_id):
            for _date, _folder, payload in service.repository.session_folders(user_id, tab.activity_id):
                if payload.get("day_session_id") == flow_session_id:
                    mapping[tab.activity_id] = payload["session_id"]  # 같은 활동이 여러 번이면 마지막 것
        return mapping

    def _show_analysis(self, record: dict) -> None:
        if self.service_factory is None:
            return
        from ui.counselor.main_window import CounselorMainWindow

        user_id = record["user_id"]
        window = self._analysis.get(user_id)
        if window is None:
            window = CounselorMainWindow(user_id, None, service=self.service(), parent=self, daily_dir=self.daily_dir,
                                         test_mode=self.test_mode)
            self._analysis[user_id] = window
            self.analysis_stack.addWidget(window)
        window.focus_flow_session(self.activity_sessions_of(user_id, record["session_id"]))
        self.analysis_stack.setCurrentWidget(window)


class CounselorHome(QTabWidget):
    """상담가 모드 창: "일반 기록", "테스트 기록", "시연 기록" 탭. 각 탭은 ID 목록 → 세션 목록 → (세션 기록 / 활동별 결과 / 추이)."""

    def __init__(self, initial_tab: str = "normal", data_dir: Path = DATA_DIR, test_root: Path | None = None, parent=None,
                 demo_root: Path | None = None):
        super().__init__(parent)
        from core.integration.bootstrap import build_registry, build_report_service
        from core.integration.storage import IntegrationStore

        self.setStyleSheet(app_stylesheet(load_app_font_family()))
        self.setWindowTitle("AUDHAT 상담가 모드")
        self.resize(1280, 800)
        test_root = Path(test_root) if test_root else test_mode_module.default_test_root()
        normal_store = IntegrationStore(Path(data_dir))
        test_store = test_mode_module.test_store(test_root)

        def normal_service():
            return build_report_service(build_registry(store=normal_store), normal_store)

        def test_service():
            return build_report_service(test_mode_module.build_test_registry(test_store, test_root), test_store, include_test=True)

        self.normal_browser = AccountBrowser(SessionCatalog(data_dir), service_factory=normal_service)
        self.test_browser = AccountBrowser(SessionCatalog(test_root / "data", test_root / "daily"), service_factory=test_service,
                                           test_mode=True, daily_dir=test_mode_module.daily_dir(test_root))
        # 시연 기록: 시연 모드를 만들 때 연결된다. 그 전에는 비어 있다(위치와 표시는 core/integration/demo_mode.py)
        demo_root = Path(demo_root) if demo_root else demo_mode_module.default_demo_root()
        demo_store = demo_mode_module.demo_store(demo_root)

        def demo_service():
            return build_report_service(build_registry(store=demo_store), demo_store, include_test=True)

        self.demo_browser = AccountBrowser(SessionCatalog(demo_root / "data", demo_root / "daily"), service_factory=demo_service,
                                           test_mode=True, kind="demo", daily_dir=demo_mode_module.daily_dir(demo_root))
        self.addTab(self.normal_browser, "일반 기록")
        self.addTab(self.test_browser, "테스트 기록")
        self.addTab(self.demo_browser, "시연 기록")
        self.setCurrentWidget({"test": self.test_browser, "demo": self.demo_browser}.get(initial_tab, self.normal_browser))
