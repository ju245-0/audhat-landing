from PyQt5.QtWidgets import QLabel, QScrollArea, QVBoxLayout, QWidget

from core.integration.report import ReportContext
from report.interpretation_guard import render_observation
from ui.counselor.widgets_common import DisclaimerBanner, SectionTitle
from ui.counselor_design_tokens import COLOR_CAPTION_TEXT, COLOR_CARD_BACKGROUND, COLOR_TITLE_TEXT


class _ObservationCard(QWidget):
    def __init__(self, text: str, is_reference: bool = False, parent=None):
        super().__init__(parent)
        self.setStyleSheet(f"background-color: {COLOR_CARD_BACKGROUND}; border-radius: 8px;")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(14, 10, 14, 10)
        marker = "○ " if is_reference else "● "
        label = QLabel(marker + text)
        label.setWordWrap(True)
        label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT if is_reference else COLOR_TITLE_TEXT}; background: transparent;")
        layout.addWidget(label)


class CharacteristicsSummaryScreen(QWidget):
    """3-10. 수행 특성 요약. 활동이 등록한 템플릿 문구를 interpretation_guard에 통과시켜 표시한다."""

    def __init__(self, ctx: ReportContext, parent=None):
        super().__init__(parent)
        self.ctx = ctx
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)
        container = QWidget()
        self.layout = QVBoxLayout(container)
        scroll.setWidget(container)

        self.layout.addWidget(SectionTitle("수행 특성 요약"))
        self.cards_container = QVBoxLayout()
        self.layout.addLayout(self.cards_container)
        self.limitations_container = QVBoxLayout()
        self.layout.addLayout(self.limitations_container)
        self.layout.addWidget(DisclaimerBanner())
        self.layout.addStretch(1)
        self.refresh()

    def refresh(self) -> None:
        ctx, adapter = self.ctx, self.ctx.adapter
        for layout in (self.cards_container, self.limitations_container):
            while layout.count():
                item = layout.takeAt(0)
                if item.widget():
                    item.widget().deleteLater()

        if not ctx.valid_trials:
            self.cards_container.addWidget(_ObservationCard("아직 수행 데이터가 없습니다."))
            return
        if not adapter.has_observation_templates:
            self.cards_container.addWidget(_ObservationCard("이 활동은 자동 요약 문구가 아직 준비되지 않았음"))
        else:
            observations = [(t, ref) for t, ref in adapter.observations(ctx) if render_observation(t)]
            if not observations:
                observations = [("뚜렷한 특이 패턴이 관찰되지 않음", False)]
            for text, is_reference in observations:
                self.cards_container.addWidget(_ObservationCard(text, is_reference))
        for text in adapter.limitation_texts:  # 활동의 한계 문구(가드 통과분만)
            rendered = render_observation(text)
            if rendered:
                self.limitations_container.addWidget(_ObservationCard(rendered, is_reference=True))
