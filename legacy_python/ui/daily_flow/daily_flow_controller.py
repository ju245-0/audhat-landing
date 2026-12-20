import uuid
from datetime import date, datetime
from pathlib import Path
from typing import Callable, Optional

from PyQt5.QtCore import Qt, QTimer
from PyQt5.QtWidgets import QApplication, QDialog, QHBoxLayout, QLabel, QMessageBox, QPlainTextEdit, QPushButton, QVBoxLayout, QWidget

from core.daily.daily_repository import save_daily_summary
from core.daily.daily_schema import DailySummary
from core.flow.rewards import RewardPicker
from core.integration import config as integration_config
from core.integration import demo_mode as demo_mode_module
from core.integration import test_mode as test_mode_module
from core.integration.bootstrap import build_registry, default_services
from core.integration.plans import make_plan
from core.integration.planner import Planner
from core.integration.preference import PreferenceStore
from core.integration.result_gate import ResultGate
from core.integration.registry import ActivityRegistry
from core.integration.services import ServiceContainer
from core.integration.storage import IntegrationStore, ReportRepository
from core.integration.capacity import activity_capacity
from core.integration.volume import planned_items_for, volume_for
from core.scoring.user_view import activity_card
from core.store import FlowSessionRepository
from core.store.accounts import AccountRepository
from speech.service import SpeechService, default_service
from ui.typography import css
from ui.daily_flow.gated_stack import GatedStack
from ui.daily_flow.screen_home import HomeScreen
from ui.daily_flow.screen_login import LoginScreen
from ui.daily_flow.screen_my_records import MyRecordsScreen
from ui.daily_flow.screen_result_reveal import ResultRevealScreen
from ui.daily_flow.screen_today_plan import TodayPlanScreen
from ui.design_tokens import app_stylesheet, load_app_font_family
from ui.flow.activity_host import FlowHost
from ui.flow.screen_test_settings import TestSettingsScreen
from ui.flow.screens import DailyEvaluationScreen, ParticipationScreen, ResultsReadyScreen

STOP_QUESTION = "활동을 중단하시겠습니까?"
TEST_USER_ID = "TEST"


def _new_session_id() -> str:
    return f"SESSION_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"


def default_confirm_stop(parent) -> bool:
    """창 닫기 확인창: "활동을 중단하시겠습니까?" [예] / [아니오]. 예이면 True."""
    box = QMessageBox(parent)
    box.setIcon(QMessageBox.Question)
    box.setWindowTitle("AUDHAT")
    box.setText(STOP_QUESTION)
    yes = box.addButton("예", QMessageBox.YesRole)
    no = box.addButton("아니오", QMessageBox.NoRole)
    box.setDefaultButton(no)
    box.exec_()
    return box.clickedButton() is yes


class RecordsDialog(QDialog):
    """테스트 모드 "기록" 버튼: 지금까지의 기록을 보여 주고 "다시 시작"으로 멈춘 지점부터 이어간다."""

    def __init__(self, text: str, parent=None):
        super().__init__(parent)
        self.setWindowTitle("지금까지의 기록")
        self.resize(520, 480)
        layout = QVBoxLayout(self)
        self.view = QPlainTextEdit(text)
        self.view.setReadOnly(True)
        layout.addWidget(self.view)
        self.restart_button = QPushButton("다시 시작")
        self.restart_button.clicked.connect(self.accept)
        layout.addWidget(self.restart_button)


def format_session_records(record: dict | None) -> str:
    if not record:
        return "기록이 없습니다."
    lines = []
    for activity in record["activities"]:
        lines.append(f"[{activity['order']}] {activity['display_name']} - {activity['status']}")
        for item in activity["items"]:
            parts = [f"  {item['index']}번"]
            if item.get("block") is not None:
                parts.append(f"블록 {item['block']}")
            if item.get("value") is not None:
                parts.append(f"값 {item['value']}")
            else:
                for key, label in (("stimulus", "자극"), ("response", "응답"), ("rt_ms", "반응시간(ms)"), ("outcome", "결과")):
                    if item.get(key) not in (None, ""):
                        value = item[key]
                        parts.append(f"{label} {value:.0f}" if key == "rt_ms" and isinstance(value, (int, float)) else f"{label} {value}")
            if item.get("tags"):
                parts.append("태그 " + ",".join(item["tags"]))
            lines.append(" | ".join(parts))
        if activity.get("participation_level") is not None:
            lines.append(f"  참여도: {activity['participation_level']}")
        elif activity.get("interest") is not None:
            lines.append(f"  흥미도(이전 기록): {activity['interest']}")
    if record.get("daily_evaluation") is not None:
        evaluation = record["daily_evaluation"]
        lines.append("오늘의 활동 평가: " + (evaluation["text"] if isinstance(evaluation, dict) else str(evaluation)))
    return "\n".join(lines)


