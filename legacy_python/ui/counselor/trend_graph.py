"""상담가 모드 추이 그래프: ID를 고르면 그 사용자의 세션(시도)별 점수 추이를 matplotlib로 그린다.
일반 추이는 일반 기록만, 테스트 추이는 테스트 모드(0000) 기록만, 시연 추이는 시연 모드(0001) 기록만 쓴다(kind). 모양과 기능은 같다.

탭 3개: "세션 총점"(활동 점수의 평균), "활동별 점수"(활동마다 한 줄, 켜고 끌 수 있음), "청각 요소별"(SEL/SUS/PRO/MEM 지수 + 버튼 활동 반응시간 중앙값; 요소와 활동은 체크박스로 넣고 뺀다).
점 하나 = 세션 하나. 세션 이름은 config.GRAPH_SESSION_LABEL(예: 10/29-1)을 따른다. 점수는 볼 때마다 원자료에서 다시 계산한다(core/scoring/trend.py).
표시: 이전 기록 = 사각형, 일부 완료 = 주황 테두리, 상담가 정정 반영 = 별(★). 점수가 없는 활동·요소는 점을 찍지 않고 선은 점수가 있는 점끼리만 잇는다.
"""
from __future__ import annotations

import warnings
from datetime import date
from pathlib import Path

from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from matplotlib.lines import Line2D
from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import (
    QButtonGroup, QCheckBox, QComboBox, QGridLayout, QHBoxLayout, QLabel, QPushButton, QTabWidget, QVBoxLayout, QWidget,
)

from core.integration import config
from core.integration.storage import DATA_DIR
from core.scoring import trend
from core.constructs import matrix as construct_matrix
from core.constructs.elements import unset_label as _unset_label
from core.scoring.engine import ELEMENT_KEYS, load_config
from ui.counselor_design_tokens import configure_matplotlib_for_korean

ACTIVITY_NAMES = {"dictation": "받아 말하기", "recall_answer": "기억하고 답변하기", "cheonggi_baekgi": "지시키 누르기",
                  "voice_response": "목소리 반응하기", "song_word": "노래 속 단어 찾기",
                  "cheongbaek_flags": "청기백기", "shape_direction_switch": "모양 방향 바꾸기", "listening_in_noise": "소음 속 듣기"}  # v2: 새 활동 3개
ACTIVITY_COLORS = {"dictation": "#3D8B85", "recall_answer": "#6E8CAE", "cheonggi_baekgi": "#C9803D", "voice_response": "#8E6BAE",
                   "song_word": "#B05C6B", "cheongbaek_flags": "#4F7CAC", "shape_direction_switch": "#A67C52", "listening_in_noise": "#5E8C6A"}
def _level_text(activity) -> str:
    """모든 데이터 점에 난이도를 함께 적는다(난이도가 다른 값은 바로 비교하지 않는다)."""
    level = getattr(activity, "level", "") if activity is not None else ""
    return f" · 난이도 {level}" if level else ""


ELEMENT_COLORS = {"selective": "#3D8B85", "sustained": "#6E8CAE", "switching": "#C9803D", "inhibition": "#B5547A",
                  "working_memory": "#8E6BAE", "processing_speed": "#7A8B5A"}  # v2 요소 6개(보조 구인은 마지막)
TOTAL_COLOR = "#2F7D73"
PARTIAL_EDGE, CORRECTED_COLOR = "#E08A00", "#222222"
MODE_ACTIVE, MODE_ALL = "active", "all"


def fs(size: float) -> float:
    """그래프 안쪽 글씨 크기(pt). config.TREND_GRAPH_FONT_SCALE만큼 키운다."""
    return size * float(getattr(config, "TREND_GRAPH_FONT_SCALE", 1.0))

RANGE_FROM_START, RANGE_MONTH = "start", "month"
NO_ACTIVITY_TEXT = "활동 없음"


