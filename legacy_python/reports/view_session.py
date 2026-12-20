"""개발자용 세션 결과 뷰어 (prototype). 활동 화면에서 호출/자동 실행하지 않는다.

실행: python reports/view_session.py <session_id>
"""

import json
import sys
from collections import defaultdict
from pathlib import Path

from PyQt5.QtCore import QPointF, QRectF, Qt
from PyQt5.QtGui import QColor, QFont, QPainter, QPen
from PyQt5.QtWidgets import QApplication, QVBoxLayout, QWidget

REPO_ROOT = Path(__file__).resolve().parents[1]
SESSIONS_DIR = REPO_ROOT / "data" / "voice_reaction" / "sessions"
REPORTS_DIR = REPO_ROOT / "reports"

LEGEND = "○ 정답 키   ● 입력   RT = 첫 입력(ms)   ×N = 추가 입력"


def load_session(session_id: str) -> tuple[dict[int, list[dict]], dict[tuple[int, int], list[dict]]]:
    """(문제별 발화 목록, (문제, 발화 순번)별 입력 목록)."""
    d = SESSIONS_DIR / session_id
    with open(d / "utterance_events.json", encoding="utf-8") as f:
        events = json.load(f)
    with open(d / "presses.json", encoding="utf-8") as f:
        presses = json.load(f)

    by_problem: dict[int, list[dict]] = defaultdict(list)
    for e in events:
        by_problem[e["problem_index"]].append(e)

    by_utt: dict[tuple[int, int], list[dict]] = defaultdict(list)
    for p in presses:
        by_utt[(p["problem_index"], p["utterance_index"])].append(p)
    for lst in by_utt.values():
        lst.sort(key=lambda p: p["t_ms"])
    return dict(by_problem), dict(by_utt)


class ProblemPanel(QWidget):
    LEFT, RIGHT, TOP = 60, 20, 30
    LINE_F, LINE_J = 32, 90

    def __init__(self, title: str, utterances: list[dict], presses_by_utt: dict[int, list[dict]], parent=None):
        super().__init__(parent)
        self.title = title
        self.utterances = utterances
        self.presses_by_utt = presses_by_utt
        self.setMinimumSize(900, 190)
        self.setMaximumHeight(190)

    def _line_y(self, key: str) -> float:
        return self.TOP + (self.LINE_F if key == "F" else self.LINE_J)

    def paintEvent(self, _event) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        p.fillRect(self.rect(), QColor("#FFFFFF"))
        n = len(self.utterances)
        if n == 0:
            return

        step = (self.width() - self.LEFT - self.RIGHT) / n
        small = QFont(self.font())
        small.setPointSize(7)
        normal = QFont(self.font())
        normal.setPointSize(9)

        p.setFont(normal)
        p.setPen(QColor("#2B2B2B"))
        p.drawText(10, 22, self.title)

        for key in ("F", "J"):
            y = self._line_y(key)
            p.setPen(QPen(QColor("#CFC8BC"), 1))
            p.drawLine(QPointF(self.LEFT, y), QPointF(self.width() - self.RIGHT, y))
            p.setPen(QColor("#2B2B2B"))
            p.drawText(QRectF(10, y - 10, 40, 20), Qt.AlignCenter, key)

        base_y = self._line_y("J") + 34
        for i, utt in enumerate(self.utterances):
            cx = self.LEFT + (i + 0.5) * step

            if i > 0 and utt["script_speaker"] != self.utterances[i - 1]["script_speaker"]:
                bx = self.LEFT + i * step
                dotted = QPen(QColor("#9C9184"), 1, Qt.DotLine)
                p.setPen(dotted)
                p.drawLine(QPointF(bx, self.TOP + 10), QPointF(bx, base_y - 12))

            p.setFont(normal)
            p.setPen(QColor("#2B2B2B"))
            p.drawText(QRectF(cx - 20, base_y - 12, 40, 16), Qt.AlignCenter, utt["script_speaker"])
            p.setFont(small)
            p.setPen(QColor("#9C9184"))
            p.drawText(QRectF(cx - 20, base_y + 4, 40, 14), Qt.AlignCenter, str(i + 1))

            self._draw_utterance(p, i, utt, cx, small)

    def _draw_utterance(self, p: QPainter, i: int, utt: dict, cx: float, small: QFont) -> None:
        presses = self.presses_by_utt.get(i, [])
        accent = QColor("#3D8B85")

        if utt["is_transition"] and utt.get("correct_key"):
            p.setPen(QPen(QColor("#246C67"), 2.0))
            p.setBrush(Qt.NoBrush)
            p.drawEllipse(QPointF(cx, self._line_y(utt["correct_key"]) - 9), 7, 7)

        if presses:
            for press_index, press in enumerate(presses):
                px = cx + min(press_index, 5) * 6
                py = self._line_y(press["key"]) + 9
                p.setPen(Qt.NoPen)
                p.setBrush(accent)
                p.drawEllipse(QPointF(px, py), 4.5, 4.5)
            self._rt_label(p, small, cx + 10, self._line_y(presses[0]["key"]) + 3, presses[0]["rt_ms"])
            if len(presses) > 1:
                p.setFont(small)
                p.setPen(QColor("#B45A3C"))
                p.drawText(QPointF(cx + 10, self._line_y(presses[-1]["key"]) + 24), f"×{len(presses) - 1}")

    def _rt_label(self, p: QPainter, font: QFont, x: float, y: float, rt_ms: float) -> None:
        p.setFont(font)
        p.setPen(QColor("#6B6459"))
        p.drawText(QPointF(x, y - 5), str(int(round(rt_ms))))


class LegendBar(QWidget):
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setFixedHeight(28)

    def paintEvent(self, _event) -> None:
        p = QPainter(self)
        p.fillRect(self.rect(), QColor("#F5F3EF"))
        p.setPen(QColor("#6B6459"))
        p.drawText(self.rect().adjusted(10, 0, 0, 0), Qt.AlignVCenter | Qt.AlignLeft, LEGEND)


class SessionView(QWidget):
    def __init__(self, session_id: str, by_problem: dict[int, list[dict]], by_utt: dict[tuple[int, int], list[dict]], parent=None):
        super().__init__(parent)
        self.setWindowTitle(f"세션 {session_id}")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(6)

        for problem_index in sorted(by_problem)[:2]:
            presses = {utt_i: lst for (pi, utt_i), lst in by_utt.items() if pi == problem_index}
            layout.addWidget(ProblemPanel(f"문제 {problem_index + 1}", by_problem[problem_index], presses))
        layout.addWidget(LegendBar())


def main() -> None:
    session_id = sys.argv[1]
    app = QApplication(sys.argv)
    by_problem, by_utt = load_session(session_id)
    view = SessionView(session_id, by_problem, by_utt)
    view.show()
    app.processEvents()

    REPORTS_DIR.mkdir(exist_ok=True)
    view.grab().save(str(REPORTS_DIR / f"{session_id}.png"))
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
