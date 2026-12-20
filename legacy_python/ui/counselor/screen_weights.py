"""'가중치 현황' 화면: 요소마다 연결된 모든 (활동, 지표 또는 오류 유형)과 현재 가중치를 보여 준다. 값은 config/construct_weights.json(단일 출처)에서 읽는다.

- 요소 6개(주 5 + 보조 1)가 모두 나오고 보조 구인(정보처리속도)은 주 요소와 따로 묶어 보인다. 범주(주의 통제 / 주의 속 정보 유지)는 캡션으로 보인다.
- 청각적 작업기억력은 지표를 작업기억 라벨(음운 루프, 일화적 완충기, 중앙집행기)별로 묶고 라벨이 없는 것은 "미분류"로 둔다. 라벨은 요소가 아니며 점수가 없다.
- 가중치가 전부 0인 요소는 "가중치 미설정"으로 표시한다(점수·0점 없음).
"""
from __future__ import annotations

from PyQt5.QtWidgets import QGroupBox, QLabel, QScrollArea, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from core.constructs import elements as construct_elements
from core.constructs import overview as weights_overview
from ui.typography import set_font

HEADERS = ["활동", "종류", "지표 / 오류 유형", "가중치"]


def _fmt(weight) -> str:
    return f"{weight:g}"


class WeightsScreen(QScrollArea):
    def __init__(self, cfg: dict | None = None, matrix: dict | None = None, parent=None):
        super().__init__(parent)
        self.setWidgetResizable(True)
        body = QWidget()
        layout = QVBoxLayout(body)
        self.overview = weights_overview.weights_overview(cfg, matrix)
        self.tables: dict[str, list[QTableWidget]] = {}
        self.groups: dict[str, QGroupBox] = {}
        nonzero = sum(1 for e in self.overview for c in e["cells"] if c["weight"] != 0)
        total = sum(len(e["cells"]) for e in self.overview)
        self.summary = QLabel(f"연결된 칸 {total}개(요소 × 지표·오류 유형) 중 0이 아닌 가중치 {nonzero}개" + (" — 모든 가중치가 0입니다(확정 전)." if nonzero == 0 else "."))
        self.summary.setWordWrap(True)
        set_font(self.summary, "detail")
        layout.addWidget(self.summary)
        supporting_started = False
        for element in self.overview:
            if element["tier"] == "supporting" and not supporting_started:
                supporting_started = True
                header = QLabel(element["tier_label"])  # 보조 구인은 주 요소와 눈으로 구분한다
                header.setStyleSheet("font-style: italic; color: #7A8B5A;")
                set_font(header, "body", True)
                layout.addSpacing(12)
                layout.addWidget(header)
            layout.addWidget(self._element_group(element))
        layout.addStretch(1)
        self.setWidget(body)

    def _element_group(self, element: dict) -> QGroupBox:
        title = element["name"] + (f"  ({construct_elements.unset_label()})" if element["all_zero"] else "")
        box = QGroupBox(title)
        self.groups[element["id"]] = box
        inner = QVBoxLayout(box)
        if element["category"]:
            caption = QLabel(f"분류: {element['category']}")
            caption.setToolTip(f"분류: {element['category']}")
            set_font(caption, "caption")
            inner.addWidget(caption)
        self.tables[element["id"]] = []
        if element["id"] == "working_memory":
            for label, cells in weights_overview.group_by_wm_label(element["cells"]).items():
                sub = QLabel(f"작업기억 라벨: {label}")
                set_font(sub, "detail", True)
                inner.addWidget(sub)
                inner.addWidget(self._table(element["id"], cells))
        else:
            inner.addWidget(self._table(element["id"], element["cells"]))
        return box

    def _table(self, element_id: str, cells: list[dict]) -> QTableWidget:
        table = QTableWidget(len(cells), len(HEADERS))
        table.setHorizontalHeaderLabels(HEADERS)
        for r, cell in enumerate(cells):
            for c, text in enumerate([cell["activity_label"], cell["kind"], cell["label"], _fmt(cell["weight"])]):
                table.setItem(r, c, QTableWidgetItem(text))
        table.resizeColumnsToContents()
        table.setMinimumHeight(min(260, 40 + 24 * len(cells)))
        set_font(table, "detail")
        self.tables[element_id].append(table)
        return table
