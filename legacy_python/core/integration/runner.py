"""ActivityRunner / ReportAdapter 기반 클래스. 활동 어댑터가 상속한다."""
from __future__ import annotations

from typing import Optional

from PyQt5.QtCore import QObject, pyqtSignal
from PyQt5.QtWidgets import QWidget

from core.integration.contracts import (
    ActivityPlan,
    ActivitySessionResult,
    ErrorCategorySpec,
    MetricSpec,
)


class ActivityRunner(QObject):
    """활동 1회 실행의 공통 인터페이스.

    - widget(): DailyFlow의 QStackedWidget에 넣을 위젯
    - start(): 활동 시작(통합 모드)
    - stop(): 어떤 상태에서도, 여러 번 호출해도 안전. 실제 정리는 _do_stop()이 하고 stopped는 정확히 1번 나간다.
    - result_panel(): 결과 공개용 위젯(없으면 None -> 기본 카드)
    시그널: finished(ActivitySessionResult), aborted(str), stopped().
    """

    finished = pyqtSignal(object)
    aborted = pyqtSignal(str)
    stopped = pyqtSignal()
    # --- 하루 흐름(FlowHost)용 공통 훅. 활동 창이 flow_* 신호·메서드를 구현하고 러너가 그대로 전달한다.
    block_completed = pyqtSignal(int, int)  # (M, N): M번째 블록이 끝났다. 활동은 continue_after_block()이 불릴 때까지 멈춰 있는다
    item_recorded = pyqtSignal(dict)  # 문항 1개가 끝날 때마다(건너뜀 포함) 그 기록
    shows_input_dot = False  # 키·버튼 반응을 입력하는 활동이면 True(입력 표시 점을 보여 준다)
    planned_items = 0  # 이 실행에서 기록될 문항 수(중단 시 남은 문항을 "no record_중단"으로 채우는 기준)

    def plan_volume(self, volume) -> dict:
        """설정 스냅샷에 남기는 분량: config 기본값이 아니라 이번에 실제로 계획된 블록 수 x 블록당 문제 수(테스트 모드 설정 포함)."""
        data = volume.to_dict()
        per_block = self.plan.trials_per_block or volume.items_per_block
        data.update({"items_per_block": per_block, "blocks": self.plan.block_count,
                     "total_items": per_block * self.plan.block_count})
        return data

    def __init__(self, plan: ActivityPlan, parent=None):
        super().__init__(parent)
        self.plan = plan
        self._started = False
        self._stopped = False
        self._ended = False  # finished/aborted 중 하나가 이미 나갔는지

    # --- 어댑터가 구현
    def widget(self) -> QWidget:
        raise NotImplementedError

    def _do_start(self) -> None:
        raise NotImplementedError

    def _do_stop(self) -> None:
        """오디오·스레드·타이머·전역 필터 정리. 멱등일 필요는 없다(base가 한 번만 부른다)."""

    def result_panel(self) -> Optional[QWidget]:
        return None

    # --- 하루 흐름 훅 (창이 flow_* 를 구현하면 전달한다)
    def connect_flow(self, window) -> None:
        """창의 flow_block_completed / flow_item_recorded 신호를 러너 신호로 이어 준다."""
        if hasattr(window, "flow_block_completed"):
            window.flow_block_completed.connect(self.block_completed)
        if hasattr(window, "flow_item_recorded"):
            window.flow_item_recorded.connect(self.item_recorded)

    def _flow_call(self, name: str, *args) -> None:
        window = self.widget()
        method = getattr(window, name, None)
        if method is not None:
            method(*args)

    def focus_widget(self) -> QWidget:
        """활동이 키 입력을 받을 위젯(창이 flow_focus_widget()을 구현하면 그것, 아니면 창 자신)."""
        window = self.widget()
        getter = getattr(window, "flow_focus_widget", None)
        return getter() if getter is not None else window

    def begin(self) -> None:
        """안내문이 끝난 뒤 활동 본체를 시작한다(활동 자체의 시작 화면·안내 음성은 건너뛴다)."""
        self._flow_call("flow_begin")

    def continue_after_block(self) -> None:
        self._flow_call("flow_continue_block")

    def pause(self) -> None:
        self._flow_call("flow_pause")

    def resume(self) -> None:
        self._flow_call("flow_resume")

    def skip_item(self) -> None:
        """테스트 모드 "Skip": 지금 문항을 건너뛰고 기록 값을 "skip"으로 저장한다."""
        self._flow_call("flow_skip_item")

    # --- 공통
    def start(self) -> None:
        if self._started or self._stopped:
            return
        self._started = True
        self._do_start()

    def stop(self) -> None:
        if self._stopped:
            return
        self._stopped = True
        try:
            self._do_stop()
        finally:
            self.stopped.emit()

    def emit_finished(self, result: ActivitySessionResult) -> None:
        if self._ended:
            return
        self._ended = True
        self.finished.emit(result)

    def emit_aborted(self, reason: str) -> None:
        if self._ended:
            return
        self._ended = True
        self.aborted.emit(reason)

    @property
    def is_stopped(self) -> bool:
        return self._stopped


class ReportAdapter:
    """상담가 화면용 활동 어댑터. 선언(지표/오류 범주/열/품질/템플릿/한계 문구)은 공통 코드가 처리하고,
    활동은 코드로 raw_rows, trial_detail_widget, detail_panels 세 가지만 제공한다."""

    metrics: tuple[MetricSpec, ...] = ()
    error_categories: tuple[ErrorCategorySpec, ...] = ()
    trial_columns: tuple[str, ...] = ()
    templates: tuple[str, ...] = ()
    limitation_texts: tuple[str, ...] = ()

    def raw_rows(self, trials: list) -> list[dict]:
        raise NotImplementedError

    def trial_detail_widget(self, trial) -> QWidget:
        raise NotImplementedError

    def detail_panels(self, trials: list, summary: dict) -> list[QWidget]:
        raise NotImplementedError
