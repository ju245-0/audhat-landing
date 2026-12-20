from statistics import mean

from PyQt5.QtWidgets import (
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QProgressBar,
    QScrollArea,
    QToolButton,
    QVBoxLayout,
    QWidget,
)

from core.integration import config as integration_config
from core.integration.report import MetricValue, ReportContext
from report.interpretation_guard import render_observation
from ui.counselor.labels import PRELIMINARY_TAG, SMALL_N_NOTICE
from ui.counselor.report_adapter import NO_RECORD_TEXT, CardSpec
from ui.counselor.widgets_common import CaptionLabel, DisclaimerBanner, MetricCard, SectionTitle
from ui.counselor_design_tokens import COLOR_ACCENT, COLOR_CAPTION_TEXT, COLOR_WARNING, COLOR_WARNING_MEDIUM

_EXPLORATORY_LEVELS = ("자체 설계", "근거 없음")
UNAVAILABLE_PREFIX = "해석 불가"


def metric_label(spec) -> str:
    return spec.label_ko


def card_widget(card: CardSpec) -> MetricCard:
    return MetricCard(card.value, card.caption, is_reference=card.reference)


class WarningCard(QLabel):
    def __init__(self, text: str, strong: bool = False, parent=None):
        super().__init__(text, parent)
        color = COLOR_WARNING if strong else COLOR_WARNING_MEDIUM
        self.setWordWrap(True)
        self.setStyleSheet(f"color: {color}; background: #FBEDE8; border-radius: 8px; padding: 8px 12px;")


