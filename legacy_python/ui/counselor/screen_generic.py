"""활동이 화면 전체를 직접 제공하지 않을 때 쓰는 공통 구현: 문항 상세(마스터-디테일), 오류 분석, 세부 분석."""
from typing import Optional

from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtWidgets import QComboBox, QLabel, QScrollArea, QVBoxLayout, QWidget

from core.integration.report import ReportContext
from ui.counselor.widgets_common import CaptionLabel, SectionTitle
from ui.counselor_design_tokens import configure_matplotlib_for_korean


class GenericTrialDetailScreen(QWidget):
    """3-4. 문항 상세(마스터-디테일). 상세 내용은 활동의 trial_detail_widget이 그린다."""

    def __init__(self, ctx: ReportContext, parent=None):
        super().__init__(parent)
        self.ctx = ctx
        self.selected_trial_index: Optional[int] = None
        outer = QVBoxLayout(self)
        self.selector = QComboBox()
        self.selector.currentIndexChanged.connect(self._on_selector_changed)
        outer.addWidget(self.selector)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer.addWidget(scroll)
        self.content = QWidget()
        self.content_layout = QVBoxLayout(self.content)
        scroll.setWidget(self.content)

        for label, trial_index in ctx.adapter.trial_choices(ctx):
            self.selector.addItem(label, userData=trial_index)
        if self.selector.count():
            self.select_trial(self.selector.itemData(0))
        else:
            self.refresh()

    def select_trial(self, trial_index: int) -> None:
        self.selected_trial_index = trial_index
        for i in range(self.selector.count()):
            if self.selector.itemData(i) == trial_index:
                self.selector.blockSignals(True)
                self.selector.setCurrentIndex(i)
                self.selector.blockSignals(False)
                break
        self.refresh()

    def _on_selector_changed(self, index: int) -> None:
        if index >= 0:
            self.selected_trial_index = self.selector.itemData(index)
            self.refresh()

    def refresh(self) -> None:
        while self.content_layout.count():
            item = self.content_layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        if self.selected_trial_index is None:
            self.content_layout.addWidget(QLabel("문항을 선택하세요."))
            return
        self.content_layout.addWidget(self.ctx.adapter.trial_detail_widget(self.ctx, self.selected_trial_index))
        self.content_layout.addStretch(1)


class GenericAnalysisScreen(QWidget):
    """3-6. 오류 · 난이도 분석(공통). 활동이 선언한 오류 범주의 분포를 공통 색으로 그리고, 활동 패널을 덧붙인다."""

    def __init__(self, ctx: ReportContext, parent=None):
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.ctx = ctx
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)
        container = QWidget()
        layout = QVBoxLayout(container)
        scroll.setWidget(container)

        layout.addWidget(SectionTitle("오류 유형 분포"))
        distribution = ctx.adapter.error_distribution(ctx)
        if distribution:
            canvas = FigureCanvasQTAgg(Figure(figsize=(6, 3)))
            ax = canvas.figure.add_subplot(111)
            ax.barh([d[0] for d in distribution], [d[1] for d in distribution], color=[d[2] for d in distribution])
            ax.set_xlabel(f"건수 (n={len(ctx.valid_trials)}문항)")
            ax.invert_yaxis()
            canvas.figure.tight_layout()
            canvas.draw()
            layout.addWidget(canvas)
        else:
            layout.addWidget(CaptionLabel("이 활동은 오류 분류 기록이 없음"))
        for panel in ctx.adapter.analysis_panels(ctx):
            layout.addWidget(panel)
        layout.addStretch(1)


class GenericDetailScreen(QWidget):
    """3-7. 세부 분석(공통 틀). 패널은 활동이 제공한다."""

    def __init__(self, ctx: ReportContext, parent=None):
        super().__init__(parent)
        self.ctx = ctx
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)
        container = QWidget()
        layout = QVBoxLayout(container)
        scroll.setWidget(container)
        panels = ctx.adapter.detail_panels(ctx)
        if not panels:
            layout.addWidget(CaptionLabel("이 활동은 세부 분석 패널이 아직 없음"))
        for panel in panels:
            layout.addWidget(panel)
        layout.addStretch(1)
