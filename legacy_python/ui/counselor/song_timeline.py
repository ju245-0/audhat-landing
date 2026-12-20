"""노래 속 단어 찾기 타이밍 그림: 곡마다 시간축 위에 정답(목표 단어) 시각, hit 범위·late 범위, 실제 누른 시점을 그린다.

- 정답 시각 = 짙은 세로 막대, hit 범위 = 청록색 띠, late 범위 = 노란색 띠(서로 다른 색).
- 판정은 채점 규칙(ui가 아니라 core/scoring/classifiers.song_word)이 이미 낸 값(HIT/LAT/OMI/추가 입력)을 그대로 쓴다. 여기서 다시 판정하지 않는다.
  hit = 초록 동그라미, late = 주황 마름모, miss = 정답 막대 위의 빨간 빈 동그라미 + "miss", 추가 입력 = 빨간 ×.
- 색만으로 구분하지 않도록 모양도 다르게 한다. 입력 위치 옆에는 정답 시각 기준 반응시간(ms)을 적는다(hit·late만).
"""
from __future__ import annotations

from dataclasses import dataclass, field

from PyQt5.QtCore import QPointF, QRectF, Qt
from PyQt5.QtGui import QColor, QFont, QPainter, QPen, QPolygonF
from PyQt5.QtWidgets import QGroupBox, QLabel, QScrollArea, QSizePolicy, QVBoxLayout, QWidget

from ui.typography import size_px

HIT_BAND, LATE_BAND = "#CFE8E4", "#F6E3B4"
HIT_COLOR, LATE_COLOR, MISS_COLOR, EXTRA_COLOR, AXIS_COLOR = "#2F7D73", "#D98E1F", "#C0504D", "#C0504D", "#6B6459"
PX_PER_SECOND = 48
LEFT, RIGHT = 56, 24
LEGEND = "정답 시각(막대) · hit 범위(청록 띠) · late 범위(노란 띠) · ● hit · ◆ late · ○ miss(누르지 못함) · × 추가 입력. 숫자 = 정답 시각부터의 반응시간(ms)"


@dataclass
class SongTimelineData:
    title: str
    targets: list[dict] = field(default_factory=list)  # {"t", "result": HIT|LAT|OMI, "press": ms|None}
    extras: list[float] = field(default_factory=list)  # 추가 입력 시각(ms)
    hit_ms: float = 800.0
    late_ms: float = 400.0
    duration_ms: float | None = None


def data_from_rows(title: str, rows: list[dict], hit_ms, late_ms, duration_ms=None) -> SongTimelineData:
    """채점 결과 행(session.evaluate()의 rows)에서 그림 데이터를 만든다."""
    targets = [{"t": float(r["item"][1:]), "result": r["auto"], "press": r.get("input")} for r in rows if r.get("item", "").startswith("T")]
    extras = [float(r["input"]) for r in rows if r.get("item", "").startswith("E") and r.get("input") is not None]
    return SongTimelineData(title, targets, extras, float(hit_ms or 0), float(late_ms or 0), duration_ms)


def data_from_trials(title: str, trials: list, hit_ms, late_ms) -> SongTimelineData:
    """공통 trial(곡 하나 분량)에서 그림 데이터를 만든다: 정답 trial은 시각·입력·판정, 추가 입력 trial은 입력 시각."""
    targets, extras = [], []
    for t in trials:
        condition = t.condition or {}
        detail = t.detail or {}
        if condition.get("opportunity") == "target":
            result = {"hit": "HIT", "lat": "LAT", "omi": "OMI"}.get(t.outcome_label or "", "OMI")
            targets.append({"t": float(condition.get("onset_ms", 0)), "result": result, "press": detail.get("input") if result != "OMI" else None})
        elif condition.get("opportunity") == "extra":
            extras.append(float(condition.get("onset_ms", 0)))
    return SongTimelineData(title, targets, extras, float(hit_ms or 0), float(late_ms or 0))