class SessionOverviewScreen(QWidget):
    """3-1. 세션 개요. 활동의 선언(MetricSpec)과 훅으로 그리는 공통 화면."""

    def __init__(self, ctx: ReportContext, parent=None):
        super().__init__(parent)
        self.ctx = ctx
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)
        container = QWidget()
        self.layout = QVBoxLayout(container)
        self.layout.setSpacing(16)
        scroll.setWidget(container)
        self.refresh()

    # ------------------------------------------------------------ 구성 요소
    def _clear(self) -> None:
        while self.layout.count():
            item = self.layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

    def _warnings(self) -> list[tuple[str, bool]]:
        ctx, adapter = self.ctx, self.ctx.adapter
        warnings: list[tuple[str, bool]] = []
        quality = ctx.result.quality if ctx.result else None
        if ctx.result and ctx.result.status != "completed":
            warnings.append(("이 세션은 끝까지 진행되지 않아 일부 문항만 기록됨", True))
        if quality:
            warnings += [(w, False) for w in quality.warnings]
            if quality.invalid_trials:
                warnings.append((f"무효 처리된 문항 {quality.invalid_trials}개는 모든 통계에서 제외됨", True))
        for text in adapter.overview_warnings(ctx):
            if text not in [w for w, _ in warnings]:
                warnings.append((text, False))
        n = len(ctx.valid_trials)
        if n < integration_config.SMALL_N_NOTICE_THRESHOLD:
            warnings.append((SMALL_N_NOTICE.format(n=n), False))
        return [(rendered, strong) for text, strong in warnings if (rendered := render_observation(text))]

    def _basic_cards(self) -> list[MetricCard]:
        ctx, adapter = self.ctx, self.ctx.adapter
        valid = ctx.valid_trials
        total = adapter.planned_trial_count(ctx) or len(ctx.trials)
        durations = [t.trial_duration_sec for t in valid if t.trial_duration_sec is not None]
        completed = (ctx.result.status == "completed") if ctx.result else len(valid) >= total
        cards = [
            MetricCard(f"{len(valid)}/{total}", "완료 문항 / 전체 문항"),
            MetricCard("완료" if completed else "미완료", "세션 완료 여부"),
        ]
        if durations:
            cards.append(MetricCard(f"{sum(durations):.0f}초", "총 소요 시간"))
        elif ctx.result:
            cards.append(MetricCard(f"{ctx.result.duration_sec:.0f}초", "총 소요 시간"))
        else:
            cards.append(MetricCard(NO_RECORD_TEXT, "총 소요 시간"))
        legacy_block = adapter.legacy_block_card(ctx)
        if legacy_block is not None:
            cards.append(card_widget(legacy_block))
        elif ctx.result:  # 지난 세션은 현재 config가 아니라 기록된 블록 수로 표시한다
            cards.append(MetricCard(f"{ctx.result.completed_blocks} / {ctx.result.planned_blocks}", "완료 블록 / 계획 블록"))
        else:
            cards.append(MetricCard(NO_RECORD_TEXT, "블록 수"))
        cards.append(MetricCard(f"{mean(durations):.1f}초" if durations else NO_RECORD_TEXT, "평균 문항 수행 시간"))
        cards.append(MetricCard(f"{len(valid) / total * 100:.0f}%" if total else NO_RECORD_TEXT, "활동 완료율"))
        return cards

    def _metrics(self, grade: str):
        return [spec for spec in self.ctx.adapter.metrics if spec.grade == grade and "overview" in spec.shown_in]

    def _value(self, spec) -> MetricValue:
        try:
            return self.ctx.adapter.metric_value(spec, self.ctx)
        except Exception as error:  # 계산 실패는 화면을 깨지 않고 "해석 불가"로 보여 준다
            return MetricValue(unavailable_reason=f"계산 실패({type(error).__name__})")

    def _tag(self, spec, label: str) -> str:
        return f"{label} [{PRELIMINARY_TAG}]" if spec.evidence_level in _EXPLORATORY_LEVELS else label

    def _domain_grid(self) -> QGridLayout:
        ctx = self.ctx
        grid = QGridLayout()
        row = 0

        def bar_row(label: str, value: MetricValue, n: int | None) -> None:
            nonlocal row
            grid.addWidget(QLabel(label), row, 0)
            if value.value is None or value.unavailable_reason:
                text = f"{UNAVAILABLE_PREFIX} · {value.unavailable_reason or '데이터 부족'}"
                note = QLabel(text)
                note.setStyleSheet(f"color: {COLOR_CAPTION_TEXT};")
                grid.addWidget(note, row, 1)
            else:
                bar = QProgressBar()
                bar.setRange(0, 100)
                bar.setValue(int(round(value.value)))
                bar.setFormat(f"{value.value:.0f}점")
                bar.setStyleSheet(f"QProgressBar::chunk {{ background-color: {COLOR_ACCENT}; }}")
                grid.addWidget(bar, row, 1)
                if n is not None:
                    grid.addWidget(QLabel(f"n={n}"), row, 2)
            row += 1

        main_specs = self._metrics("main")
        if ctx.manifest.main_domain is None or not main_specs:
            # 영역명이 확정되지 않은 활동은 영역 막대 대신 "활동 수행" 막대 1개를 보여 준다
            score = ctx.result.allocation_score if ctx.result else None
            value = MetricValue(value=score) if score is not None else MetricValue(
                unavailable_reason="배분용 점수가 계산되지 않음")
            bar_row("활동 수행", value, len(ctx.valid_trials))
        for spec in main_specs:
            value = self._value(spec)
            bar_row(self._tag(spec, spec.label_ko), value, value.n)
        for spec in self._metrics("observe"):
            value = self._value(spec)
            grid.addWidget(QLabel(self._tag(spec, spec.label_ko)), row, 0)
            text = value.text if value.available else f"{UNAVAILABLE_PREFIX} · {value.unavailable_reason or '데이터 부족'}"
            label = QLabel(text)
            label.setWordWrap(True)
            label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT};")
            grid.addWidget(label, row, 1)
            row += 1
        return grid

    def _quality_bar(self) -> QWidget:
        container = QWidget()
        row = QHBoxLayout()
        container.setLayout(row)
        for card in self.ctx.adapter.overview_quality_cards(self.ctx):
            row.addWidget(card_widget(card))
        return container

    def _limitations(self) -> QWidget | None:
        texts = [t for t in (render_observation(x) for x in self.ctx.adapter.limitation_texts) if t]
        exploratory = [spec.limitation_text for spec in self.ctx.adapter.metrics
                       if spec.limitation_text and spec.evidence_level in _EXPLORATORY_LEVELS]
        texts += [t for t in (render_observation(x) for x in exploratory) if t]
        if not texts:
            return None
        box = QWidget()
        layout = QVBoxLayout(box)
        layout.setContentsMargins(0, 0, 0, 0)
        toggle = QToolButton()
        toggle.setText("이 활동의 해석 한계 보기")
        toggle.setCheckable(True)
        toggle.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; border: none; text-align: left;")
        body = QLabel("\n".join(f"· {t}" for t in texts))
        body.setWordWrap(True)
        body.setVisible(False)
        toggle.toggled.connect(body.setVisible)
        layout.addWidget(toggle)
        layout.addWidget(body)
        return box

    # ------------------------------------------------------------ 구성
    def refresh(self) -> None:
        self._clear()
        ctx = self.ctx
        self.layout.addWidget(SectionTitle(f"세션 개요 — {ctx.session_id}"))
        version = ctx.scoring_version or NO_RECORD_TEXT
        self.layout.addWidget(CaptionLabel(f"{ctx.manifest.display_name} · scoring_version {version}"))

        for text, strong in self._warnings():
            self.layout.addWidget(WarningCard(text, strong))

        grid = QGridLayout()
        cards = self._basic_cards()
        for spec in self._metrics("sub"):
            value = self._value(spec)
            shown = value.text if value.available else f"{UNAVAILABLE_PREFIX}"
            caption = spec.label_ko + (f" (n={value.n})" if value.n is not None else "")  # 모든 퍼센트 옆에 n 표시
            cards.append(MetricCard(shown, self._tag(spec, caption)))
        for i, card in enumerate(cards):
            grid.addWidget(card, i // 4, i % 4)
        self.layout.addLayout(grid)

        raw_specs = self._metrics("raw")
        if raw_specs:
            row = QHBoxLayout()
            for spec in raw_specs:
                value = self._value(spec)
                row.addWidget(MetricCard(value.text if value.available else UNAVAILABLE_PREFIX, spec.label_ko,
                                         is_reference=True))
            self.layout.addLayout(row)

        self.layout.addWidget(SectionTitle("평가 영역별 결과"))
        self.layout.addLayout(self._domain_grid())

        self.layout.addWidget(SectionTitle("데이터 품질 요약"))
        self.layout.addWidget(self._quality_bar())

        limitations = self._limitations()
        if limitations is not None:
            self.layout.addWidget(limitations)
        self.layout.addWidget(DisclaimerBanner())
        self.layout.addStretch(1)