class _HoverCanvas(FigureCanvasQTAgg):
    """점에 마우스를 올리면 세션 이름과 점수를 말풍선으로 보여 주는 캔버스."""

    def __init__(self, figure: Figure, parent=None):
        super().__init__(figure)
        self.setParent(parent)
        self.hover_points: list[tuple] = []  # (axes, x, y, text)
        self._notes: dict = {}
        self.mpl_connect("motion_notify_event", self._on_move)

    def reset_hover(self) -> None:
        self.hover_points = []
        self._notes = {}

    def add_hover(self, ax, x: float, y: float, text: str) -> None:
        self.hover_points.append((ax, x, y, text))

    def point_at(self, event_x: float, event_y: float, axes=None, radius: float = 12.0):
        """화면 좌표(px)에서 가장 가까운 점(반경 안). 테스트도 이 함수를 쓴다."""
        best, best_distance = None, radius
        for ax, x, y, text in self.hover_points:
            if axes is not None and ax is not axes:
                continue
            px, py = ax.transData.transform((x, y))
            distance = ((px - event_x) ** 2 + (py - event_y) ** 2) ** 0.5
            if distance <= best_distance:
                best, best_distance = (ax, x, y, text), distance
        return best

    def _on_move(self, event) -> None:
        if event.inaxes is None:
            return
        hit = self.point_at(event.x, event.y, event.inaxes)
        note = self._notes.get(event.inaxes)
        if hit is None:
            if note is not None and note.get_visible():
                note.set_visible(False)
                self.draw_idle()
            return
        ax, x, y, text = hit
        if note is None:
            note = ax.annotate("", xy=(x, y), xytext=(12, 12), textcoords="offset points", fontsize=fs(9), zorder=10,
                               bbox={"boxstyle": "round", "fc": "#FFFDF8", "ec": "#9C9184"}, arrowprops={"arrowstyle": "-", "color": "#9C9184"})
            self._notes[ax] = note
        note.xy = (x, y)
        note.set_text(text)
        note.set_visible(True)
        self.draw_idle()


def _flags_text(point, activity=None) -> str:
    lines = []
    if point.kind == "legacy":
        lines.append("이전 기록")
    partial = activity.partial if activity is not None else point.partial_any
    corrected = activity.corrected if activity is not None else point.corrected_any
    if partial:
        lines.append("일부 완료(완료한 문항만으로 계산)")
    if corrected:
        lines.append("상담가 정정 반영")
    return "".join(f"\n{line}" for line in lines)


def _style_axes(ax, slots: list, ylabel: str, ylim=(0, 105)) -> None:
    ax.set_xlim(-0.6, max(len(slots) - 0.4, 0.6))
    if ylim:
        ax.set_ylim(*ylim)
    ax.set_ylabel(ylabel, fontsize=fs(9))
    ax.set_xticks(range(len(slots)))
    rotation = 90 if len(slots) > 20 else (45 if len(slots) > 8 else 0)
    ax.set_xticklabels([s.label for s in slots], rotation=rotation, ha="right" if rotation == 45 else "center", fontsize=fs(7 if rotation == 90 else 8))
    ax.tick_params(axis="y", labelsize=fs(8))
    for tick, slot in zip(ax.get_xticklabels(), slots):
        if slot.point is None:
            tick.set_color("#9C9184")
    ax.grid(axis="y", color="#E6E0D6", linewidth=0.6)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)


def _draw_series(canvas: _HoverCanvas, ax, slots: list, values: list, color: str, name: str, texts: list, partial: list, corrected: list,
                 legacy: list) -> None:
    """values[i]가 None이면 점을 찍지 않는다. 선은 값이 있는 점끼리만 잇는다(없는 칸은 건너뛴다)."""
    xs = [i for i, v in enumerate(values) if v is not None]
    ys = [values[i] for i in xs]
    if not xs:
        return
    ax.plot(xs, ys, "-", color=color, linewidth=1.6, alpha=0.9, zorder=2)
    solid = [i for i in xs if not legacy[i]]
    hollow = [i for i in xs if legacy[i]]
    if solid:
        ax.scatter(solid, [values[i] for i in solid], s=46, color=color, marker="o", zorder=3, label=name)
    if hollow:
        ax.scatter(hollow, [values[i] for i in hollow], s=50, facecolors="white", edgecolors=color, linewidths=1.8, marker="s", zorder=3,
                   label=None if solid else name)
    ring = [i for i in xs if partial[i]]
    if ring:
        ax.scatter(ring, [values[i] for i in ring], s=150, facecolors="none", edgecolors=PARTIAL_EDGE, linewidths=1.8, zorder=4)
    star = [i for i in xs if corrected[i]]
    if star:
        ax.scatter(star, [values[i] + 4 for i in star], s=60, color=CORRECTED_COLOR, marker="*", zorder=5)
    for i in xs:
        canvas.add_hover(ax, i, values[i], texts[i])


