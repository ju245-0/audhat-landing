"""상담가 "전체" 탭(최소 구현). 활동 간 점수 합산·순위는 만들지 않으므로 점수 열이 없다."""
from __future__ import annotations

from PyQt5.QtWidgets import QGroupBox, QLabel, QScrollArea, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from core.integration.overall import OverallSummary
from ui.typography import css
from ui.counselor.report_adapter import NO_RECORD_TEXT

STATUS_LABELS = {"completed": "완료", "partial": "일부만 수행", "aborted": "중단", "not_done": "수행 기록 없음",
                 "test_partial": "(테스트·부분)", "test_completed": "(테스트)"}
CAPTION = "활동별 기록을 나란히 보여 주는 화면입니다. 활동 간 점수 합산이나 순위는 제공하지 않습니다."


def _table(headers: list[str], rows: list[list[str]]) -> QTableWidget:
    table = QTableWidget(len(rows), len(headers))
    table.setHorizontalHeaderLabels(headers)
    table.setEditTriggers(QTableWidget.NoEditTriggers)
    for r, row in enumerate(rows):
        for c, value in enumerate(row):
            table.setItem(r, c, QTableWidgetItem(value))
    table.resizeColumnsToContents()
    table.setMinimumHeight(min(320, 40 + 28 * max(1, len(rows))))
    return table


def _group(title: str, *widgets: QWidget) -> QGroupBox:
    box = QGroupBox(title)
    layout = QVBoxLayout(box)
    for widget in widgets:
        layout.addWidget(widget)
    return box


def _label(text: str) -> QLabel:
    label = QLabel(text)
    label.setWordWrap(True)
    return label