class DailyFlowController(QWidget):
    """로그인 -> 오늘의 활동(선호 선택, 하단 내비게이션: 홈 / 오늘의 활동 / 내 기록)
    -> (활동 시작 화면 -> 안내 -> 블록 진행 -> 활동 종료 안내 -> 참여도 평가) x 오늘의 활동 -> 오늘의 활동 평가 -> 결과 확인하기 -> 결과 -> 홈.

    - 활동은 레지스트리(ActivityRegistry)로만 접근하고, 활동 하나의 화면 흐름은 공통 FlowHost가 맡는다.
    - 일반 모드: planner가 5개 활동 중 오늘 할 활동을 고르고, 실행 순서는 무작위다.
    - 테스트 모드(로그인 화면 버튼 + 비밀번호): planner 없이 활동 선택·반복 횟수·순서를 직접 정하고, 기록은 data/test_mode/ 에 따로 저장한다.
    - 활동 중이나 활동 사이에는 점수·정답·결과를 보여 주지 않는다. "결과 확인하기"를 눌러야 결과가 열린다.
    - 창 닫기(X)는 활동 중이면 확인창으로 가로채고, 예이면 그때까지의 기록을 저장해 "중단"으로 닫는다.
    """

    def __init__(
        self,
        tts=None,
        stt=None,
        parent=None,
        *,
        registry: Optional[ActivityRegistry] = None,
        services: Optional[ServiceContainer] = None,
        integration_store: Optional[IntegrationStore] = None,
        today: Callable[[], date] = date.today,
        test_root: Optional[Path] = None,
        demo_root: Optional[Path] = None,
        registry_builder: Optional[Callable] = None,
        speech: Optional[SpeechService] = None,
        accounts: Optional[AccountRepository] = None,
        confirm_stop: Optional[Callable[[QWidget], bool]] = None,
        rng=None,
        show_records: Optional[Callable[[str, QWidget], None]] = None,
    ):
        super().__init__(parent)
        self.speech = speech or default_service()
        self.tts = tts or self.speech.view("system")
        self.stt = stt
        self._today = today
        self.test_root = Path(test_root) if test_root else test_mode_module.default_test_root()
        self.demo_root = Path(demo_root) if demo_root else demo_mode_module.default_demo_root()
        self._registry_override = registry
        self._registry_builder = registry_builder
        self._store_override = integration_store
        self.services = services or default_services(self.tts, stt, self.speech)
        if self.services.speech is None:
            self.services.speech = self.speech
        self.confirm_stop = confirm_stop or default_confirm_stop
        self.show_records = show_records or self._default_show_records
        self._rng = rng
        self.test_mode = False  # 시연 모드도 True(시연 = 테스트 모드의 모든 기능)
        self.demo_mode = False
        self.counselor_windows: list = []
        self._force_close = False

        # 일반 모드 저장소(로그인 화면 이전에도 계정 목록을 읽는다)
        self.integration_store = self._store_override or IntegrationStore()
        self.accounts = accounts or AccountRepository(self.integration_store.data_dir)
        self.registry = self._registry_override or build_registry(store=self.integration_store)
        self.flow_repo = FlowSessionRepository(self.integration_store.data_dir)
        self.planner = Planner(self.integration_store, rng=rng)
        self.preferences = PreferenceStore(self.integration_store)
        self.result_gate = ResultGate(self.integration_store)

        self.user_id: str | None = None
        self.daily_session_id: str | None = None
        self.entries: list[tuple[str, int | None, int | None]] = []  # (활동, 블록 수, 블록당 문제 수) - None이면 config 값
        self.current_activity_index = 0
        self.results: list = []
        self.errors: list[str] = []
        self._today_plan = None
        self._runner = None
        self._host: FlowHost | None = None
        self._current_manifest = None
        self._current_activity_instance_id: str | None = None
        self._result_panels: dict[str, QWidget | None] = {}
        self._results_open = False
        self._session_active = False
        self._reward_picker = RewardPicker()

        font_family = load_app_font_family()
        self.setStyleSheet(app_stylesheet(font_family))
        self.setWindowTitle("AUDHAT")
        self.resize(480, 760)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)
        self.test_banner = QLabel(test_mode_module.BANNER_TEXT)
        self.test_banner.setAlignment(Qt.AlignCenter)
        self.test_banner.setStyleSheet("background: #B45A3C; color: white; font-weight: bold; padding: 4px;")
        self.test_banner.setVisible(False)
        layout.addWidget(self.test_banner)
        self.stack = GatedStack()
        layout.addWidget(self.stack, stretch=1)
        self.demo_badge = QLabel(demo_mode_module.BANNER_TEXT, self)  # 화면 오른쪽 위 구석에 작게 뜨는 "시연 모드" 표시
        self.demo_badge.setStyleSheet(f"background: #3D8B85; color: white; font-weight: bold; padding: 1px 6px; border-radius: 4px; {css('small')}")
        self.demo_badge.adjustSize()
        self.demo_badge.setVisible(False)
        self.test_panel = self._build_test_panel()
        layout.addWidget(self.test_panel)

        self.login_screen = LoginScreen(self.accounts)
        self.today_plan_screen = TodayPlanScreen()
        self.home_screen = HomeScreen()
        self.records_screen = MyRecordsScreen()
        self.test_settings_screen = TestSettingsScreen()
        self.participation_screen = ParticipationScreen()
        self.evaluation_screen = DailyEvaluationScreen()
        self.results_ready_screen = ResultsReadyScreen()
        self.result_screen = ResultRevealScreen()
        for screen in (self.login_screen, self.today_plan_screen, self.home_screen, self.records_screen, self.test_settings_screen,
                       self.participation_screen, self.evaluation_screen, self.results_ready_screen, self.result_screen):
            self.stack.addWidget(screen)
        self.stack.protect(self.result_screen)
        self.stack.is_locked = lambda: not self._results_open
        self.stack.on_blocked = lambda name: self.errors.append(f"blocked: {name} before the results were requested")
        self.result_screen.gate_check = lambda: not self._results_open
        # 홈 / 내 기록: 끝난 지난 세션 기록만 보여 주고, 결과를 아직 확인하지 않은 오늘 세션의 점수는 가린다
        self.home_screen.today = self._today
        self.home_screen.hidden_date = self.records_hidden_date
        self.records_screen.hidden_date = self.records_hidden_date
        self.home_screen.notice_check = self.unrated_notice

        self.login_screen.login_succeeded.connect(self._on_login_succeeded)
        self.login_screen.test_mode_requested.connect(self._on_test_mode_entered)
        self.login_screen.demo_mode_requested.connect(self._on_demo_mode_entered)
        self.today_plan_screen.preference_start_clicked.connect(self._on_preference_confirmed)
        self.today_plan_screen.bottom_nav.tab_selected.connect(self._on_bottom_nav)
        self.home_screen.bottom_nav.tab_selected.connect(self._on_bottom_nav)
        self.home_screen.switch_user_clicked.connect(self._on_switch_user)
        self.records_screen.bottom_nav.tab_selected.connect(self._on_bottom_nav)
        self.test_settings_screen.start_requested.connect(self._on_test_settings_started)
        self.test_settings_screen.back_button.clicked.connect(self._leave_test_mode)
        self.participation_screen.submitted.connect(self._on_participation_submitted)
        self.evaluation_screen.submitted.connect(self._on_evaluation_submitted)
        self.results_ready_screen.confirmed.connect(self._on_results_requested)
        self.result_screen.confirmed.connect(self._on_result_confirmed)

        self.flow_repo.recover_abandoned()  # 비정상 종료로 남은 세션을 중단으로 정리한다
        self.stack.setCurrentWidget(self.login_screen)
        self.stack.currentChanged.connect(lambda _i: self._update_test_panel())

    # ------------------------------------------------------------ 모드 전환(저장소/레지스트리)
    def _use_mode(self, test: bool, demo: bool = False) -> None:
        """test: 테스트 모드(0000), demo: 시연 모드(0001, test도 함께 True로 취급: 테스트 모드의 모든 기능 + 시연 문제은행·시연 기록 위치)."""
        test = test or demo
        self.test_mode = test
        self.demo_mode = demo
        if demo:
            demo_mode_module.enter(self.speech)
        else:
            demo_mode_module.leave(self.speech)  # 일반·테스트 모드에서는 항상 기존 문제만 나온다
        if demo:
            self.integration_store = demo_mode_module.demo_store(self.demo_root)
            builder = self._registry_builder or (lambda store: demo_mode_module.build_demo_registry(store, self.demo_root))
            self.registry = self._registry_override or builder(self.integration_store)
        elif test:
            self.integration_store = test_mode_module.test_store(self.test_root)
            builder = self._registry_builder or (lambda store: test_mode_module.build_test_registry(store, self.test_root))
            self.registry = self._registry_override or builder(self.integration_store)
        else:
            self.integration_store = self._store_override or IntegrationStore()
            self.registry = self._registry_override or build_registry(store=self.integration_store)
        self.flow_repo = FlowSessionRepository(self.integration_store.data_dir)
        self.planner = Planner(self.integration_store, rng=self._rng)
        self.preferences = PreferenceStore(self.integration_store)
        self.result_gate = ResultGate(self.integration_store)
        self.accounts = AccountRepository(self.integration_store.data_dir) if test else self.accounts
        self.test_banner.setVisible(test and not demo)  # 시연 모드는 큰 띠 대신 구석의 작은 표시만
        self.demo_badge.setVisible(demo)
        self._place_demo_badge()

    def _place_demo_badge(self) -> None:
        self.demo_badge.adjustSize()
        self.demo_badge.move(max(0, self.width() - self.demo_badge.width() - 6), 4)
        self.demo_badge.raise_()

    def resizeEvent(self, event) -> None:  # noqa: N802
        super().resizeEvent(event)
        self._place_demo_badge()

    def _display_names(self) -> dict[str, str]:
        return {m.activity_id: m.display_name for m in self.registry.list(include_disabled=True)}

    # ------------------------------------------------------------ 로그인 / 테스트 모드 진입
    def _on_login_succeeded(self, user_id: str) -> None:
        self._use_mode(False)
        self.user_id = user_id
        self.result_gate.bind(user_id)
        self.home_screen.set_user(user_id)
        self.records_screen.set_user(user_id)
        self.flow_repo.recover_abandoned(user_id)
        self._go_to_today_plan()

    # ------------------------------------------------------------ 오늘의 활동(선호 선택) / 홈 / 내 기록
    def _go_to_today_plan(self) -> None:
        """planner가 오늘 할 활동을 고르고(같은 날은 같은 계획), 가장 마음에 드는 활동 1개를 고르게 한다."""
        allowed = integration_config.ACTIVITY_LISTS["daily"]  # [v2] 모드별 활동 목록(config). 일반 모드는 v1 배분의 5개 활동
        enabled_ids = [m.activity_id for m in self.registry.list() if m.activity_id in allowed]
        self._today_plan = self.planner.plan_today(self.user_id, self._today().isoformat(), enabled_ids)
        selectable = self.preferences.options(self.user_id, self._today_plan.activities)
        self.today_plan_screen.set_preference_plan(self._today_plan.activities, self._display_names(), selectable)
        self.stack.setCurrentWidget(self.today_plan_screen)

    def _on_preference_confirmed(self, preferred_activity_id: str) -> None:
        # 선택과 그날의 선택지를 기록한다(쏠림 방지에 쓰이는 참고 자료). 분량 가산은 PREFERENCE_ADJUSTS_VOLUME=False라 하지 않는다.
        self.preferences.record(self.user_id, self._today().isoformat(), self._today_plan.activities, preferred_activity_id)
        self.entries = [(activity_id, None, None) for activity_id in self._today_plan.activities]  # 이미 무작위로 섞인 순서
        self._begin_session()

    def _on_bottom_nav(self, tab_id: str) -> None:
        if tab_id == "home":
            self.home_screen.refresh()
            self.stack.setCurrentWidget(self.home_screen)
        elif tab_id == "records":
            self.records_screen.refresh()
            self.stack.setCurrentWidget(self.records_screen)
        elif tab_id == "today":
            self._go_to_today_plan()

    def _on_switch_user(self) -> None:
        self.user_id = None
        self.login_screen.refresh()
        self.stack.setCurrentWidget(self.login_screen)

    def records_hidden_date(self):
        """결과를 아직 확인하지 않은 세션의 날짜(그 날짜의 점수만 가린다). 진행 중인 오늘 세션의 점수는 보이지 않는다."""
        if self.test_mode or not self.user_id:
            return None
        return self.result_gate.pending_date(self.user_id)

    def unrated_notice(self) -> bool:
        """홈에 "결과를 아직 확인하지 않은 세션" 안내를 보여 줄지: 결과 확인 대기 중이고 지금 진행 중인 세션이 아닐 때."""
        if not self.user_id or self.test_mode:
            return False
        pending = self.result_gate.pending_session(self.user_id)
        if pending is None:
            return False
        return self.result_gate.phase(self.user_id) == "awaiting_rating" or pending != self.daily_session_id

    def _on_demo_mode_entered(self) -> None:
        self._enter_test_like_mode(demo=True)

    def _on_test_mode_entered(self) -> None:
        self._enter_test_like_mode(demo=False)

    def _enter_test_like_mode(self, demo: bool) -> None:
        self._use_mode(True, demo=demo)
        self.user_id = TEST_USER_ID
        items = []
        allowed = integration_config.ACTIVITY_LISTS["demo" if demo else "test"]  # [v2] 테스트·시연 모드의 활동 목록(config)
        for manifest in self.registry.list(include_disabled=True):
            if manifest.activity_id not in allowed:
                continue
            try:
                volume = volume_for(manifest.activity_id)
                blocks, per_block = volume.blocks, volume.items_per_block  # 입력칸 기본값은 config(ACTIVITY_VOLUME)
            except Exception:  # noqa: BLE001
                blocks, per_block = 1, 1
            items.append((manifest.activity_id, manifest.display_name, blocks, per_block,
                          activity_capacity(manifest.activity_id, demo_mode=self.demo_mode)))
        self.test_settings_screen.set_activities(items)  # planner를 쓰지 않고 5개 활동을 모두 보여 준다
        self.stack.setCurrentWidget(self.test_settings_screen)

    def _leave_test_mode(self) -> None:
        self._use_mode(False)
        self.user_id = None
        self.login_screen.refresh()
        self.stack.setCurrentWidget(self.login_screen)

    def _on_test_settings_started(self, selection: list) -> None:
        self._today_plan = None
        self.entries = [(activity_id, blocks, per_block) for activity_id, blocks, per_block in selection]
        self._begin_session()

    def start_single(self, activity_id: str, user_id: str = "local_user", blocks: int | None = None) -> None:
        """활동 하나만 같은 흐름(시작 화면 -> 안내 -> 블록 -> 종료 안내 -> 참여도 -> 평가 -> 결과)으로 실행한다(개발·점검용 단독 실행)."""
        self._use_mode(False)
        self.user_id = user_id
        self._today_plan = None
        self.entries = [(activity_id, blocks, None)]
        self._begin_session()

    # ------------------------------------------------------------ 세션 시작
    def _make_activity_plan(self, activity_id: str, blocks: int | None, per_block: int | None = None):
        day_index = self._today_plan.day_index if self._today_plan else 1
        plan = make_plan(activity_id, self.daily_session_id, self.user_id, day_index)
        if blocks is not None:
            plan.block_count = blocks
        if per_block is not None:
            plan.trials_per_block = per_block
        if self.test_mode:
            plan.settings_snapshot["test_mode"] = True  # 어댑터가 저장하는 result.json의 settings_snapshot에 들어간다
            if self.demo_mode:
                plan.settings_snapshot["demo_mode"] = True  # 시연 기록 표시(result.json의 demo_mode)
        return plan

    def _begin_session(self) -> None:
        names = self._display_names()
        self.daily_session_id = _new_session_id()
        self.current_activity_index = 0
        self.results = []
        self.errors = []
        self._result_panels = {}
        self._results_open = False
        plan_rows = []
        for activity_id, blocks, per_block in self.entries:
            plan = self._make_activity_plan(activity_id, blocks, per_block)
            plan_rows.append({
                "activity_id": activity_id, "display_name": names.get(activity_id, activity_id),
                "planned_blocks": plan.block_count,
                "planned_items": planned_items_for(activity_id, plan.block_count, plan.trials_per_block or 1),
            })
        self.flow_repo.create_session(self.user_id, self.daily_session_id, plan_rows,
                                      mode="demo" if self.demo_mode else ("test" if self.test_mode else "daily"),
                                      day=self._today().isoformat())
        self._session_active = True
        if not self.test_mode:  # 결과를 확인하기 전까지 오늘 세션의 점수·결과는 홈/내 기록에도 나오지 않는다
            self.result_gate.begin(self.user_id, self.daily_session_id, self._today().isoformat())
        self._start_current_activity()

    # ------------------------------------------------------------ 활동 실행
    def _next_activity_name(self) -> str | None:
        names = self._display_names()
        following = self.entries[self.current_activity_index + 1:]
        return names.get(following[0][0]) if following else None

    def _start_current_activity(self) -> None:
        activity_id, blocks, per_block = self.entries[self.current_activity_index]
        self._current_manifest = self.registry.get(activity_id).manifest
        plan = self._make_activity_plan(activity_id, blocks, per_block)
        try:
            runner = self.registry.create(plan, self.services)
        except Exception as error:  # noqa: BLE001 - 필요한 서비스(예: STT)가 없는 활동은 건너뛰고 다음으로 간다
            self.errors.append(f"{activity_id} could not start: {error}")
            self.flow_repo.finish_activity(self.user_id, self.daily_session_id, activity_id, "not_run")
            self._advance_after_activity()
            return
        if self.test_mode and hasattr(runner, "store"):
            runner.store = self.integration_store  # 어떤 레지스트리로 만들었든 결과 사본은 테스트 저장소로 간다
        self._runner = runner
        self._current_activity_instance_id = getattr(runner, "session_id", None) or _new_session_id()
        for warning in getattr(runner, "warnings", []):
            self.errors.append(f"{activity_id}: {warning}")

        if self._host is not None:
            self.stack.removeWidget(self._host)
            self._host.deleteLater()
        host = FlowHost(runner, self._current_manifest, self.speech, next_activity_name=self._next_activity_name(),
                        reward_picker=self._reward_picker, show_counselor_link=self.test_mode, parent=None)
        self._host = host
        self.stack.addWidget(host)
        self.stack.setCurrentWidget(host)
        host.started.connect(lambda aid=activity_id: self._on_host_started(aid))
        host.item_recorded.connect(lambda item, aid=activity_id: self._on_item_recorded(aid, item))
        host.counselor_requested.connect(self.open_counselor_window)
        runner.finished.connect(self._on_activity_finished)
        runner.aborted.connect(self._on_activity_aborted)
        self._update_test_panel()

    def _on_host_started(self, activity_id: str) -> None:
        self.flow_repo.begin_activity(self.user_id, self.daily_session_id, activity_id)
        planned = getattr(self._runner, "planned_items", 0)
        if planned:
            self._set_planned_items(activity_id, planned)
        self._update_test_panel()

    def _set_planned_items(self, activity_id: str, planned: int) -> None:
        record = self.flow_repo.load(self.user_id, self.daily_session_id)
        if record is None:
            return
        for activity in record["activities"]:
            if activity["activity_id"] == activity_id:
                activity["planned_items"] = planned
        self.flow_repo._save(record)

    def _on_item_recorded(self, activity_id: str, item: dict) -> None:
        """문항 하나가 끝날 때마다 바로 저장한다(중단돼도 거기까지의 기록이 남는다)."""
        self.flow_repo.append_item(self.user_id, self.daily_session_id, activity_id, item)

    def _on_activity_finished(self, result) -> None:
        self.results.append(result)
        panel = self._runner.result_panel() if self._runner is not None else None
        if panel is not None:
            self._result_panels[result.activity_id] = panel  # 결과 공개 단계에서만 보여 준다
        self._stop_runner_then(self._after_activity_finished)

    def _on_activity_aborted(self, reason: str) -> None:
        if self._runner is None or self._interrupting:
            return
        activity_id = self._current_manifest.activity_id
        self.errors.append(f"{activity_id} aborted: {reason}")
        runner_result = getattr(self._runner, "result", None)
        if runner_result is not None:
            self.results.append(runner_result)
        self.flow_repo.finish_activity(self.user_id, self.daily_session_id, activity_id, "aborted")
        self._stop_runner_then(self._advance_after_activity)

    _interrupting = False

    def _stop_runner_then(self, proceed: Callable[[], None]) -> None:
        """이전 runner.stop()이 끝난 것을 확인한 뒤에만 다음으로 간다(최대 STOP_WAIT_SECONDS, 초과 시 오류 기록 후 진행)."""
        runner = self._runner
        state = {"done": False}

        def go() -> None:
            if state["done"]:
                return
            state["done"] = True
            proceed()

        if runner is None or runner.is_stopped:
            go()
            return
        runner.stopped.connect(go)
        QTimer.singleShot(int(integration_config.STOP_WAIT_SECONDS * 1000), lambda: self._stop_timeout(state, go))
        runner.stop()

    def _stop_timeout(self, state: dict, go: Callable[[], None]) -> None:
        if not state["done"]:
            self.errors.append(f"{self._current_manifest.activity_id} stop() did not finish in time")
            go()

    # ------------------------------------------------------------ 활동 종료 -> 참여도 평가
    def _after_activity_finished(self) -> None:
        manifest = self._current_manifest
        if self._host is not None:
            self._host.shutdown()
        self.flow_repo.finish_activity(self.user_id, self.daily_session_id, manifest.activity_id, "completed")
        # 활동 종료 안내 음성은 마지막 블록 종료 화면에서 이미 재생했다(FlowHost). 이어서 참여도 평가를 보여 준다.
        self.participation_screen.configure(manifest.display_name)
        self.stack.setCurrentWidget(self.participation_screen)
        self._update_test_panel()

    def _on_participation_submitted(self, rating: int) -> None:
        self.flow_repo.set_participation_level(self.user_id, self.daily_session_id, self._current_manifest.activity_id, rating)
        self._advance_after_activity()

    def _advance_after_activity(self) -> None:
        self.current_activity_index += 1
        if self.current_activity_index < len(self.entries):
            self._start_current_activity()
        else:
            self._cleanup_host()
            if not self.test_mode:
                self.result_gate.mark_ended(self.user_id, self.daily_session_id)  # 이제 평가와 "결과 확인하기"만 남았다
            self.evaluation_screen.reset()
            self.stack.setCurrentWidget(self.evaluation_screen)
            self._update_test_panel()

    def _cleanup_host(self) -> None:
        if self._host is not None:
            self._host.shutdown()

    # ------------------------------------------------------------ 오늘의 활동 평가 -> 결과 확인하기 -> 결과
    def _on_evaluation_submitted(self, text: str) -> None:
        self.flow_repo.set_daily_evaluation(self.user_id, self.daily_session_id, text)
        self.flow_repo.finish_session(self.user_id, self.daily_session_id)
        self._session_active = False
        self.stack.setCurrentWidget(self.results_ready_screen)

    def _on_results_requested(self) -> None:
        self._results_open = True
        if not self.test_mode:
            self.result_gate.release(self.user_id, self.daily_session_id)  # 결과를 연 뒤에야 오늘 기록이 홈/내 기록에 나온다
        names = self._display_names()
        repository = ReportRepository(self.integration_store, include_test=self.test_mode)
        completed = [r for r in self.results if r.status == "completed" or (self.test_mode and r.status in ("aborted", "partial"))]
        cards = {}
        for r in completed:  # 새 채점 체계의 사용자용 값(맞은 횟수, 참고 점수, 지난주 값). 기록이 없으면 None
            try:
                cards[r.activity_id] = activity_card(repository, self.user_id, r.activity_id, r.session_id, self._today())
            except Exception as error:  # noqa: BLE001 - 요약 실패가 결과 공개를 막으면 안 된다
                self.errors.append(f"{r.activity_id}: user summary not built ({error})")
                cards[r.activity_id] = None
        activity_results = [
            {"activity_id": r.activity_id, "display_name": names.get(r.activity_id, r.activity_id),
             "allocation_score": r.allocation_score, "display_percent": (cards.get(r.activity_id) or {}).get("percent")}
            for r in completed
        ]
        single_score = completed[0].allocation_score if len(completed) == 1 and completed[0].allocation_score is not None else 0.0
        if not self.test_mode:
            save_daily_summary(DailySummary(
                session_id=self.daily_session_id, user_id=self.user_id, date=self._today().isoformat(),
                completed_activity_count=len([r for r in completed if r.status == "completed"]), overall_score_percent=single_score,
                timestamp=datetime.now().isoformat(), activity_results=activity_results))
            self.planner.record_results(self.user_id, self._today().isoformat(), self.results)
        self.result_screen.set_activities([
            (r["display_name"],
             f"{r['display_percent']}%" if r["display_percent"] is not None
             else (f"{r['allocation_score']:.0f}%" if r["allocation_score"] is not None else "완료"),
             self._result_panels.get(r["activity_id"]), (cards.get(r["activity_id"]) or {}).get("lines", []))
            for r in activity_results
        ])
        self.stack.setCurrentWidget(self.result_screen)

    def _on_result_confirmed(self) -> None:
        self._results_open = False
        if self.test_mode:  # 테스트 모드는 홈/내 기록을 거치지 않고 로그인 화면으로 돌아간다
            self._use_mode(False)
            self.user_id = None
            self.login_screen.refresh()
            self.stack.setCurrentWidget(self.login_screen)
            return
        self.home_screen.refresh()
        self.records_screen.refresh()
        self.stack.setCurrentWidget(self.home_screen)

    # ------------------------------------------------------------ 테스트 모드 컨트롤 패널 (일반 모드에서는 보이지 않는다)
    def _build_test_panel(self) -> QWidget:
        panel = QWidget()
        panel.setStyleSheet("background: #F6E7E0;")
        row = QHBoxLayout(panel)
        row.setContentsMargins(8, 6, 8, 6)
        self.skip_button = QPushButton("Skip")
        self.records_button = QPushButton("기록")
        for button in (self.skip_button, self.records_button):
            button.setFocusPolicy(Qt.NoFocus)  # 활동의 키 입력을 가로채지 않는다
            row.addWidget(button)
        self.skip_button.clicked.connect(self._on_skip_clicked)
        self.records_button.clicked.connect(self._on_records_clicked)
        panel.setVisible(False)
        return panel

    def _update_test_panel(self) -> None:
        active = (self.test_mode and self._host is not None and self.stack.currentWidget() is self._host
                  and self._host.phase == "activity")
        self.test_panel.setVisible(bool(active))

    def _on_skip_clicked(self) -> None:
        """현재 문제를 건너뛰고 다음 문제로 간다. 건너뛴 문제의 기록 값은 "skip"이다."""
        if self.test_mode and self._host is not None:
            self._host.skip_item()

    def _on_records_clicked(self) -> None:
        """활동을 그 자리에서 일시정지(타이머·음성·녹음·입력 모두)하고 지금까지의 기록을 보여 준다. "다시 시작"이면 이어간다."""
        if not self.test_mode or self._host is None or self._host.paused:
            return
        self._host.pause()
        text = format_session_records(self.flow_repo.load(self.user_id, self.daily_session_id))
        self.show_records(text, self)
        self._host.resume()

    def _default_show_records(self, text: str, parent) -> None:
        RecordsDialog(text, parent).exec_()

    # ------------------------------------------------------------ 상담가 화면(테스트 모드에서만)
    def open_counselor_window(self):
        from ui.counselor.account_browser import CounselorHome

        from ui.scaled_window import scaled

        window = CounselorHome(initial_tab="demo" if self.demo_mode else "test", test_root=self.test_root, demo_root=self.demo_root, parent=None)
        scaled(window, "counselor").show()  # config.SCREEN_SCALE["counselor"] 비율(1.0이면 래퍼 없이 그대로)
        self.counselor_windows.append(window)
        return window

    # ------------------------------------------------------------ 창 닫기(X) 가로채기
    def session_in_progress(self) -> bool:
        return self._session_active and self.daily_session_id is not None

    def closeEvent(self, event) -> None:  # noqa: N802
        if self._force_close or not self.session_in_progress():
            self._cleanup_on_close()
            super().closeEvent(event)
            return
        event.ignore()
        self.request_stop()

    def request_stop(self) -> bool:
        """창 닫기 확인: 활동(타이머·음성·녹음·입력)을 일시정지하고 묻는다. 아니오면 그 자리에서 이어가고, 예이면 기록을 저장한 뒤 닫는다."""
        host = self._host
        in_activity = host is not None and self.stack.currentWidget() is host
        if in_activity:
            host.pause()
        else:
            self.speech.interrupt()
        if self.confirm_stop(self):
            self._interrupt_and_close()
            return True
        if in_activity:
            host.resume()
        else:
            self.speech.resume()
        return False

    def _interrupt_and_close(self) -> None:
        self._interrupting = True
        runner = self._runner
        if runner is not None and not runner.is_stopped:
            runner.stop()  # 활동이 그때까지의 기록을 저장한다(partial)
        QApplication.processEvents()
        self.flow_repo.mark_interrupted(self.user_id, self.daily_session_id, reason="user")
        if not self.test_mode:
            self.result_gate.release(self.user_id, self.daily_session_id)  # 중단된 세션에는 공개할 결과가 없다
        self._session_active = False
        self._force_close = True
        self.close()

    def _cleanup_on_close(self) -> None:
        self._cleanup_host()
        self.speech.interrupt()