def _number(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


class SongTimeline(QWidget):
    """곡 하나의 타이밍 그림(가로로 길면 감싸는 스크롤 영역에서 옆으로 움직인다)."""

    def __init__(self, data: SongTimelineData, parent=None):
        super().__init__(parent)
        self.data = data
        reach = max([t["t"] + data.hit_ms + data.late_ms for t in data.targets] + [e for e in data.extras] + [1000.0])
        self.end_ms = max(data.duration_ms or 0.0, reach) + 500
        self.setMinimumHeight(150)
        self.setMinimumWidth(int(LEFT + RIGHT + self.end_ms / 1000 * PX_PER_SECOND))
        self.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Fixed)

    def x(self, ms: float) -> float:
        return LEFT + ms / self.end_ms * (self.width() - LEFT - RIGHT)

    def paintEvent(self, _event) -> None:  # noqa: N802
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)
        painter.fillRect(self.rect(), QColor("#FFFFFF"))
        small = QFont(self.font())
        small.setPixelSize(max(10, size_px("small")))
        painter.setFont(small)
        data = self.data
        top, band_h, base_y = 28, 54, 28 + 54
        painter.setPen(QColor(AXIS_COLOR))
        painter.drawText(8, 16, data.title)
        # 시간축(초)
        painter.setPen(QPen(QColor(AXIS_COLOR), 1))
        painter.drawLine(int(self.x(0)), base_y + 12, int(self.x(self.end_ms)), base_y + 12)
        step = 5000 if self.end_ms > 40000 else 2000
        tick = 0.0
        while tick <= self.end_ms:
            painter.drawLine(int(self.x(tick)), base_y + 12, int(self.x(tick)), base_y + 18)
            painter.drawText(int(self.x(tick)) - 12, base_y + 32, f"{tick / 1000:g}s")
            tick += step
        # 정답: hit 범위 띠 + late 범위 띠 + 정답 시각 막대
        for target in data.targets:
            t = target["t"]
            painter.fillRect(QRectF(self.x(t), top, self.x(t + data.hit_ms) - self.x(t), band_h), QColor(HIT_BAND))
            painter.fillRect(QRectF(self.x(t + data.hit_ms), top, self.x(t + data.hit_ms + data.late_ms) - self.x(t + data.hit_ms), band_h), QColor(LATE_BAND))
            painter.setPen(QPen(QColor("#2B2B2B"), 2))
            painter.drawLine(int(self.x(t)), top - 4, int(self.x(t)), base_y + 4)
            if target["result"] == "OMI":  # 누르지 못함
                painter.setPen(QPen(QColor(MISS_COLOR), 2))
                painter.setBrush(Qt.NoBrush)
                painter.drawEllipse(QPointF(self.x(t), top + band_h / 2), 7, 7)
                painter.drawText(int(self.x(t)) + 10, int(top + band_h / 2 + 4), "miss")
        # 입력
        for target in data.targets:
            press = _number(target.get("press"))
            if press is None or target["result"] == "OMI":
                continue
            px, py = self.x(press), top + band_h / 2
            if target["result"] == "HIT":
                painter.setPen(QPen(QColor(HIT_COLOR), 1))
                painter.setBrush(QColor(HIT_COLOR))
                painter.drawEllipse(QPointF(px, py), 6, 6)
            else:
                painter.setPen(QPen(QColor(LATE_COLOR), 1))
                painter.setBrush(QColor(LATE_COLOR))
                painter.drawPolygon(QPolygonF([QPointF(px, py - 8), QPointF(px + 7, py), QPointF(px, py + 8), QPointF(px - 7, py)]))
            painter.setPen(QColor(AXIS_COLOR))
            painter.drawText(int(px) - 14, int(py) - 12, f"{press - target['t']:.0f}")
        for press in data.extras:
            px, py = self.x(press), top + band_h / 2
            painter.setPen(QPen(QColor(EXTRA_COLOR), 2))
            painter.drawLine(QPointF(px - 6, py - 6), QPointF(px + 6, py + 6))
            painter.drawLine(QPointF(px - 6, py + 6), QPointF(px + 6, py - 6))


def timeline_panel(songs: list[SongTimelineData], title: str = "정답 타이밍 (곡별)") -> QGroupBox:
    """곡마다 그림 하나씩을 세로로 쌓은 묶음."""
    box = QGroupBox(title)
    layout = QVBoxLayout(box)
    if not songs:
        layout.addWidget(QLabel("그릴 기록이 없습니다."))
        return box
    for data in songs:
        area = QScrollArea()
        area.setWidgetResizable(True)
        area.setMinimumHeight(170)
        area.setWidget(SongTimeline(data))
        layout.addWidget(area)
    legend = QLabel(LEGEND)
    legend.setWordWrap(True)
    layout.addWidget(legend)
    return box
