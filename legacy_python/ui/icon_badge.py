from PyQt5.QtCore import QPointF, QRectF, Qt
from PyQt5.QtGui import QColor, QPainter, QPainterPath, QPen, QPolygonF
from PyQt5.QtWidgets import QWidget

# 정적 아이콘만 그린다 (0번 원칙: 반복 애니메이션 금지). paintEvent는 상태가 바뀔 때만 다시 호출된다.


class IconBadge(QWidget):
    """원형 배경 위에 단순한 벡터 아이콘(헤드폰/스피커/마이크/체크)을 그리는 정적 위젯."""

    def __init__(self, icon_type: str, bg_color: str, icon_color: str, diameter: int = 140, parent=None):
        super().__init__(parent)
        self.icon_type = icon_type
        self.bg_color = QColor(bg_color)
        self.icon_color = QColor(icon_color)
        self.base_diameter = diameter
        self._apply_size()

    def _apply_size(self) -> None:
        """스피커 모양은 config.SPEAKER_ICON_SCALE배로 크게 그린다(다른 아이콘은 기본 크기)."""
        from core.integration import config

        scale = config.SPEAKER_ICON_SCALE if self.icon_type == "speaker" else 1.0
        side = round(self.base_diameter * scale)
        self.setFixedSize(side, side)

    def set_icon_type(self, icon_type: str) -> None:
        self.icon_type = icon_type
        self._apply_size()
        self.update()

    def paintEvent(self, _event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)

        painter.setPen(Qt.NoPen)
        painter.setBrush(self.bg_color)
        painter.drawEllipse(self.rect())

        d = self.width()
        cx, cy = d / 2, d / 2
        pen = QPen(self.icon_color)
        pen.setWidthF(d * 0.045)
        pen.setCapStyle(Qt.RoundCap)
        pen.setJoinStyle(Qt.RoundJoin)
        painter.setPen(pen)
        painter.setBrush(Qt.NoBrush)

        if self.icon_type == "headphone":
            self._draw_headphone(painter, cx, cy, d)
        elif self.icon_type == "speaker":
            self._draw_speaker(painter, cx, cy, d)
        elif self.icon_type == "microphone":
            self._draw_microphone(painter, cx, cy, d)
        elif self.icon_type == "check":
            self._draw_check(painter, cx, cy, d)

    def _draw_headphone(self, painter: QPainter, cx: float, cy: float, d: float) -> None:
        radius = d * 0.22
        band_rect = QRectF(cx - radius, cy - radius, radius * 2, radius * 2)
        painter.drawArc(band_rect, 20 * 16, 140 * 16)  # 위쪽 반원 밴드

        cup_w, cup_h = d * 0.13, d * 0.22
        painter.setBrush(self.icon_color)
        painter.drawRoundedRect(QRectF(cx - radius - cup_w * 0.3, cy - cup_h * 0.1, cup_w, cup_h), cup_w * 0.4, cup_w * 0.4)
        painter.drawRoundedRect(QRectF(cx + radius - cup_w * 0.7, cy - cup_h * 0.1, cup_w, cup_h), cup_w * 0.4, cup_w * 0.4)

    def _draw_speaker(self, painter: QPainter, cx: float, cy: float, d: float) -> None:
        box_w, box_h = d * 0.12, d * 0.16
        box_left = cx - d * 0.2
        painter.setBrush(self.icon_color)
        painter.drawRect(QRectF(box_left, cy - box_h / 2, box_w, box_h))

        cone = QPolygonF(
            [
                QPointF(box_left + box_w, cy - box_h / 2),
                QPointF(box_left + box_w + d * 0.1, cy - d * 0.14),
                QPointF(box_left + box_w + d * 0.1, cy + d * 0.14),
                QPointF(box_left + box_w, cy + box_h / 2),
            ]
        )
        painter.drawPolygon(cone)

        painter.setBrush(Qt.NoBrush)
        wave_x = box_left + box_w + d * 0.12
        for i, r in enumerate((d * 0.08, d * 0.14)):
            rect = QRectF(wave_x - r, cy - r, r * 2, r * 2)
            painter.drawArc(rect, -40 * 16, 80 * 16)

    def _draw_microphone(self, painter: QPainter, cx: float, cy: float, d: float) -> None:
        head_w, head_h = d * 0.16, d * 0.30
        painter.setBrush(self.icon_color)
        painter.drawRoundedRect(QRectF(cx - head_w / 2, cy - d * 0.24, head_w, head_h), head_w / 2, head_w / 2)

        painter.setBrush(Qt.NoBrush)
        stand_rect = QRectF(cx - d * 0.13, cy - d * 0.05, d * 0.26, d * 0.20)
        painter.drawArc(stand_rect, 200 * 16, 140 * 16)

        base_y = cy + d * 0.22
        painter.drawLine(QPointF(cx, cy + d * 0.15), QPointF(cx, base_y))
        painter.drawLine(QPointF(cx - d * 0.08, base_y), QPointF(cx + d * 0.08, base_y))

    def _draw_check(self, painter: QPainter, cx: float, cy: float, d: float) -> None:
        path = QPainterPath()
        path.moveTo(cx - d * 0.16, cy)
        path.lineTo(cx - d * 0.03, cy + d * 0.13)
        path.lineTo(cx + d * 0.18, cy - d * 0.13)
        painter.drawPath(path)
