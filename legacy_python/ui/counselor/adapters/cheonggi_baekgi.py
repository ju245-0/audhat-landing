"""cheonggi_baekgi(지시키 누르기) 상담가 ReportAdapter (통합 프롬프트 7-3절).

탐색 지표(IKI, Space latency, Negation violation timing)는 기록에 저장만 하고 이 어댑터의 어떤 화면에도 표시하지 않는다.
결정 시트(v1.5)가 아직 없어 문구·임계값은 [가정]이다(integration_conflicts.md 참고).
"""
from __future__ import annotations

from statistics import median
from types import SimpleNamespace

from PyQt5.QtCore import QRectF, Qt
from PyQt5.QtGui import QColor, QPainter, QPen
from core.keypad import flag_keys_display
from PyQt5.QtWidgets import QGroupBox, QHBoxLayout, QLabel, QSizePolicy, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from activities.cheonggi_baekgi.items import parse_dsl, tts_sentence
from activities.cheonggi_baekgi.scoring import ScoringConfig, aggregate_session
from core.integration import config as integration_config
from core.integration.adapters.cheonggi_baekgi import ACTIVITY_ID, alignment_failure_rate
from core.integration.contracts import SEMANTIC_COLORS, ErrorCategorySpec, MetricSpec
from core.integration.report import MetricValue, ReportContext
from ui.counselor.report_adapter import NO_RECORD_TEXT, CardSpec, CounselorReportAdapter
from ui.counselor.widgets_common import CaptionLabel, WordChip

SPACE = "␣"
TIMING_NOTE = "구간 시각 미검증"
_LIMITATIONS = (
    "이 활동의 점수는 참고용 지표이며 임상적 결론을 대신하지 않음",
    "부정 지시 정확도는 무응답이면 높게 나올 수 있어 응답률과 함께 봐야 함",
    "지시별 반응시간은 지시 구간 시각이 검증되지 않아 오차가 있을 수 있음",
    "한글 입력 상태, 키보드 배열, 출력 장치(특히 블루투스)에 따라 입력과 소리의 시각이 달라질 수 있음",
    "문항 수가 적어 비율과 변동성은 경향을 보는 용도로만 참고해야 함",
    "지시 구분(Space) 오류로 정렬에 실패한 문항은 지시 단위 지표를 계산할 수 없어 값이 비어 있음",
)
# 오류 범주 매핑(통합 프롬프트 7-3): 활동 라벨 -> 공통 의미 범주
CATEGORY_OF_LABEL = {
    "Omission": "omission", "Negation violation": "commission", "Insertion": "commission", "Wrong key": "substitution",
    "Order error": "ordering", "Delimiter error": "other", "No response": "other",
}
CATEGORY_LABELS_KO = {"correct": "정반응", "omission": "누락", "commission": "추가·오반응", "substitution": "대체·오답",
                      "ordering": "순서", "other": "기타"}
ERROR_CATEGORIES = tuple(
    ErrorCategorySpec(label, CATEGORY_LABELS_KO[category], category) for label, category in CATEGORY_OF_LABEL.items())


def _d(trial, key):
    return (trial.detail or {}).get(key)


def _namespace(trial) -> SimpleNamespace:
    detail = trial.detail or {}
    return SimpleNamespace(
        is_practice=False, invalid=trial.invalid, num_actions=(trial.condition or {}).get("num_actions", 0),
        aligned=detail.get("aligned"), trial_accuracy=detail.get("trial_accuracy"),
        trial_responded=detail.get("trial_responded"), instruction_correct=detail.get("instruction_correct"),
        negation_correct=detail.get("negation_correct"), labels=detail.get("labels") or [],
        rt_clause_onset_ms=detail.get("rt_clause_onset_ms"))


def _agg(ctx: ReportContext) -> dict:
    if "agg" not in ctx.cache:
        ctx.cache["agg"] = aggregate_session([_namespace(t) for t in ctx.trials], ScoringConfig.from_config())
    return ctx.cache["agg"]


def _rate(numerator, denominator) -> float | None:
    return None if not denominator else numerator / denominator


def _pct_value(value, n, extra: str = "") -> MetricValue:
    if value is None:
        return MetricValue(unavailable_reason="데이터 부족")
    return MetricValue(value=value * 100, text=f"{value * 100:.0f}%{extra}", n=n)