def _marker_legend_handles() -> list:
    return [Line2D([0], [0], marker="s", color="#555555", markerfacecolor="white", linestyle="", label="이전 기록"),
            Line2D([0], [0], marker="o", markerfacecolor="none", markeredgecolor=PARTIAL_EDGE, markersize=fs(11) * 0.7, linestyle="", label="일부 완료"),
            Line2D([0], [0], marker="*", color=CORRECTED_COLOR, linestyle="", label="상담가 정정 반영")]


def plot_total(canvas: _HoverCanvas, slots: list) -> None:
    fig = canvas.figure
    fig.clear()
    canvas.reset_hover()
    ax = fig.add_subplot(111)
    _style_axes(ax, slots, "세션 총점")
    values, texts, partial, corrected, legacy = [], [], [], [], []
    for slot in slots:
        point = slot.point
        total = None if point is None else point.total
        values.append(total)
        partial.append(bool(point and point.partial_any))
        corrected.append(bool(point and point.corrected_any))
        legacy.append(bool(point and point.kind == "legacy"))
        if point is None or total is None:
            texts.append("")
            continue
        parts = ", ".join(f"{ACTIVITY_NAMES.get(a, a)} {v.score:.0f}" for a, v in point.activities.items() if v.score is not None)
        texts.append(f"{trend.session_title(point)}\n세션 총점 {total:.1f}점\n({parts}){_flags_text(point)}")
    _draw_series(canvas, ax, slots, values, TOTAL_COLOR, "세션 총점", texts, partial, corrected, legacy)
    _finish(ax, slots, values)
    canvas.draw_idle()


def plot_activities(canvas: _HoverCanvas, slots: list, visible: set) -> None:
    fig = canvas.figure
    fig.clear()
    canvas.reset_hover()
    ax = fig.add_subplot(111)
    _style_axes(ax, slots, "활동 점수")
    any_value = False
    for aid in ACTIVITY_NAMES:
        if aid not in visible:
            continue
        values, texts, partial, corrected, legacy = [], [], [], [], []
        for slot in slots:
            point = slot.point
            activity = None if point is None else point.activities.get(aid)
            score = None if activity is None else activity.score
            values.append(score)
            partial.append(bool(activity and activity.partial))
            corrected.append(bool(activity and activity.corrected))
            legacy.append(bool(point and point.kind == "legacy"))
            texts.append("" if score is None else f"{trend.session_title(point)}\n{ACTIVITY_NAMES[aid]} {score:.1f}점{_level_text(activity)}{_flags_text(point, activity)}")
        any_value = any_value or any(v is not None for v in values)
        _draw_series(canvas, ax, slots, values, ACTIVITY_COLORS[aid], ACTIVITY_NAMES[aid], texts, partial, corrected, legacy)
    _finish(ax, slots, [1] if any_value else [], legend_extra=True)
    canvas.draw_idle()


