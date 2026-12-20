import re
from collections import defaultdict
from datetime import datetime
from statistics import mean
from typing import Optional

from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtWidgets import QHBoxLayout, QVBoxLayout, QWidget

from core.integration.report import ReportContext, ReportService
from ui.counselor.screen_session_overview import card_widget
from ui.counselor.report_adapter import CardSpec
from ui.counselor.widgets_common import CaptionLabel, MetricCard, SectionTitle
from ui.counselor_design_tokens import configure_matplotlib_for_korean

_SESSION_ID_DATE_RE = re.compile(r"SESSION_(\d{8})_(\d{6})")


def session_datetime(ctx: ReportContext) -> Optional[datetime]:
    if ctx.result and ctx.result.started_at:
        try:
            return datetime.fromisoformat(ctx.result.started_at)
        except ValueError:
            pass
    match = _SESSION_ID_DATE_RE.match(ctx.session_id)
    return datetime.strptime(match.group(1) + match.group(2), "%Y%m%d%H%M%S") if match else None


class TrendScreen(QWidget):
    """3-9. 기간별 추이(여러 세션에 걸친 변화). 같은 scoring_version의 세션끼리만 그린다(D14)."""

    def __init__(self, ctx: ReportContext, service: ReportService, parent=None):
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.ctx = ctx
        self.service = service
        layout = QVBoxLayout(self)
        layout.addWidget(SectionTitle("기간별 추이"))
        layout.addWidget(CaptionLabel("블록별 수행은 하나의 세션 안에서의 변화를, 이 화면은 여러 세션에 걸친 변화를 보여줌"))
        self.version_note = CaptionLabel("")
        layout.addWidget(self.version_note)
        self.canvas = FigureCanvasQTAgg(Figure(figsize=(6, 3)))
        layout.addWidget(self.canvas)
        self.cards_row = QHBoxLayout()
        layout.addLayout(self.cards_row)
        layout.addStretch(1)
        self.refresh()

    def refresh(self) -> None:
        ctx, adapter = self.ctx, self.ctx.adapter
        all_sessions = self.service.sessions(ctx.user_id, ctx.activity_id)
        contexts = self.service.comparable_contexts(ctx.user_id, ctx.activity_id, ctx.scoring_version)
        excluded = len(all_sessions) - len(contexts)
        self.version_note.setText(
            f"scoring_version {ctx.scoring_version or '기록 없음'} 세션 {len(contexts)}개 기준"
            + (f" · 다른 scoring_version 세션 {excluded}개는 추이에서 제외됨" if excluded else ""))

        by_week: dict[tuple, list[ReportContext]] = defaultdict(list)
        for context in contexts:
            stamp = session_datetime(context)
            by_week[stamp.isocalendar()[:2] if stamp else (0, 0)].append(context)
        weeks = sorted(by_week)
        values = []
        for week in weeks:
            scores = [v for v in (adapter.trend_value(c) for c in by_week[week]) if v is not None]
            values.append(mean(scores) if scores else None)

        self.canvas.figure.clear()
        ax = self.canvas.figure.add_subplot(111)
        plotted = [(f"{y}-W{w}", v) for (y, w), v in zip(weeks, values) if v is not None]
        if plotted:
            ax.plot([x for x, _ in plotted], [v for _, v in plotted], marker="o", color="#3D8B85")
        ax.set_title(f"주차별 평균 {adapter.score_label}")
        ax.set_ylabel(adapter.trend_ylabel())
        ax.set_ylim(0, 105)
        self.canvas.figure.tight_layout()
        self.canvas.draw()

        while self.cards_row.count():
            item = self.cards_row.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        if len(plotted) >= 1:
            first, last = plotted[0][1], plotted[-1][1]
            self.cards_row.addWidget(MetricCard(f"{first:.0f}% → {last:.0f}%", f"{adapter.score_label} (1주차 → 마지막 주차)"))
            for card in adapter.trend_cards([by_week[w] for w in weeks]):
                self.cards_row.addWidget(card_widget(card))
            if len(contexts) >= 3:  # 방향 표시는 3세션 이상일 때만, 변화량은 숫자(%p)로만
                self.cards_row.addWidget(MetricCard(f"{last - first:+.0f}%p", f"{adapter.score_label} 변화량 (n={len(contexts)}세션)"))
        else:
            self.cards_row.addWidget(MetricCard("-", "아직 비교할 세션 데이터가 없음"))
