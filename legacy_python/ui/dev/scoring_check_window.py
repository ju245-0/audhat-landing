"""기록 저장(검증) 화면 — 개발 모드에서만 보이는 확인용 창(audhat_record_check.html의 PyQt 판).

활동별 예시 입력을 넣고 엔진 자동 분류 -> 원자료 건수 -> 점수·요소별 값이 설계대로 나오는지 눈으로 확인한다.
"JS 엔진과 비교"는 같은 입력을 audhat_engine.js(QJSEngine)에도 넣어 결과가 같은지 보여 준다.
저장은 data/dev_scoring_check/ 에만 쓰고, 앱의 실제 기록·주간 결산에는 들어가지 않는다.
"""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from PyQt5.QtWidgets import (
    QFormLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QPlainTextEdit,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)

from core.scoring.dev_check import ACT_ORDER, SAMPLES, compute, is_dev_mode, latest_song_record, parse_inputs, song_fields_from_raw
from core.scoring.engine import ELEMENT_KEYS, REPO_ROOT, load_config

SAVE_DIR = REPO_ROOT / "data" / "dev_scoring_check"
DEV_ONLY_TEXT = "개발 모드에서만 열립니다(--dev 또는 AUDHAT_DEV=1)."
# 화면 입력칸: (키, 라벨, 여러 줄 여부)
FIELDS = {
    "voice_react": [("ref", "기준 목소리", False), ("win", "정상 구간 끝 (ms)", False), ("late", "늦은 구간 끝 (ms)", False),
                    ("utt", "발화: 한 줄에 '화자 시작ms'", True), ("press", "입력: 한 줄에 '키 시각ms'", True)],
    "song_word": [("win", "hit 범위 (ms)", False), ("tol", "late 범위 (ms)", False), ("dur", "곡 길이 (ms)", False),
                  ("targets", "목표 단어 시각", True), ("press", "버튼 입력 시각", True), ("rep", "사후 보고(비우면 없음)", False)],
    "flag_game": [("lines", "한 줄에 '지시 > 응답 @RT' (예: 청2 !백 > 청청/ @640)", True)],
    "repeat_say": [("lines", "한 줄에 '원문 | 응답 | 신뢰도 | 지연ms'", True)],
    "memory_answer": [("lines", "한 줄에 '질문유형 | 허용답(쉼표) | 응답 | 지연ms | 검토'", True)],
}