def plot_elements(canvas: _HoverCanvas, slots: list, cfg: dict, visible_elements=None, visible_rt=None) -> None:
    """visible_elements: 그래프에 넣을 요소(SEL/SUS/PRO/MEM), visible_rt: 반응시간 그래프에 넣을 활동. None이면 모두."""
    visible_elements = set(ELEMENT_KEYS) if visible_elements is None else set(visible_elements)
    visible_rt = set(trend.BUTTON_ACTIVITIES) if visible_rt is None else set(visible_rt)
    fig = canvas.figure
    fig.clear()
    canvas.reset_hover()
    top, bottom = fig.subplots(2, 1, gridspec_kw={"height_ratios": [3, 1.4]}, sharex=False)
    _style_axes(top, slots, "요소 지수(높을수록 좋음)")
    names = {k: cfg["elements"][k]["name"] for k in ELEMENT_KEYS}
    unset = set(construct_matrix.unset_elements(cfg=cfg))  # 가중치가 전부 0인 요소: 목록·범례·토글에는 남기고 점은 찍지 않는다
    cache = {id(slot): (slot.point.elements(cfg) if slot.point else {}) for slot in slots}
    any_value = False
    for key in ELEMENT_KEYS:
        if key not in visible_elements:
            continue
        values, texts, partial, corrected, legacy = [], [], [], [], []
        for slot in slots:
            point = slot.point
            element = (cache[id(slot)] or {}).get(key)
            values.append(None if element is None else element["index"])
            partial.append(bool(point and point.partial_any))
            corrected.append(bool(point and point.corrected_any))
            legacy.append(bool(point and point.kind == "legacy"))
            texts.append("" if element is None else
                         f"{trend.session_title(point)}\n{names[key]}\n지수 {element['index']:.0f} (오류 비율 R={element['R']:.3f}){_flags_text(point)}")
        any_value = any_value or any(v is not None for v in values)
        _draw_series(canvas, top, slots, values, ELEMENT_COLORS[key], names[key] + (f" ({_unset_label()})" if key in unset else ""), texts, partial, corrected, legacy)
    if unset & visible_elements:
        top.text(0.5, 0.92, f"{_unset_label()}: " + ", ".join(names[k] for k in ELEMENT_KEYS if k in unset and k in visible_elements),
                 transform=top.transAxes, ha="center", va="center", color="#9C9184", fontsize=fs(9))
    _finish(top, slots, [1] if any_value else [], legend_extra=True)
    # 반응시간(ms): 버튼 활동별로 따로(활동마다 기준이 달라 합치지 않는다)
    _style_axes(bottom, slots, "반응시간(ms)", ylim=None)
    any_rt = False
    for aid in trend.BUTTON_ACTIVITIES:
        if aid not in visible_rt:
            continue
        values, texts, partial, corrected, legacy = [], [], [], [], []
        for slot in slots:
            point = slot.point
            median = None if point is None else point.rt_median(aid)
            values.append(median)
            partial.append(False)
            corrected.append(False)
            legacy.append(bool(point and point.kind == "legacy"))
            texts.append("" if median is None else f"{trend.session_title(point)}\n{ACTIVITY_NAMES[aid]} 반응시간 중앙값 {median:.0f} ms")
        any_rt = any_rt or any(v is not None for v in values)
        _draw_series(canvas, bottom, slots, values, ACTIVITY_COLORS[aid], ACTIVITY_NAMES[aid], texts, partial, corrected, legacy)
    if any_rt:
        bottom.legend(loc="upper right", fontsize=fs(8), frameon=False, ncol=3)
        bottom.set_ylim(bottom=0)
    else:
        bottom.text(0.5, 0.5, "반응시간 자료가 없습니다", transform=bottom.transAxes, ha="center", va="center", color="#9C9184", fontsize=fs(9))
    with warnings.catch_warnings():  # 창이 아주 작을 때 나오는 배치 경고는 무시한다
        warnings.simplefilter("ignore")
        fig.tight_layout()
    canvas.draw_idle()


def _finish(ax, slots: list, values: list, legend_extra: bool = False) -> None:
    if not slots:
        ax.text(0.5, 0.5, "표시할 세션이 없습니다", transform=ax.transAxes, ha="center", va="center", color="#9C9184", fontsize=fs(9))
        return
    if not any(v is not None for v in values):
        ax.text(0.5, 0.5, "점수가 있는 세션이 없습니다", transform=ax.transAxes, ha="center", va="center", color="#9C9184", fontsize=fs(9))
        return
    handles, labels = ax.get_legend_handles_labels()
    handles += _marker_legend_handles()
    ax.legend(handles=handles, loc="lower left", bbox_to_anchor=(0, 1.0), ncol=2 if legend_extra else 3, fontsize=fs(8), frameon=False)


