from PyQt5.QtCore import QPointF, QRectF, Qt
from PyQt5.QtGui import QColor, QPainter, QPen
from PyQt5.QtWidgets import QWidget

from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_ICON_BG_TEAL

MOOD_ORDER = ["good", "ok", "neutral", "tired", "very_tired"]
MOOD_LABELS_KO = {
    "good": "좋음",
    "ok": "괜찮음",
    "neutral": "보통",
    "tired": "조금 힘듦",
    "very_tired": "많이 힘듦",
}


class MoodIcon(QWidget):
    """5종 표정 아이콘. 정적(애니메이션 없음), 눈/입 모양만 기분별로 다르게 그린다.
    색으로 좋고 나쁨을 암시하지 않도록 전 종류 동일한 색을 쓴다."""

    def __init__(
        self,
        mood: str,
        diameter: int = 84,
        bg_color: str = COLOR_ICON_BG_TEAL,
        line_color: str = COLOR_ACCENT_LISTEN,
        parent=None,
    ):
        super().__init__(parent)
        self.mood = mood
        self.bg_color = QColor(bg_color)
        self.line_color = QColor(line_color)
        self.setFixedSize(diameter, diameter)

    def set_bg_color(self, color: str) -> None:
        self.bg_color = QColor(color)
        self.update()

    def paintEvent(self, _event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)
        painter.setPen(Qt.NoPen)
        painter.setBrush(self.bg_color)
        painter.drawEllipse(self.rect())

        d = self.width()
        cx, cy = d / 2, d / 2
        pen = QPen(self.line_color)
        pen.setWidthF(d * 0.05)
        pen.setCapStyle(Qt.RoundCap)
        painter.setPen(pen)
        painter.setBrush(Qt.NoBrush)

        eye_offset_x = d * 0.16
        eye_y = cy - d * 0.08
        eye_r = d * 0.035

        for sign in (-1, 1):
            ex = cx + sign * eye_offset_x
            if self.mood == "very_tired":
                rect = QRectF(ex - eye_r * 1.5, eye_y - eye_r, eye_r * 3, eye_r * 2)
                painter.drawArc(rect, 200 * 16, 140 * 16)
            else:
                painter.setBrush(self.line_color)
                painter.drawEllipse(QPointF(ex, eye_y), eye_r, eye_r)
                painter.setBrush(Qt.NoBrush)

        mouth_w = d * 0.22
        mouth_y = cy + d * 0.12

        if self.mood == "good":
            rect = QRectF(cx - mouth_w, mouth_y - mouth_w * 0.6, mouth_w * 2, mouth_w * 1.2)
            painter.drawArc(rect, 200 * 16, 140 * 16)
        elif self.mood == "ok":
            rect = QRectF(cx - mouth_w * 0.7, mouth_y - mouth_w * 0.3, mouth_w * 1.4, mouth_w * 0.6)
            painter.drawArc(rect, 200 * 16, 140 * 16)
        elif self.mood == "neutral":
            painter.drawLine(QPointF(cx - mouth_w * 0.6, mouth_y), QPointF(cx + mouth_w * 0.6, mouth_y))
        elif self.mood == "tired":
            rect = QRectF(cx - mouth_w * 0.7, mouth_y - mouth_w * 0.1, mouth_w * 1.4, mouth_w * 0.6)
            painter.drawArc(rect, 20 * 16, 140 * 16)
        elif self.mood == "very_tired":
            rect = QRectF(cx - mouth_w, mouth_y - mouth_w * 0.2, mouth_w * 2, mouth_w * 1.2)
            painter.drawArc(rect, 20 * 16, 140 * 16)