class OverallScreen(QScrollArea):
    def __init__(self, summary: OverallSummary, parent=None):
        super().__init__(parent)
        self.summary = summary
        self.setWidgetResizable(True)
        body = QWidget()
        layout = QVBoxLayout(body)
        names = summary.display_names

        title = QLabel(f"전체 · {summary.user_id}")
        title.setStyleSheet(css("heading", True))
        layout.addWidget(title)
        layout.addWidget(_label(CAPTION))

        # 1. 오늘/주기의 활동 구성과 완료 분량
        rows = [[r.date + (" (오늘)" if r.is_today else ""), f"{r.day_index}일차", r.display_name,
                 STATUS_LABELS.get(r.status, r.status),
                 f"{r.completed_blocks}/{r.planned_blocks} 블록" if r.planned_blocks is not None else NO_RECORD_TEXT]
                for r in summary.day_rows]
        layout.addWidget(_group(
            f"{summary.cycle_index}주기 활동 구성과 완료 분량 (주기 = 계획된 {summary.cycle_days}일)",
            _table(["날짜", "일차", "활동", "상태", "완료 분량"], rows) if rows else _label("아직 계획된 날이 없음")))

        # 2. planner 배분표
        rows = [[r.display_name, f"{r.lower_bound:.1f}", str(r.lower_bound_days), str(r.planned_days),
                 str(r.completed_days), f"{r.remaining:.1f}"] for r in summary.planner_rows]
        layout.addWidget(_group(
            "planner 배분표 (하한선은 주기 안에서 최소로 배정할 날 수)",
            _table(["활동", "하한선(소수)", "하한선(일)", "계획된 날", "완료한 날", "남은 하한선"], rows)))

        # 3. 선호 선택 기록
        history = [[h["date"], ", ".join(names.get(a, a) for a in h["today"]),
                    ", ".join(names.get(a, a) for a in h["options"]), names.get(h["chosen"], h["chosen"])]
                   for h in summary.preference_history]
        status = [f"{names.get(a, a)}: 연속 선택 {n}회"
                  + (f" · 선택지에서 제외 중(남은 기회 {summary.preference_exclusions[a]})"
                     if summary.preference_exclusions.get(a) else "")
                  for a, n in summary.preference_streaks.items() if n or summary.preference_exclusions.get(a)]
        extra = [_label("\n".join(status))] if status else []
        layout.addWidget(_group(
            "선호 선택 기록 (사용자가 고른 가장 마음에 드는 활동, 참고 자료)",
            _table(["날짜", "오늘의 활동", "선택지", "선택"], history) if history else _label("선택 기록이 없음"),
            *extra))

        # 4. 참여도·참여 자기보고 요약(가드 통과 문구만)
        layout.addWidget(_group("참여도·참여 자기보고 요약", *[_label(line) for line in summary.selfreport_lines]))

        # 5. 활동별 데이터 품질 요약
        rows = []
        for q in summary.quality_rows:
            counts = " · ".join(f"{STATUS_LABELS.get(k, k)} {v}" for k, v in q.status_counts.items()) or "-"
            rows.append([q.display_name, str(q.sessions), counts, str(q.total_trials), str(q.invalid_trials),
                         "미지원" if q.low_confidence_trials is None else str(q.low_confidence_trials),
                         str(q.analysis_failures), " / ".join(q.warnings) or "-"])
        layout.addWidget(_group(
            "활동별 데이터 품질 요약",
            _table(["활동", "세션 수", "상태", "문항", "무효", "신뢰도 낮음", "분석 실패", "주의 사항"], rows)))
        try:
            layout.addWidget(self._scoring_group(summary))
        except Exception:  # noqa: BLE001 - 새 채점 요약이 실패해도 전체 탭의 나머지는 보인다
            layout.addWidget(_group("새 채점 체계 · 주간 요소별 요약 (참고용 초안)", _label("채점 기록 없음")))
        layout.addStretch(1)
        self.setWidget(body)

    def _scoring_group(self, summary: OverallSummary) -> QGroupBox:
        """새 채점 체계: 이번 주 요소별 오류 분포(참고용 초안). 점수 합산·활동 간 순위는 만들지 않고, 지난주는 값만 나란히 둔다."""
        from core.scoring.engine import ELEMENT_KEYS, load_config

        cfg = load_config()
        scoring = summary.scoring
        if not scoring:
            return _group("새 채점 체계 · 주간 요소별 요약 (참고용 초안)", _label("채점 기록 없음"))
        this_week, prev = scoring["this_week"], scoring["previous_week"]

        def cell(week, key):
            value = week["elements"][key]  # 가중치가 전부 0인 요소는 weekly가 "가중치 미설정" 문구를 돌려준다
            if isinstance(value, dict):
                return f"점수 {value['index']:.0f}"  # 정규화한 지표의 가중 평균(0~100, 높을수록 좋음)
            return value  # "자료 부족"

        rows = [[cfg['elements'][key]['name'], cell(this_week, key), cell(prev, key)] for key in ELEMENT_KEYS]
        widgets = [
            _label(f"기간 {this_week['period'][0]} ~ {this_week['period'][1]} · 유효 시행 {this_week['valid_total']}개 · 수행한 날 "
                   f"{len(this_week['days_done'])}일 · 빠진 날 {len(this_week['days_missing'])}일 · 제외: 입력·장치 오류 "
                   f"{this_week['excluded']['INP']}, STT {this_week['excluded']['STT']}, 테스트 세션 {this_week['excluded']['test_sessions']}"),
            _table(["요소", "이번 주", "지난주"], rows),
            _label(_element_captions(cfg)),
            _label("요소 점수는 활동 지표를 0~100으로 바꿔 가중치대로 평균한 참고 값입니다(가중치는 가중치 현황 화면). 지난주 값은 수치만 나란히 둡니다."),
        ]
        raw_rows = []
        for app_aid, name in (("voice_response", "목소리 반응하기"), ("cheonggi_baekgi", "지시키 누르기"), ("dictation", "받아 말하기"),
                              ("recall_answer", "기억하고 답변하기"), ("song_word", "노래 속 단어 찾기")):
            counts = this_week["raw_counts"].get(app_aid)
            rt = this_week["rt"].get(app_aid)
            raw_rows.append([name, " ".join(f"{k} {v}" for k, v in counts.items()) if counts else "기록 없음",
                             "-" if not rt or rt["median"] is None else (f"중앙값 {rt['median']:.0f} ms · " + ("CV 자료 부족" if rt["cv"] is None else f"CV {rt['cv']:.2f}"))])
        widgets.append(_table(["활동", "원자료 건수(이번 주)", "반응 시간(버튼 활동만, 별도 지표)"], raw_rows))
        return _group("새 채점 체계 · 주간 요소별 요약 (참고용 초안)", *widgets)


def _element_captions(cfg: dict) -> str:
    """요소 범주 캡션과 보조 구인 표시(표시 이름은 요소 이름 그대로, 범주는 설명으로만)."""
    parts = []
    for info in cfg["elements"].values():
        if info.get("category"):
            parts.append(f"{info['name']}: 분류 {info['category']}")
        if info.get("tier") == "supporting":
            parts.append(f"{info['name']}: 보조 구인(주 요소와 구분, 모든 활동에 걸침)")
    return " · ".join(parts)
