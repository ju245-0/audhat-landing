"""상담가 "채점 결과(참고용 초안)" 화면. 새 채점 체계(config 기반)의 세션 결과.

순서: 원자료 건수가 먼저, 점수는 그 아래 참고 요약. 오류 분포, 요소별 값(SEL/SUS/PRO/MEM), 반응 시간은 가중치와 별도 지표,
판정 보류 확인·정정, 시행별 판정, 테스트 세션 표시. 분류는 엔진이 자동으로 하고, 사람은 보류 확인·정정·검토만 한다.
정정은 원본(scoring.json)을 바꾸지 않고 scoring_corrections.json에 쌓는다.
"""
from __future__ import annotations

from PyQt5.QtWidgets import (
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFormLayout,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QPushButton,
    QScrollArea,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from core.integration.report import ReportContext
from core.scoring import records
from core.constructs import matrix as construct_matrix
from core.constructs.elements import unset_label as _unset_label
from core.scoring.engine import ELEMENT_KEYS, load_config
from core.scoring.session import CORRECTION_CHOICES, INSUFFICIENT, SONG_EXTRA_CHOICES, evaluate

UNSET_LABEL = _unset_label()  # "가중치 미설정"
from report.interpretation_guard import render_observation
from ui.counselor.widgets_common import CaptionLabel, MetricCard, SectionTitle
from ui.counselor_design_tokens import COLOR_ACCENT

NO_RECORD = "채점 기록 없음"
DRAFT_BANNER = "참고용 초안 — 가중치와 크기 값은 검증 전 가설이며 config에서 읽습니다."
TEST_SESSION_BANNER = "테스트 세션 — 주간 결산과 보고서에서 제외됩니다(원자료는 보존)."
ROW_COLUMNS = ["항목", "입력", "정답/원문", "자동 분류", "정정", "비고", ""]


def fmt_ms(value) -> str:
    return "-" if value is None else f"{value:.0f} ms"


def fmt_pct(value) -> str:
    return "-" if value is None else f"{value * 100:.0f}%"


class CorrectionDialog(QDialog):
    def __init__(self, config_activity: str, label: str, parent=None, choices: dict | None = None):
        super().__init__(parent)
        self.setWindowTitle(f"정정 — {label}")
        form = QFormLayout(self)
        self.choice = QComboBox()
        self.choices = choices or CORRECTION_CHOICES[config_activity]
        for name in self.choices:
            self.choice.addItem(name)
        self.note = QLineEdit()
        form.addRow("정정할 분류", self.choice)
        form.addRow("사유(선택)", self.note)
        buttons = QDialogButtonBox(QDialogButtonBox.Ok | QDialogButtonBox.Cancel)
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        form.addRow(buttons)


class ScoringScreen(QWidget):
    def __init__(self, ctx: ReportContext, repository, parent=None, cfg: dict | None = None):
        super().__init__(parent)
        self.ctx, self.repository = ctx, repository
        self.cfg = cfg or load_config()
        self.folder = repository.session_folder(ctx.user_id, ctx.activity_id, ctx.session_id) if repository else None
        self.parts = records.record_parts(self.folder) if self.folder else []
        self.part = 1  # 노래 속 단어는 곡마다 채점 기록이 있다: 지금 보는 곡 번호
        self.record = records.load_record(self.folder, self.part) if self.folder else None
        self.evaluation: dict | None = None
        self.song_combo: QComboBox | None = None
        outer = QVBoxLayout(self)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer.addWidget(scroll)
        self.body = QWidget()
        self.body_layout = QVBoxLayout(self.body)
        scroll.setWidget(self.body)
        self.rows_table: QTableWidget | None = None
        self.refresh()

    # ------------------------------------------------------------ 데이터
    def current_corrections(self) -> list[dict]:
        return records.effective_corrections(records.load_correction_log(self.folder, self.part)) if self.folder else []

    def select_part(self, part: int) -> None:
        """곡 선택(여러 곡이 있는 세션). 선택한 곡의 기록으로 화면을 다시 그린다."""
        if part in self.parts and part != self.part:
            self.part = part
            self.record = records.load_record(self.folder, part)
            self.refresh()

    def _song_title(self, part: int) -> str:
        record = records.load_record(self.folder, part) or {}
        pack = record.get("audio_pack") or {}
        return f"곡 {part} — {pack.get('id', '음원 팩 정보 없음')}"

    def apply_correction(self, item: str, kind: str, codes: list[str] | None = None, note: str = "") -> None:
        """상담가 정정/확정을 저장하고 화면을 다시 그린다. 원본 기록은 바뀌지 않는다."""
        records.add_correction(self.folder, item=item, kind=kind, codes=codes, note=note, part=self.part)
        self.refresh()

    # ------------------------------------------------------------ 그리기
    def _clear(self) -> None:
        while self.body_layout.count():
            child = self.body_layout.takeAt(0)
            widget = child.widget()
            if widget is not None:
                widget.deleteLater()
            elif child.layout() is not None:
                self._drop_layout(child.layout())

    def _drop_layout(self, layout) -> None:
        while layout.count():
            child = layout.takeAt(0)
            if child.widget() is not None:
                child.widget().deleteLater()

    def refresh(self) -> None:
        self._clear()
        self.rows_table = None
        layout = self.body_layout
        layout.addWidget(SectionTitle("채점 결과 (참고용 초안)"))
        layout.addWidget(CaptionLabel(DRAFT_BANNER))
        self.song_combo = None
        if len(self.parts) > 1:  # 한 세션에 곡이 여러 개: 곡별 기록을 고른다
            self.song_combo = QComboBox()
            for part in self.parts:
                self.song_combo.addItem(self._song_title(part), part)
            self.song_combo.setCurrentIndex(self.parts.index(self.part))
            self.song_combo.currentIndexChanged.connect(lambda index: self.select_part(self.song_combo.itemData(index)))
            layout.addWidget(CaptionLabel(f"이 세션에는 곡이 {len(self.parts)}개 있어요. 곡별로 채점 결과를 볼 수 있어요."))
            layout.addWidget(self.song_combo)
        if self.record is None:
            layout.addWidget(CaptionLabel(f"{NO_RECORD}: 이 세션에는 새 채점 기록이 저장되어 있지 않습니다."))
            layout.addStretch(1)
            return
        ev = self.evaluation = evaluate(self.cfg, self.record, self.current_corrections())
        info = self.record["config"]
        layout.addWidget(CaptionLabel(f"config {info['version']} ({info['status']}) · 음원 팩 "
                                      + (f"{self.record['audio_pack']['id']} / {self.record['audio_pack']['version']}"
                                         if self.record.get("audio_pack") else "없음(실시간 음성)")))
        if self.record.get("test_mode"):
            layout.addWidget(CaptionLabel(TEST_SESSION_BANNER))
        self._song_info(ev)
        self._raw_counts(ev)
        self._song_summary(ev)
        self._flag_summary(ev)
        self._error_distribution(ev)
        self._elements(ev)
        self._reaction_time(ev)
        self._summary_score(ev)
        self._segments(ev)
        self._quality(ev)
        self._holds(ev)
        self._item_rows(ev)
        self._song_timeline(ev)
        layout.addWidget(CaptionLabel(self.cfg["report"]["disclaimer"].strip()))
        layout.addStretch(1)

    SONG_LABELS = {"HIT": "hit 정반응", "LAT": "late 늦은 정반응", "OMI": "miss 누락", "COM": "추가 입력", "CNT": "등장 횟수 보고 오차"}

    FLAG_LABELS = {"SHT": "횟수 부족", "INS": "횟수 초과", "NEG": "부정 위반(누르지 마 자리에 누름)", "WRG": "다른 키", "EXT": "추가 입력(어느 지시에도 속하지 않음)",
                   "NRS": "무응답", "TDL": "지시 구분(Space) 오류 (설명용)", "자기수정": "자기 수정 (참고용, 오답 유지)"}

    def _label(self, code: str) -> str:
        if self.record.get("config_activity") == "song_word" and code in self.SONG_LABELS:
            return self.SONG_LABELS[code]
        if self.record.get("config_activity") == "flag_game" and code in self.FLAG_LABELS:
            return self.FLAG_LABELS[code]
        return self.cfg["error_types"].get(code, {}).get("label", code) if code != "HIT" else "정반응"

    def _raw_counts(self, ev: dict) -> None:
        self.body_layout.addWidget(SectionTitle("원자료 건수"))
        grid = QGridLayout()
        self.raw_cards: dict[str, MetricCard] = {}
        for i, (code, n) in enumerate(ev["counts"].items()):
            suffix = " (점수 제외)" if code in ("INP", "UNA", "ALN", "STT", "TDL", "자기수정") else ""
            card = MetricCard(str(n), f"{code} {self._label(code)}{suffix}", is_reference=code in ("INP", "UNA", "ALN", "STT", "TDL", "자기수정"))
            self.raw_cards[code] = card
            grid.addWidget(card, i // 4, i % 4)
        self.body_layout.addLayout(grid)
        extra = ev.get("report_extra")
        if extra:
            self.report_label = CaptionLabel(self._report_text(extra, ev))
            self.body_layout.addWidget(self.report_label)

    def _flag_summary(self, ev: dict) -> None:
        """지시키 누르기: 문항 정답률(= 활동 점수)과 따로 보는 하위 지표(오류 유형별 건수, 자기 수정, 첫 반응 정확 비율)."""
        m = ev.get("flag_metrics")
        if not m:
            return
        self.body_layout.addWidget(SectionTitle("문항 정답률과 하위 지표"))
        accuracy = "-" if m["accuracy"] is None else f"{m['accuracy']:.0f}%"
        self.flag_accuracy_label = CaptionLabel(f"문항 정답률 {accuracy} = 정답 문항 {m['correct']} ÷ 전체 문항 {m['items']} (누른 키 순서가 정답과 정확히 같을 때만 정답, 고쳐 눌러도 오답)")
        self.body_layout.addWidget(self.flag_accuracy_label)
        e = m["error_counts"]
        first = "-" if m["first_correct_rate"] is None else f"{m['first_correct_rate'] * 100:.0f}%"
        self.flag_extra_label = CaptionLabel(
            f"오류 유형별 건수 SHT {e['SHT']} · INS {e['INS']} · NEG {e['NEG']} · WRG {e['WRG']} · 추가 입력 {e['EXT']} · 무응답 {e['NRS']} · "
            f"자기 수정 {m['self_corrections']}건(참고) · 첫 반응 정확 비율 {first} · 지시 구분 오류 {m['delimiter_errors']}건(점수 제외)")
        self.body_layout.addWidget(self.flag_extra_label)

    def _song_summary(self, ev: dict) -> None:
        """노래 속 단어 찾기: 정답률(= 활동 점수), 보고 정확도(정답률과 따로), hit·late 반응시간 중앙값(정답률과 따로)."""
        m = ev.get("song_metrics")
        if not m:
            return
        self.body_layout.addWidget(SectionTitle("정답률과 따로 보는 값"))
        accuracy = "-" if m["accuracy"] is None else f"{m['accuracy']:.0f}%"
        self.song_accuracy_label = CaptionLabel(
            f"정답률 {accuracy} = (hit {m['hit']} + late 가중치 x late {m['late']}) ÷ (정답 {m['targets']} + 추가 입력 {m['extra']}) · miss {m['miss']}")
        self.body_layout.addWidget(self.song_accuracy_label)
        report = "보고 없음" if m["report_accuracy"] is None else f"{m['report_accuracy'] * 100:.0f}%"
        hit_rt = "-" if m["rt_hit_median"] is None else f"{m['rt_hit_median']:.0f} ms"
        late_rt = "-" if m["rt_late_median"] is None else f"{m['rt_late_median']:.0f} ms"
        self.song_extra_label = CaptionLabel(f"보고 정확도 {report} (정답률에 넣지 않음) · 반응시간 중앙값 hit {hit_rt} · late {late_rt} (정답률에 넣지 않음)")
        self.body_layout.addWidget(self.song_extra_label)

    @staticmethod
    def _report_text(extra: dict, ev: dict) -> str:
        status = (ev.get("song") or {}).get("report") or {}
        if extra.get("R") is None:
            return f"사후 보고: 보고 없음({status.get('status', '-')}) · 실제 목표 단어 수 N={extra.get('N')} · 보고 정확도는 정답률과 따로 표시 (실시간 입력과 분리해 저장)"
        return (f"사후 보고: 보고 R={extra['R']} · 실제 N={extra['N']} · R−N={extra['signed']:+d} · |R−N|={extra['abs']} · 입력 수 B={extra['B']} · "
                f"B−R={extra['press_minus_report']:+d} · |B−R|={extra['abs_press_minus_report']} (R−N·B−R은 기록만) · 보고 오차 크기 {extra['size']:.2f} · 보고 정확도 {(1 - extra['size']) * 100:.0f}%")

    def _song_info(self, ev: dict) -> None:
        song = ev.get("song")
        if not song:
            return
        params, pack = song["params"], song.get("pack") or {}
        marks = []
        if params.get("response_window_temporary"):
            marks.append("hit 범위 길이")
        if params.get("late_tolerance_temporary"):
            marks.append("late 범위 길이")
        text = (f"hit 범위 {params.get('window_ms')} ms · late 범위 {params.get('late_tol_ms')} ms · 마지막 반응 대기 {params.get('grace_ms')} ms · "
                f"음원 팩 {pack.get('id')} {pack.get('version')} ({'사람이 확인함' if pack.get('verified') else '검증 전'})")
        self.song_params_label = CaptionLabel(text)
        self.body_layout.addWidget(self.song_params_label)
        if marks:
            self.temporary_label = CaptionLabel(f"임시값(미확정): {', '.join(marks)} — 확정되면 같은 기록을 다시 계산해야 합니다.")
            self.body_layout.addWidget(self.temporary_label)
        if pack.get("placeholder"):
            self.body_layout.addWidget(CaptionLabel("임시 값, 점수 의미 없음"))

    def _error_distribution(self, ev: dict) -> None:
        self.body_layout.addWidget(SectionTitle("오류 분포"))
        dist = ev["error_distribution"]
        total = sum(dist.values())
        table = QTableWidget(len(dist), 3)
        table.setHorizontalHeaderLabels(["오류 유형", "건수", "비율"])
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        for r, (code, n) in enumerate(sorted(dist.items(), key=lambda kv: -kv[1])):
            for c, text in enumerate((f"{code} {self._label(code)}", str(n), fmt_pct(n / total) if total else "-")):
                table.setItem(r, c, QTableWidgetItem(text))
        table.setMaximumHeight(40 + 28 * max(1, len(dist)))
        self.error_table = table
        self.body_layout.addWidget(table if dist else CaptionLabel("기록된 오류 없음"))

    def _elements(self, ev: dict) -> None:
        self.body_layout.addWidget(SectionTitle("요소별 값 (관찰 대상 기능·수행 요소, 참고용 초안)"))
        el = ev["elements"]
        table = QTableWidget(len(ELEMENT_KEYS), 5)
        table.setHorizontalHeaderLabels(["요소", "오류 부담 L", "최대 가능 부담 X", "오류 비율 R=L/X", "참고 지수"])
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        unset = set(construct_matrix.unset_elements(cfg=self.cfg))
        for r, key in enumerate(ELEMENT_KEYS):
            name = self.cfg["elements"][key]["name"]
            if key in unset:
                cells = [name] + [UNSET_LABEL] * 4  # v2: 가중치가 전부 0인 요소는 점수·0점 대신 "가중치 미설정"
            elif ev["insufficient"] or el["L"] is None or not el["X"][key]:
                cells = [name, INSUFFICIENT, INSUFFICIENT, INSUFFICIENT, INSUFFICIENT]
            else:
                ratio = el["R"][key]
                cells = [name, f"{el['L'][key]:.2f}", f"{el['X'][key]:.2f}", "-" if ratio is None else f"{ratio:.3f}",
                         "-" if ratio is None else f"{100 * (1 - min(1, ratio)):.0f}"]
            for c, text in enumerate(cells):
                item = QTableWidgetItem(text)
                if c == 0 and self.cfg["elements"][key].get("category"):
                    item.setToolTip(f"분류: {self.cfg['elements'][key]['category']}")  # 범주는 캡션(툴팁). 표시 이름은 요소 이름 그대로
                if c == 0 and self.cfg["elements"][key].get("tier") == "supporting":
                    item.setToolTip("보조 구인: 주 요소와 구분하며 모든 활동에 걸쳐 나타남")
                    font = item.font()
                    font.setItalic(True)  # 보조 구인은 주 요소와 눈으로 구분한다(이름은 그대로)
                    item.setFont(font)
                table.setItem(r, c, item)
        table.setMaximumHeight(40 + 28 * len(ELEMENT_KEYS))
        self.element_table = table
        self.body_layout.addWidget(table)
        self.body_layout.addWidget(CaptionLabel("오류 비율을 먼저 보고 참고 지수는 보조로만 봅니다. 하나의 오류가 여러 요소와 관련될 수 있어 가중치로 나눠 반영합니다."))

    def _reaction_time(self, ev: dict) -> None:
        self.body_layout.addWidget(SectionTitle("반응 시간 (요소 가중치와 별도 지표)" if not ev.get("song_metrics") else "반응 시간 (요소 가중치·정답률과 별도 지표)"))
        rt = ev["rt"]
        cv = rt.get("cv")
        text = (f"n={rt['n']} · 중앙값 {fmt_ms(rt.get('median'))} · 범위 {fmt_ms(rt.get('min'))} ~ {fmt_ms(rt.get('max'))} · "
                f"변동성(CV) {'-' if cv is None else f'{cv:.2f}'}")
        if rt.get("note") and cv is None:
            text += f" · {rt['note']}"
        self.rt_label = CaptionLabel(text)
        self.body_layout.addWidget(self.rt_label)
        if rt.get("record_only"):
            self.body_layout.addWidget(CaptionLabel("발화 시작 지연은 기록만 하며 점수·요소·주간 집계에 쓰지 않습니다."))
        elif ev["score"] and ev["score"]["rt_penalty"] is not None:
            self.body_layout.addWidget(CaptionLabel(f"활동 요약 점수에는 반응 속도 부담 {ev['score']['rt_penalty']:.2f}이 일부 반영됩니다(config rt_scoring)."))
        elif ev.get("song_metrics"):
            self.body_layout.addWidget(CaptionLabel("반응 시간은 정답률에 넣지 않고 hit·late 중앙값을 따로 보여 줍니다."))

    def _summary_score(self, ev: dict) -> None:
        self.body_layout.addWidget(SectionTitle("활동 요약 점수 (참고 요약)" if not ev.get("song_metrics") else "활동 점수 = 정답률 (곡이 여러 개면 곡별 정답률의 평균)"))
        if ev["insufficient"] or not ev["score"]:
            self.score_label = CaptionLabel(ev["insufficient"] or INSUFFICIENT)
        else:
            text = f"{ev['score']['S']:.1f}점 (참고용 초안)"
            if ev["corrections_applied"] and ev["auto_score"] is not None and abs(ev["auto_score"] - ev["score"]["S"]) > 0.05:
                text += f" · 자동 분류만 반영하면 {ev['auto_score']:.1f}점"
            self.score_label = CaptionLabel(text)
        self.body_layout.addWidget(self.score_label)
        self.body_layout.addWidget(CaptionLabel("점수는 원자료와 요약 지표를 대신하지 않습니다. 유효 기회 수 n=" + str(ev["n"])))

    def _segments(self, ev: dict) -> None:
        seg = ev.get("segments")
        if not seg:
            return
        self.body_layout.addWidget(SectionTitle("지속적 주의 보조 지표 (오류 가중 합산과 별도)"))
        for s in seg:
            extra = f" · 추가 입력 {s['extra_inputs']}회" if "extra_inputs" in s else ""
            self.body_layout.addWidget(CaptionLabel(f"{s['name']}: n={s['n']} · 정확도 {fmt_pct(s['accuracy'])} · 누락률 {fmt_pct(s['omission_rate'])}{extra}"))
        self.body_layout.addWidget(CaptionLabel("구간별 기회 수가 적으면 비율이 크게 흔들립니다. 지속적 주의 저하로 단정하지 않습니다."))

    def _quality(self, ev: dict) -> None:
        q = ev["quality"]
        lines = [f"{k}: {v}" for k, v in q["flags"].items() if k != "aln_rate"] + q["notes"]
        if not lines:
            return
        self.body_layout.addWidget(SectionTitle("품질 플래그 (점수에서 제외)"))
        for line in lines:
            passed = render_observation(line)
            if passed:
                self.body_layout.addWidget(CaptionLabel(passed))

    def _holds(self, ev: dict) -> None:
        holds = [r for r in ev["rows"] if r.get("hold")]
        self.hold_buttons: dict[str, tuple[QPushButton, QPushButton]] = {}
        if not holds:
            return
        self.body_layout.addWidget(SectionTitle("판정 보류 (STT 신뢰도 낮음) — 확인이 필요합니다"))
        self.body_layout.addWidget(CaptionLabel("확정하면 그 문장을 자동 채점에 포함하고, 정정하면 선택한 분류로 바꿉니다. 원본 자동 분류는 보존됩니다."))
        for row in holds:
            line = QHBoxLayout()
            line.addWidget(QLabel(f"{row['label']} · 신뢰도 {row.get('confidence')} · 원문 {row['expected']} / STT {row['input']}"))
            confirm, correct = QPushButton("확정(자동 채점에 포함)"), QPushButton("정정")
            confirm.clicked.connect(lambda _c=False, it=row["item"]: self.apply_correction(it, "confirm_hold", note="판정 보류 확인"))
            correct.clicked.connect(lambda _c=False, r=row: self._open_dialog(r))
            line.addWidget(confirm)
            line.addWidget(correct)
            line.addStretch(1)
            self.hold_buttons[row["item"]] = (confirm, correct)
            wrapper = QWidget()
            wrapper.setLayout(line)
            self.body_layout.addWidget(wrapper)

    def _open_dialog(self, row: dict) -> None:
        choices = SONG_EXTRA_CHOICES if row.get("extra") else None  # 노래 속 단어 찾기의 추가 입력: 유지하거나 점수에서 제외
        dialog = CorrectionDialog(self.record["config_activity"], row["label"], self, choices)
        if dialog.exec_() == QDialog.Accepted:
            codes = dialog.choices[dialog.choice.currentText()]
            self.apply_correction(row["item"], "set_outcome", codes=codes, note=dialog.note.text())

    def _song_timeline(self, ev: dict) -> None:
        """노래 속 단어 찾기: 이 곡의 정답 시각·hit/late 범위·실제 누른 시점 그림(곡을 바꾸면 그 곡의 그림)."""
        song = ev.get("song")
        if not song:
            return
        from ui.counselor.song_timeline import data_from_rows, timeline_panel

        params = song["params"]
        title = f"곡 {self.part} ({(song.get('pack') or {}).get('id', '')})" if getattr(self, "part", None) else "이 곡"
        self.song_timeline_panel = timeline_panel([data_from_rows(title, ev["rows"], params.get("window_ms"), params.get("late_tol_ms"))], "정답 타이밍")
        self.body_layout.addWidget(self.song_timeline_panel)

    def _item_rows(self, ev: dict) -> None:
        self.body_layout.addWidget(SectionTitle("시행별 판정 (엔진 자동 분류 / 상담가 정정)"))
        rows = ev["rows"]
        table = QTableWidget(len(rows), len(ROW_COLUMNS))
        table.setHorizontalHeaderLabels(ROW_COLUMNS)
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        self.correct_buttons: dict[str, QPushButton] = {}
        for r, row in enumerate(rows):
            corr = row.get("correction")
            corrected = "" if not corr else ("+".join(corr["codes"]) or "오류 없음")
            cells = [row["label"], str(row["input"]), str(row.get("expected", "")), row["auto"], corrected, row.get("note", "")]
            for c, text in enumerate(cells):
                table.setItem(r, c, QTableWidgetItem(text))
            button = QPushButton("정정")
            button.clicked.connect(lambda _c=False, rr=row: self._open_dialog(rr))
            table.setCellWidget(r, len(ROW_COLUMNS) - 1, button)
            self.correct_buttons[row["item"]] = button
        table.resizeColumnsToContents()
        table.setMinimumHeight(min(360, 60 + 28 * max(1, len(rows))))
        self.rows_table = table
        self.body_layout.addWidget(table)