class _ActivityTab(QWidget):
    def __init__(self, cfg: dict, config_aid: str, parent=None):
        super().__init__(parent)
        self.cfg, self.config_aid = cfg, config_aid
        self.inputs: dict[str, QWidget] = {}
        outer = QVBoxLayout(self)
        form = QFormLayout()
        for key, label, multi in FIELDS[config_aid]:
            if multi:
                widget = QPlainTextEdit()
                widget.setPlainText(str(SAMPLES[config_aid][key]))
                widget.setMaximumHeight(90)
            else:
                widget = QLineEdit()
                widget.setText(str(SAMPLES[config_aid][key]))
            form.addRow(label, widget)
            self.inputs[key] = widget
        outer.addLayout(form)
        buttons = QHBoxLayout()
        self.compute_button = QPushButton("분류 · 계산")
        self.compare_button = QPushButton("JS 엔진과 비교")
        self.save_button = QPushButton("기록 저장(개발용)")
        self.compute_button.clicked.connect(self.run)
        self.compare_button.clicked.connect(self.compare)
        self.save_button.clicked.connect(self.save)
        for button in (self.compute_button, self.compare_button, self.save_button):
            buttons.addWidget(button)
        if config_aid == "song_word":  # 앱이 실제로 수집한 기록을 같은 형식으로 불러와 본다
            self.load_button = QPushButton("최근 수집 기록 불러오기")
            self.load_button.clicked.connect(self.load_collected)
            buttons.addWidget(self.load_button)
        buttons.addStretch(1)
        outer.addLayout(buttons)
        self.status = QLabel("")
        self.counts = QLabel("")
        self.score = QLabel("")
        self.compare_label = QLabel("")
        self.rows = QTableWidget()
        self.elements = QTableWidget(len(ELEMENT_KEYS), 4)
        self.elements.setHorizontalHeaderLabels(["요소", "L", "X", "R"])
        for widget in (self.status, self.counts, self.rows, self.score, self.elements, self.compare_label):
            outer.addWidget(widget)
        self.evaluation: dict | None = None
        self.run()

    def fields(self) -> dict:
        return {key: (w.toPlainText() if isinstance(w, QPlainTextEdit) else w.text()) for key, w in self.inputs.items()}

    def run(self) -> None:
        try:
            result = compute(self.cfg, self.config_aid, self.fields())
        except Exception as error:  # noqa: BLE001 - 입력 오류를 화면에 보여 준다
            self.status.setText(f"입력 오류: {error}")
            return
        ev = self.evaluation = result["evaluation"]
        self.raw = result["raw"]
        self.status.setText("참고용 초안 · 원자료 건수가 먼저, 점수는 참고 요약입니다.")
        self.counts.setText("원자료 건수: " + " · ".join(f"{k} {v}" for k, v in ev["counts"].items()))
        rows = ev["rows"]
        self.rows.setColumnCount(5)
        self.rows.setHorizontalHeaderLabels(["항목", "입력", "정답/원문", "자동 분류", "비고"])
        self.rows.setRowCount(len(rows))
        for r, row in enumerate(rows):
            for c, text in enumerate((row["label"], row["input"], row.get("expected", ""), row["auto"], row.get("note", ""))):
                self.rows.setItem(r, c, QTableWidgetItem(str(text)))
        if ev["insufficient"] or not ev["score"]:
            self.score.setText(ev["insufficient"] or "자료 부족")
        else:
            rt = ev["rt"]
            self.score.setText(f"활동 요약 점수 {ev['score']['S']:.1f} (참고용) · 오류 부담 B={ev['score']['B']} · 유효 기회 n={ev['n']} · "
                               f"RT 중앙값 {rt.get('median')} (n={rt['n']})")
        el = ev["elements"]
        for r, key in enumerate(ELEMENT_KEYS):
            if el["L"] is None:
                cells = [key, "자료 부족", "자료 부족", "자료 부족"]
            else:
                ratio = el["R"][key]
                cells = [key, f"{el['L'][key]:.3f}", f"{el['X'][key]:.3f}", "-" if ratio is None else f"{ratio:.3f}"]
            for c, text in enumerate(cells):
                self.elements.setItem(r, c, QTableWidgetItem(text))

    def load_collected(self, data_dirs=None) -> bool:
        from core.integration.storage import DATA_DIR
        from core.integration.test_mode import default_test_root

        record = latest_song_record(data_dirs or [DATA_DIR, default_test_root() / "data"])
        if record is None:
            self.status.setText("수집된 노래 속 단어 찾기 기록이 없습니다.")
            return False
        for key, value in song_fields_from_raw(record["raw"]).items():
            widget = self.inputs[key]
            widget.setText(str(value)) if isinstance(widget, QLineEdit) else widget.setPlainText(str(value))
        self.run()
        self.status.setText(f"수집 기록 {record['session_id']}을 불러왔습니다(팩 {record['audio_pack']['id'] if record.get('audio_pack') else '-'}).")
        return True

    def compare(self) -> None:
        from core.scoring.js_engine import compare_classifier

        try:
            differences = compare_classifier(self.cfg, self.config_aid, parse_inputs(self.config_aid, self.fields()))
        except Exception as error:  # noqa: BLE001
            self.compare_label.setText(f"비교 실패: {error}")
            return
        self.compare_label.setText("JS 엔진과 결과가 같음" if not differences else "JS 엔진과 다름: " + "; ".join(differences[:5]))

    def save(self) -> Path | None:
        if self.evaluation is None:
            return None
        SAVE_DIR.mkdir(parents=True, exist_ok=True)
        path = SAVE_DIR / "records.json"
        data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
        data.append({"saved_at": datetime.now().isoformat(), "activity": self.config_aid, "fields": self.fields(), "test": True})
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        self.status.setText(f"개발용 기록 {len(data)}건 저장됨 ({path.name}) — 앱의 실제 기록·주간 결산과 분리됩니다.")
        return path


class ScoringCheckWindow(QWidget):
    def __init__(self, parent=None, cfg: dict | None = None):
        super().__init__(parent)
        self.setWindowTitle("AUDHAT - 기록 저장(검증) · 개발용")
        self.resize(1000, 800)
        self.cfg = cfg or load_config()
        layout = QVBoxLayout(self)
        layout.addWidget(QLabel("개발 모드 전용 · 활동별 분류와 점수가 설계대로 나오는지 확인합니다. 참고용 초안."))
        self.tabs = QTabWidget()
        self.activity_tabs: dict[str, _ActivityTab] = {}
        for aid in ACT_ORDER:
            tab = _ActivityTab(self.cfg, aid)
            self.activity_tabs[aid] = tab
            self.tabs.addTab(tab, self.cfg["activities"][aid]["label"])
        layout.addWidget(self.tabs)


def open_if_dev(parent=None) -> ScoringCheckWindow | None:
    """개발 모드가 아니면 열지 않는다."""
    if not is_dev_mode():
        return None
    window = ScoringCheckWindow(parent)
    window.show()
    return window