def _trial_accuracy(ctx):
    a = _agg(ctx)
    return _pct_value(a["trial_accuracy"], a["n_trials"])


def _instruction_accuracy(ctx):
    a = _agg(ctx)
    return _pct_value(a["instruction_accuracy"], a["n_alignable"])


def _negation_accuracy(ctx):
    a = _agg(ctx)
    base = a["negation_accuracy"]
    if base is None:
        return MetricValue(unavailable_reason="부정 지시가 있는 정렬된 문항이 없음")
    responded = a["negation_accuracy_responded"]
    extra = f" (응답자 한정 {responded * 100:.0f}%)" if responded is not None else " (응답자 한정 값 없음)"
    return MetricValue(value=base * 100, text=f"{base * 100:.0f}%{extra}", n=a["n_alignable"])


def _response_rate(ctx):
    a = _agg(ctx)
    return _pct_value(a["trial_responded_rate"], a["n_trials"])


def _mean_attr(attr: str, label: str):
    def compute(ctx):
        values = [v for v in (_d(t, attr) for t in ctx.valid_trials) if v is not None]
        return MetricValue(text=f"{sum(values) / len(values) * 100:.0f}%", n=len(values)) if values else MetricValue(
            unavailable_reason="데이터 부족")

    return compute


def _rt_stats(ctx):
    a = _agg(ctx)
    if not a["rt_n"]:
        return MetricValue(unavailable_reason="유효 반응시간이 없음")
    return MetricValue(text=f"평균 {a['rt_mean']:.0f}ms · 중앙값 {a['rt_median']:.0f}ms ({TIMING_NOTE})", n=a["rt_n"])


def _rt_variability(ctx):
    a = _agg(ctx)
    if a["rt_sd"] is None:
        return MetricValue(unavailable_reason=f"데이터 부족(유효 반응시간 {a['rt_n']}개, {integration_config_rtv()}개 이상 필요)")
    return MetricValue(text=f"SD {a['rt_sd']:.0f}ms · CV {a['rt_cv']:.2f} ({TIMING_NOTE})", n=a["rt_n"])


def integration_config_rtv() -> int:
    return ScoringConfig.from_config().rtv_min_n


def _first_rt(ctx):
    values = [v for v in (_d(t, "first_rt_onset_ms") for t in ctx.valid_trials) if v is not None]
    return MetricValue(text=f"중앙값 {median(values):.0f}ms ({TIMING_NOTE})", n=len(values)) if values else MetricValue(
        unavailable_reason="입력이 있는 문항이 없음")


def _completion_time(ctx):
    values = [v for v in (_d(t, "completion_time_ms") for t in ctx.valid_trials) if v is not None]
    return MetricValue(text=f"중앙값 {median(values) / 1000:.1f}초", n=len(values)) if values else MetricValue(
        unavailable_reason="입력이 있는 문항이 없음")


def _early_response(ctx):
    valid = ctx.valid_trials
    if not valid:
        return MetricValue(unavailable_reason="데이터 부족")
    early = sum(1 for t in valid if _d(t, "early_response"))
    return MetricValue(text=f"{early / len(valid) * 100:.0f}% ({early}/{len(valid)}) · 오류를 뜻하지 않음", n=len(valid))


def _label_counts(ctx) -> dict[str, int]:
    counts: dict[str, int] = {}
    for t in ctx.valid_trials:
        for label in _d(t, "labels") or []:
            name = label.split(":", 1)[1]
            counts[name] = counts.get(name, 0) + 1
    return counts


def _error_types(ctx):
    counts = _label_counts(ctx)
    if not counts:
        return MetricValue(text="오류 라벨이 없음", n=len(ctx.valid_trials))
    top = sorted(counts.items(), key=lambda kv: -kv[1])[:3]
    return MetricValue(text=" · ".join(f"{name} {count}건" for name, count in top), n=len(ctx.valid_trials))


def _serial_position(ctx):
    a = _agg(ctx)
    positions = a["by_position"]
    if not positions:
        return MetricValue(unavailable_reason="정렬된 문항이 없음")
    return MetricValue(text=" · ".join(f"{k} {v['acc'] * 100:.0f}%(n={v['n']})" for k, v in positions.items()), n=a["n_alignable"])