class TrendGraphView(QWidget):
    """계정 하나의 추이. set_user()로 계정을 바꾸고, 보기 모드와 기간을 바꿀 때마다 다시 그린다(점수는 원자료에서 다시 계산)."""

    def __init__(self, data_dir: Path = DATA_DIR, parent=None, today: date | None = None, kind: str = trend.KIND_NORMAL):
        """kind: "normal"(일반 기록만) | "test"(테스트 모드 기록만) | "demo"(시연 모드 기록만). 저장 위치(data_dir)도 종류마다 따로 쓴다."""
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.kind = kind
        self.data_dir = Path(data_dir)
        self.today = today or trend.now_date()
        self.user_id: str | None = None
        self.sessions: list = []
        self.cfg = load_config()
        self.mode = MODE_ACTIVE
        self.range_mode = RANGE_FROM_START
        self.month: tuple[int, int] = (self.today.year, self.today.month)  # 월별을 고르면 기본은 이번 달
        self.visible_activities: set[str] = set(ACTIVITY_NAMES)
        self.visible_elements: set[str] = set(ELEMENT_KEYS)          # 처음에는 모두 체크
        self.visible_rt: set[str] = set(trend.BUTTON_ACTIVITIES)
        self._dirty = {0, 1, 2}  # 아직 새로 그리지 않은 탭(보고 있는 탭만 바로 그린다: 세션이 많아도 느려지지 않게)

        layout = QVBoxLayout(self)
        controls = QHBoxLayout()  # 한 줄이 너무 길어지지 않게 보기 / 기간을 두 줄로 나눈다(창 최소 너비를 키우지 않는다)
        range_controls = QHBoxLayout()
        controls.addWidget(QLabel("보기:"))
        self.active_button = QPushButton("활동한 날만 보기")
        self.all_button = QPushButton("전부 보기")
        group = QButtonGroup(self)
        group.setExclusive(True)
        for button in (self.active_button, self.all_button):
            button.setCheckable(True)
            group.addButton(button)
            controls.addWidget(button)
        self.active_button.setChecked(True)
        controls.addStretch(1)
        range_controls.addWidget(QLabel("기간:"))
        self.range_combo = QComboBox()
        self.range_combo.addItem("처음부터", RANGE_FROM_START)
        self.range_combo.addItem("월별", RANGE_MONTH)
        range_controls.addWidget(self.range_combo)
        self.prev_button = QPushButton("◀ 이전 달")
        self.month_combo = QComboBox()
        self.next_button = QPushButton("다음 달 ▶")
        for widget in (self.prev_button, self.month_combo, self.next_button):
            range_controls.addWidget(widget)
        range_controls.addStretch(1)
        layout.addLayout(controls)
        layout.addLayout(range_controls)
        self.note = QLabel("")
        self.note.setWordWrap(True)
        layout.addWidget(self.note)

        self.tabs = QTabWidget()
        self.total_canvas = _HoverCanvas(Figure(figsize=(8, 4)))
        self.activity_canvas = _HoverCanvas(Figure(figsize=(8, 4)))
        self.element_canvas = _HoverCanvas(Figure(figsize=(8, 5)))
        self.tabs.addTab(self._tab(self.total_canvas), "세션 총점")  # 나중에 하루 한 세션으로 운영하면 "하루 총점"으로 바꾼다
        activity_tab = QWidget()
        box = QVBoxLayout(activity_tab)
        checks = QGridLayout()  # 줄바꿈되도록 3칸씩
        self.activity_checks: dict[str, QCheckBox] = {}
        for number, (aid, name) in enumerate(ACTIVITY_NAMES.items()):
            check = QCheckBox(name)
            check.setChecked(True)
            check.toggled.connect(self._on_activity_toggled)
            self.activity_checks[aid] = check
            checks.addWidget(check, number // 3, number % 3)
        box.addLayout(checks)
        box.addWidget(self.activity_canvas)
        self.tabs.addTab(activity_tab, "활동별 점수")
        element_tab = QWidget()
        element_box = QHBoxLayout(element_tab)
        element_checks = QVBoxLayout()  # 체크박스는 그래프 오른쪽에 세로로 둔다(그래프가 세로 공간을 최대한 쓰도록)
        element_checks.addWidget(QLabel("청각 요소(위 그래프)"))
        self.element_checks: dict[str, QCheckBox] = {}
        supporting_started = False
        for key in ELEMENT_KEYS:
            info = self.cfg['elements'][key]
            if info.get("tier") == "supporting" and not supporting_started:  # 보조 구인은 주 요소와 눈으로 구분한다
                supporting_started = True
                element_checks.addSpacing(6)
                separator = QLabel("보조 구인")
                separator.setStyleSheet("color: #7A8B5A; font-style: italic;")
                element_checks.addWidget(separator)
            check = QCheckBox(info['name'] + (f" ({_unset_label()})" if key in construct_matrix.unset_elements(cfg=self.cfg) else ""))
            if info.get("category"):
                check.setToolTip(f"분류: {info['category']}")  # 범주는 캡션(툴팁)으로만. 표시 이름은 요소 이름 그대로
            check.setChecked(True)
            check.toggled.connect(self._on_element_toggled)
            self.element_checks[key] = check
            element_checks.addWidget(check)
        element_checks.addSpacing(12)
        element_checks.addWidget(QLabel("반응시간(아래 그래프)"))
        self.rt_checks: dict[str, QCheckBox] = {}
        for aid in trend.BUTTON_ACTIVITIES:
            check = QCheckBox(ACTIVITY_NAMES[aid])
            check.setChecked(True)
            check.toggled.connect(self._on_rt_toggled)
            self.rt_checks[aid] = check
            element_checks.addWidget(check)
        element_checks.addStretch(1)
        element_box.addWidget(self.element_canvas, stretch=1)
        element_box.addLayout(element_checks)
        self.tabs.addTab(element_tab, "청각 요소별")
        layout.addWidget(self.tabs, stretch=1)
        self.tabs.currentChanged.connect(self._draw_tab)

        self.active_button.clicked.connect(lambda: self.set_mode(MODE_ACTIVE))
        self.all_button.clicked.connect(lambda: self.set_mode(MODE_ALL))
        self.range_combo.currentIndexChanged.connect(self._on_range_changed)
        self.month_combo.currentIndexChanged.connect(self._on_month_changed)
        self.prev_button.clicked.connect(lambda: self.step_month(-1))
        self.next_button.clicked.connect(lambda: self.step_month(1))
        self._sync_controls()

    @staticmethod
    def _tab(canvas) -> QWidget:
        widget = QWidget()
        QVBoxLayout(widget).addWidget(canvas)
        return widget

    # ------------------------------------------------------------ 상태
    def set_user(self, user_id: str | None) -> None:
        self.user_id = user_id
        self.refresh()

    def refresh(self, use_cache: bool = True) -> None:
        self.sessions = trend.build_sessions(self.user_id, self.data_dir, self.cfg, use_cache, self.kind) if self.user_id else []
        self._fill_months()
        self.redraw()

    def set_mode(self, mode: str) -> None:
        self.mode = mode
        (self.active_button if mode == MODE_ACTIVE else self.all_button).setChecked(True)
        self.redraw()

    def set_range_mode(self, range_mode: str) -> None:
        index = self.range_combo.findData(range_mode)
        self.range_combo.setCurrentIndex(index)  # _on_range_changed가 이어서 처리한다

    def set_month(self, year: int, month: int) -> None:
        self.month = (year, month)
        index = self.month_combo.findData(self.month)
        if index >= 0:
            self.month_combo.blockSignals(True)
            self.month_combo.setCurrentIndex(index)
            self.month_combo.blockSignals(False)
        self.redraw()

    def step_month(self, delta: int) -> None:
        options = [self.month_combo.itemData(i) for i in range(self.month_combo.count())]
        if self.month not in options:
            return
        index = options.index(self.month) + delta
        if 0 <= index < len(options):
            self.set_month(*options[index])

    def _on_range_changed(self, _index: int) -> None:
        self.range_mode = self.range_combo.currentData() or RANGE_FROM_START
        if self.range_mode == RANGE_MONTH:
            self.month = (self.today.year, self.today.month)  # 월별을 고르면 이번 달이 기본
            self._fill_months()
        self._sync_controls()
        self.redraw()

    def _on_month_changed(self, _index: int) -> None:
        data = self.month_combo.currentData()
        if data:
            self.month = tuple(data)
            self.redraw()

    def _on_element_toggled(self, _checked: bool) -> None:
        self.visible_elements = {key for key, check in self.element_checks.items() if check.isChecked()}
        self._dirty.add(2)
        self._draw_tab(self.tabs.currentIndex())

    def _on_rt_toggled(self, _checked: bool) -> None:
        self.visible_rt = {aid for aid, check in self.rt_checks.items() if check.isChecked()}
        self._dirty.add(2)
        self._draw_tab(self.tabs.currentIndex())

    def _on_activity_toggled(self, _checked: bool) -> None:
        self.visible_activities = {aid for aid, check in self.activity_checks.items() if check.isChecked()}
        self.redraw_activities()

    def _fill_months(self) -> None:
        options = trend.month_options(self.sessions, self.today)
        self.month_combo.blockSignals(True)
        self.month_combo.clear()
        for year, month in options:
            self.month_combo.addItem(f"{year}년 {month}월", (year, month))
        index = self.month_combo.findData(self.month)
        self.month_combo.setCurrentIndex(index if index >= 0 else self.month_combo.count() - 1)
        self.month_combo.blockSignals(False)
        data = self.month_combo.currentData()
        if data:
            self.month = tuple(data)

    def _sync_controls(self) -> None:
        monthly = self.range_mode == RANGE_MONTH
        for widget in (self.prev_button, self.month_combo, self.next_button):
            widget.setVisible(monthly)

    # ------------------------------------------------------------ 그리기
    def slots(self) -> list:
        month = self.month if self.range_mode == RANGE_MONTH else None
        return trend.axis_slots(self.sessions, self.mode, self.today, month)

    def redraw(self) -> None:
        """자료가 바뀌었을 때: 안내 문구를 고치고, 지금 보고 있는 탭만 바로 그린다(나머지는 탭을 열 때 그린다)."""
        slots = self.slots()
        scored = [s for s in slots if s.point is not None and s.point.total is not None]
        self.note.setText("" if self.user_id else "계정을 선택하면 추이가 보입니다.")
        if self.user_id and not self.sessions:
            self.note.setText(f"이 계정의 {trend.KIND_LABELS.get(self.kind, '')} 기록이 없습니다.")
        elif self.user_id and slots and not scored:
            self.note.setText("선택한 기간에는 점수가 있는 세션이 없습니다.")
        self._dirty = {0, 1, 2}
        self._draw_tab(self.tabs.currentIndex())

    def redraw_activities(self) -> None:
        self._dirty.add(1)
        self._draw_tab(self.tabs.currentIndex())

    def _draw_tab(self, index: int) -> None:
        if index not in self._dirty:
            return
        self._dirty.discard(index)
        slots = self.slots()
        if index == 0:
            plot_total(self.total_canvas, slots)
        elif index == 1:
            plot_activities(self.activity_canvas, slots, self.visible_activities)
        else:
            plot_elements(self.element_canvas, slots, self.cfg, self.visible_elements, self.visible_rt)

    def draw_all(self) -> None:
        """세 탭을 모두 지금 그린다(화면 밖 탭도). 내보내기나 검사용."""
        for index in range(self.tabs.count()):
            self._draw_tab(index)