def _alignment_failure(ctx):
    rate = alignment_failure_rate(_records_like(ctx))
    n = len(ctx.valid_trials)
    if rate is None:
        return MetricValue(unavailable_reason="데이터 부족")
    return MetricValue(text=f"{rate * 100:.0f}% ({round(rate * n)}/{n})", n=n)


def _records_like(ctx):
    return [SimpleNamespace(is_practice=False, invalid=t.invalid, alignment_failed=bool(t.analysis_failed)) for t in ctx.trials]


class CheonggiBaekgiReportAdapter(CounselorReportAdapter):
    activity_id = ACTIVITY_ID
    score_label = "지시 정확도"
    block_extra_header = "정답 trial"
    has_observation_templates = True
    limitation_texts = _LIMITATIONS
    error_categories = ERROR_CATEGORIES

    metrics = (
        MetricSpec("trial_accuracy", "trial 정확도", None, "main", _trial_accuracy, ("overview",), "자체 설계"),
        MetricSpec("instruction_accuracy", "지시 정확도", None, "main", _instruction_accuracy, ("overview",), "자체 설계"),
        MetricSpec("negation_accuracy", "부정 지시 정확도", None, "sub", _negation_accuracy, ("overview",), "자체 설계",
                   "무응답이면 높게 나올 수 있음"),
        MetricSpec("response_rate", "응답률", None, "sub", _response_rate, ("overview",), "자체 설계"),
        MetricSpec("sequence_accuracy", "순서 정확도(키열)", None, "sub", _mean_attr("sequence_accuracy", "순서 정확도"),
                   ("overview",), "자체 설계"),
        MetricSpec("delimiter_accuracy", "구분(Space) 정확도", None, "sub", lambda c: _pct_value(
            _rate(sum(1 for t in c.valid_trials if _d(t, "delimiter_accuracy")), len(c.valid_trials)), len(c.valid_trials)),
                   ("overview",), "자체 설계"),
        MetricSpec("rt_clause", "지시별 반응시간", None, "sub", _rt_stats, ("overview",), "자체 설계",
                   "지시 구간 시각이 검증되지 않아 오차가 있을 수 있음"),
        MetricSpec("rt_variability", "반응시간 변동성", None, "sub", _rt_variability, ("overview",), "자체 설계"),
        MetricSpec("first_rt", "첫 반응 RT", None, "observe", _first_rt, ("overview",), "자체 설계"),
        MetricSpec("completion_time", "입력 완료 시간", None, "observe", _completion_time, ("overview",), "자체 설계"),
        MetricSpec("early_response", "음성 종료 전 입력", None, "observe", _early_response, ("overview",), "자체 설계"),
        MetricSpec("error_types", "오류 유형", None, "observe", _error_types, ("overview",), "자체 설계"),
        MetricSpec("serial_position", "지시 위치별 정확도", None, "observe", _serial_position, ("overview",), "자체 설계"),
        MetricSpec("alignment_failure", "정렬 실패율", None, "raw", _alignment_failure, ("overview",), "점수 아님"),
    )

    # ------------------------------------------------------------ 데이터
    def native_trials(self, ctx: ReportContext) -> list:
        """연습 trial까지 포함한 활동 원본(없으면 공통 trial만)."""
        try:
            from activities.cheonggi_baekgi.repository import load_trials

            return load_trials(ctx.session_id)
        except Exception:
            return []

    def planned_trial_count(self, ctx: ReportContext):
        settings = ctx.settings()
        if settings.get("planned_items"):
            return int(settings["planned_items"])
        if settings.get("items_per_block") and settings.get("block_count"):
            return settings["items_per_block"] * settings["block_count"]  # 연습 trial은 문항 수에 넣지 않는다
        return super().planned_trial_count(ctx)

    def overview_warnings(self, ctx: ReportContext) -> list[str]:
        warnings = []
        rate = alignment_failure_rate(_records_like(ctx))
        a = _agg(ctx)
        low_alignment = rate is not None and rate > integration_config.CHEONGGI_ALIGNMENT_FAILURE_NULL_THRESHOLD
        low_response = a["n_trials"] and a["trial_responded_rate"] is not None and (
            a["trial_responded_rate"] < integration_config.CHEONGGI_LOW_RESPONSE_WARN_RATIO)
        if low_alignment or low_response:  # 세션 개요 최상단 경고
            warnings.append("아래 지표를 해석하기 어렵다: 정렬 실패율이 높거나 응답률이 낮음")
        return warnings

    # ------------------------------------------------------------ 원자료 / 목록
    def raw_table(self, ctx: ReportContext):
        headers = ["문항", "구분", "자극 문장", "정답 입력(△ 세모 / □ 네모)", "실제 입력"]
        native = self.native_trials(ctx)
        rows = []
        if native:
            main_index = 0
            for r in native:
                if "예제" in (r.tags or []):
                    label = "예제"  # 본 문제와 구분(점수·집계에 들어가지 않는다)
                    number = "예제"
                elif r.is_practice:
                    label = "연습"
                    number = f"연습 {r.trialindex}"
                else:
                    main_index += 1
                    label, number = "본", str(main_index)
                rows.append([number, label, tts_sentence(parse_dsl(r.dsl)), flag_keys_display(r.target_events),
                             flag_keys_display(r.response_events or "(무입력)") if not r.invalid else "(무효)"])
            return headers, rows
        for t in ctx.trials:
            rows.append([str(t.trial_index), "본", tts_sentence(parse_dsl(_d(t, "dsl"))), flag_keys_display(_d(t, "target_events")) or NO_RECORD_TEXT,
                         flag_keys_display(_d(t, "response_events") or "(무입력)") if not t.invalid else "(무효)"])
        return headers, rows

    def trial_table(self, ctx: ReportContext):
        headers = ["문항", "블록", "구성", "정확", "지시 정확도", "첫 반응 RT", "결과"]
        rows, styles = [], []
        for t in ctx.trials:
            rt = _d(t, "first_rt_onset_ms")
            rows.append([str(t.trial_index), str(t.block_index), t.condition.get("structure", NO_RECORD_TEXT),
                         "-" if t.invalid else ("○" if _d(t, "trial_accuracy") else "×"),
                         f"{t.score:.0f}%" if t.score is not None else "-",
                         f"{rt:.0f}ms" if rt is not None else "-", t.outcome_label or NO_RECORD_TEXT])
            styles.append({"score_col": 4, "score": t.score / 100} if t.score is not None else {})
        return headers, rows, styles

    # ------------------------------------------------------------ 문항 상세
    def trial_detail_widget(self, ctx: ReportContext, trial_index: int) -> QWidget:
        trial = next((t for t in ctx.trials if t.trial_index == trial_index), None)
        box = QWidget()
        layout = QVBoxLayout(box)
        if trial is None or trial.invalid:
            reason = trial.invalid_reason if trial else None
            layout.addWidget(QLabel("문항을 선택하세요." if trial is None else f"무효 문항: {reason or NO_RECORD_TEXT}"))
            return box
        item = parse_dsl(_d(trial, "dsl"))
        layout.addWidget(CaptionLabel(f"{tts_sentence(item)}  ·  target {flag_keys_display(_d(trial, 'target_events'))}  /  response "
                                      f"{flag_keys_display(_d(trial, 'response_events')) or '(무입력)'}"))
        layout.addWidget(self._chips(trial, item))
        layout.addWidget(InputTimeline(trial))
        layout.addWidget(CaptionLabel("원시 입력 시각 표시입니다. 지표 이름을 붙인 해석은 하지 않음"))
        return box

    def _chips(self, trial, item) -> QWidget:
        group = QGroupBox("지시별 비교")
        row = QHBoxLayout(group)
        segments = (_d(trial, "response_events") or "").split(SPACE)
        aligned = bool(_d(trial, "aligned"))
        correct = _d(trial, "instruction_correct") or []
        labels = _d(trial, "labels") or []
        for k, ins in enumerate(item.instructions, start=1):
            target = "" if ins.neg else ins.key * ins.count
            response = segments[k - 1] if aligned and k - 1 < len(segments) else None
            ok = correct[k - 1] if aligned and k - 1 < len(correct) else None
            names = [lab.split(":", 1)[1] for lab in labels if lab.startswith(f"{k}:")]
            state = "correct" if ok else ("omission" if ok is False else "other")
            chip_text = (f"{k}. {ins.token()}\n정답 {target or '(누르지 않음)'} / 응답 "
                         f"{(response or '(없음)') if response is not None else '정렬 실패'}"
                         + (f"\n{', '.join(names)}" if names else ""))
            chip = WordChip(chip_text, _chip_key(ok, names))
            chip.setWordWrap(True)
            row.addWidget(chip)
        row.addStretch(1)
        return group

    # ------------------------------------------------------------ 오류 / 세부 분석 / 품질
    def error_distribution(self, ctx: ReportContext):
        counts: dict[str, int] = {}
        correct_instructions = 0
        for t in ctx.valid_trials:
            correct_instructions += sum(1 for ok in (_d(t, "instruction_correct") or []) if ok)
            for label in _d(t, "labels") or []:
                category = CATEGORY_OF_LABEL.get(label.split(":", 1)[1])
                if category:
                    counts[category] = counts.get(category, 0) + 1
        counts["correct"] = correct_instructions
        order = ("correct", "omission", "commission", "substitution", "ordering", "other")
        return [(CATEGORY_LABELS_KO[c], counts[c], SEMANTIC_COLORS[c]["fill"]) for c in order if counts.get(c)]

    def _group(self, title: str, lines: list[str]) -> QWidget:
        box = QGroupBox(title)
        layout = QVBoxLayout(box)
        for line in lines:
            label = QLabel(line)
            label.setWordWrap(True)
            layout.addWidget(label)
        return box

    def detail_panels(self, ctx: ReportContext, summary=None) -> list[QWidget]:
        valid = ctx.valid_trials
        a = _agg(ctx)
        panels = []
        # (1) 지시 위치별 정확도·RT (num_actions별 층화)
        rows = [f"{key} 지시: 정확도 {v['acc'] * 100:.0f}% (n={v['n']})"
                + (f" · 반응시간 평균 {v['rt_mean']:.0f}ms" if v["rt_mean"] is not None else f" · 반응시간 {NO_RECORD_TEXT}")
                for key, v in a["by_position"].items()]
        panels.append(self._group("지시 위치별 정확도·반응시간 (지시 수별)", rows or ["정렬된 문항이 없음"]))
        # (2) 지시 위치별 오류 교차표
        table = QTableWidget()
        positions = sorted({int(label.split(":", 1)[0]) for t in valid for label in (_d(t, "labels") or []) if not label.startswith("T:")})
        names = sorted({label.split(":", 1)[1] for t in valid for label in (_d(t, "labels") or []) if not label.startswith("T:")})
        table.setRowCount(len(names))
        table.setColumnCount(len(positions))
        table.setHorizontalHeaderLabels([f"{p}번째" for p in positions])
        table.setVerticalHeaderLabels(names)
        table.setEditTriggers(QTableWidget.NoEditTriggers)
        for r, name in enumerate(names):
            for c, pos in enumerate(positions):
                count = sum(1 for t in valid for label in (_d(t, "labels") or []) if label == f"{pos}:{name}")
                table.setItem(r, c, QTableWidgetItem(str(count)))
        cross = QGroupBox("지시 위치별 오류 교차표")
        cross_layout = QVBoxLayout(cross)
        cross_layout.addWidget(table if names else QLabel("지시 단위 오류가 없음"))
        panels.append(cross)
        # (3) 부정 지시
        neg = a["negation_accuracy"]
        panels.append(self._group("부정 지시", [
            f"부정 지시 정확도 {neg * 100:.0f}%" if neg is not None else "부정 지시 정확도: 데이터 부족",
            (f"응답자 한정 {a['negation_accuracy_responded'] * 100:.0f}%" if a["negation_accuracy_responded"] is not None
             else "응답자 한정 값: 없음"),
            f"응답률 {a['trial_responded_rate'] * 100:.0f}% (n={a['n_trials']})" if a["trial_responded_rate"] is not None else "응답률: 데이터 부족",
            "무응답이면 부정 지시 정확도가 높게 나올 수 있어 응답률과 함께 봐야 함",
        ]))
        # (4) Space·정렬
        delim = _rate(sum(1 for t in valid if _d(t, "delimiter_accuracy")), len(valid))
        rate = alignment_failure_rate(_records_like(ctx))
        panels.append(self._group("Space·정렬", [
            f"구분(Space) 정확도 {delim * 100:.0f}% (n={len(valid)})" if delim is not None else "구분 정확도: 데이터 부족",
            f"정렬 실패율 {rate * 100:.0f}%" if rate is not None else "정렬 실패율: 데이터 부족",
        ]))
        # (5) 입력 양상
        early = _early_response(ctx)
        first = _first_rt(ctx)
        done = _completion_time(ctx)
        panels.append(self._group("입력 양상", [
            f"음성 종료 전 입력: {early.text or '데이터 부족'}", f"첫 반응 RT: {first.text or '데이터 부족'}",
            f"입력 완료 시간: {done.text or '데이터 부족'}"]))
        return panels

    def block_table_extra(self, ctx: ReportContext):
        extra = {}
        for block in sorted({t.block_index for t in ctx.valid_trials}):
            group = [t for t in ctx.valid_trials if t.block_index == block]
            extra[block] = f"{sum(1 for t in group if _d(t, 'trial_accuracy'))}/{len(group)}"
        return extra

    def quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        quality = ctx.result.quality if ctx.result else None
        valid = ctx.valid_trials
        reasons: dict[str, int] = {}
        for t in ctx.trials:
            if t.invalid:
                key = (t.invalid_reason or "unknown").split(":", 1)[0]
                reasons[key] = reasons.get(key, 0) + 1
        low = quality.low_confidence_trials if quality else None
        return [
            CardSpec(str(len(valid)), "유효 문항"),
            CardSpec(", ".join(f"{k} {v}" for k, v in reasons.items()) or "0", "무효 문항(사유별)"),
            CardSpec(str(sum(1 for t in valid if t.analysis_failed)), "정렬 실패"),
            CardSpec("미지원" if low is None else str(low), "신뢰도 낮음(구간 시각 미검증 또는 블루투스)"),
        ]

    def quality_issues(self, ctx: ReportContext) -> list[tuple]:
        rows = []
        for t in ctx.trials:
            if t.invalid:
                rows.append((t.trial_index, "무효 문항", t.invalid_reason or NO_RECORD_TEXT, "해당 문항은 통계에서 제외됨"))
            elif t.analysis_failed:
                rows.append((t.trial_index, "정렬 실패", "Space로 나눈 구간 수가 지시 수와 다름", "지시 단위 지표가 비어 있음"))
        for t in ctx.valid_trials:
            noisy = [name for name, key in (("시작 전 입력", "pre_onset_key_presses"), ("그 외 키 입력", "other_key_presses"),
                                           ("자동 반복 입력", "autorepeat_ignored")) if _d(t, key)]
            if noisy:
                rows.append((t.trial_index, "입력 주의 신호", ", ".join(noisy), "입력 환경 확인 권장"))
        return rows

    # ------------------------------------------------------------ 요약 / 추이
    def observations(self, ctx: ReportContext) -> list[tuple[str, bool]]:
        valid = ctx.valid_trials
        a = _agg(ctx)
        out: list[tuple[str, bool]] = []
        rate = alignment_failure_rate(_records_like(ctx))
        if rate is not None and rate > integration_config.CHEONGGI_ALIGNMENT_FAILURE_NULL_THRESHOLD:
            out.append(("정렬 실패율이 높게 관찰되어 지시 단위 지표 해석에 주의가 필요함", False))
        neg_trials = [t for t in valid if (t.condition or {}).get("num_negations")]
        pos_trials = [t for t in valid if not (t.condition or {}).get("num_negations")]
        if neg_trials and pos_trials:
            def error_rate(group):
                return sum(1 for t in group if not _d(t, "trial_accuracy")) / len(group)

            if error_rate(neg_trials) > error_rate(pos_trials):
                out.append(("부정 지시가 포함된 문항에서 오류 비율이 긍정 문항보다 높게 관찰됨", False))
        third = self._position_error_counts(valid)
        if third and third.get(3, 0) > max(third.get(1, 0), third.get(2, 0)):
            out.append(("세 번째 지시에서 오류가 앞선 지시보다 많이 관찰됨", False))
        if valid and sum(1 for t in valid if _d(t, "early_response")) / len(valid) >= integration_config.CHEONGGI_EARLY_RESPONSE_RATIO:
            out.append(("음성이 끝나기 전에 입력을 시작한 비율이 높게 관찰됨(오류를 뜻하지 않음)", False))
        if a["n_trials"] and a["trial_responded_rate"] is not None and (
                a["trial_responded_rate"] < integration_config.CHEONGGI_LOW_RESPONSE_WARN_RATIO):
            out.append(("응답하지 않은 문항 비율이 높게 관찰됨", False))
        return out  # "부정 표현 전에 입력이 시작됨" 템플릿은 결정 전이라 비활성

    @staticmethod
    def _position_error_counts(valid) -> dict[int, int]:
        counts: dict[int, int] = {}
        for t in valid:
            for label in _d(t, "labels") or []:
                if not label.startswith("T:"):
                    k = int(label.split(":", 1)[0])
                    counts[k] = counts.get(k, 0) + 1
        return counts

    def trend_ylabel(self) -> str:
        return "지시 정확도(%)"


def _chip_key(ok, names) -> str:
    if ok:
        return "correct"
    if "Negation violation" in names or "Insertion" in names:
        return "insertion"
    if "Wrong key" in names:
        return "substitution_unrelated"
    if "Omission" in names:
        return "omission"
    return "correct" if ok is None else "omission"


class InputTimeline(QWidget):
    """입력 타임라인: 음성 시작을 0으로 한 F/J/Space 입력 시점, 지시 구간 띠, 술어 시작 표시(원시 시각)."""

    def __init__(self, trial, parent=None):
        super().__init__(parent)
        self.trial = trial
        self.setMinimumHeight(150)
        self.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Fixed)

    def paintEvent(self, _event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)
        painter.fillRect(self.rect(), QColor("#FFFFFF"))
        detail = self.trial.detail or {}
        onset = detail.get("audio_onset_ms")
        base = self.trial.stimulus_start_ms or 0.0
        offset = (self.trial.stimulus_end_ms or 0.0) - base
        events = [e for e in (self.trial.key_events or []) if e["event"] == "press"]
        end = max([offset] + [e["t_ms"] - base for e in events] + [1.0]) + 500
        left, right, top = 60, 20, 24
        width = max(10, self.width() - left - right)

        def x(ms: float) -> float:
            return left + ms / end * width

        painter.setPen(QColor("#6B6459"))
        painter.drawText(10, 16, "음성 시작 = 0초")
        clauses = detail.get("clauses") or []
        for k, clause in enumerate(clauses, start=1):
            rect = QRectF(x(clause["onset_ms"]), top, max(2.0, x(clause["offset_ms"]) - x(clause["onset_ms"])), 26)
            painter.fillRect(rect, QColor("#EAF3F1" if not clause.get("neg") else "#F5E1D8"))
            painter.setPen(QColor("#2B2B2B"))
            painter.drawText(rect, Qt.AlignCenter, f"{k}{'(부정)' if clause.get('neg') else ''}")
            painter.setPen(QPen(QColor("#3D8B85"), 1, Qt.DashLine))  # 술어 시작
            painter.drawLine(int(x(clause["predicate_onset_ms"])), top - 4, int(x(clause["predicate_onset_ms"])), top + 32)
        painter.setPen(QPen(QColor("#9C9184"), 1, Qt.DotLine))
        painter.drawLine(int(x(offset)), top - 6, int(x(offset)), 130)  # 음성 종료
        painter.setPen(QColor("#9C9184"))
        painter.drawText(int(x(offset)) + 4, 130, "음성 종료")
        colors = {"F": "#3D8B85", "J": "#6E8CAE", "SPACE": "#B0A798"}
        rows = {"F": 70, "J": 92, "SPACE": 114}
        for key, y in rows.items():
            painter.setPen(QColor("#6B6459"))
            painter.drawText(10, y + 4, {"F": "△ 세모(5)", "J": "□ 네모(2)", "SPACE": "Space"}[key])
            painter.setPen(QPen(QColor("#E7E1D6"), 1))
            painter.drawLine(left, y, left + width, y)
        painter.setPen(Qt.NoPen)
        for event in events:
            painter.setBrush(QColor(colors.get(event["key"], "#9C9184")))
            painter.drawEllipse(int(x(event["t_ms"] - base)) - 4, rows[event["key"]] - 4, 8, 8)
