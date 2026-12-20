"""dictation(받아 말하기) 상담가 ReportAdapter.

dictation 고유 코드(문항 상세의 단어 칩/의미유사 판정 UI, 오류 분석, 세부 분석)는 이 어댑터를 통해서만 화면에 들어온다.
공통 화면(개요, 원자료, 문항 목록, 블록, 품질, 요약, 추이)은 선언과 훅으로 같은 값을 그린다.
"""
from __future__ import annotations

import re
from datetime import datetime
from statistics import mean

from activities.dictation.notes import generate_info_processing_note
from activities.dictation.repository import list_session_summaries_for_user, load_session_summary, load_session_trials
from core.integration.adapters.dictation import (
    ACTIVITY_ID,
    CLOCK_SOURCE,
    SCORING_VERSION,
    build_quality,
    to_common_summary,
    to_common_trials,
)
from core.integration.contracts import ActivityPlan, MetricSpec
from core.integration.report import MetricValue, ReportContext, SessionChoice
from report.counselor_aggregates import (
    accuracy_by_length_bucket,
    block_stats,
    blank_response_trials,
    confidence_available,
    data_quality_counts,
    low_confidence_trials,
    response_delay_outliers,
    vad_anomaly_trials,
    word_position_error_rates,
)
from report.dictation_report import build_session_summary, summarize_session
from report.interpretation_guard import (
    VOICE_DATA_POLICY_SHORT,
    recommendation_recheck_blank_response,
    recommendation_recheck_low_confidence,
    recommendation_recheck_vad_anomaly,
    render_observation,
    template_dominant_error_type,
    template_late_block_decline,
    template_late_position_error,
    template_length_effect,
    template_low_confidence_present,
    template_response_delay_outlier,
)
from ui.counselor.report_adapter import CardSpec, CounselorReportAdapter

_SESSION_ID_RE = re.compile(r"SESSION_(\d{8})_(\d{6})")
CONFIDENCE_UNSUPPORTED_WARNING = "이 세션은 confidence를 지원하지 않아 신뢰도 배지를 표시할 수 없습니다"
UNSUPPORTED = "미지원"


def _session_datetime(session_id: str) -> datetime | None:
    match = _SESSION_ID_RE.match(session_id)
    return datetime.strptime(match.group(1) + match.group(2), "%Y%m%d%H%M%S") if match else None


def _report(ctx: ReportContext):
    if "report" not in ctx.cache:
        ctx.cache["report"] = summarize_session(ctx.session_id)
    return ctx.cache["report"]


def _main_value(ctx: ReportContext, attr: str) -> MetricValue:
    if not ctx.trials:
        return MetricValue(unavailable_reason="데이터 부족")
    return MetricValue(value=getattr(_report(ctx), attr), n=len(ctx.valid_trials))


def _pct(attr: str):
    return lambda ctx: MetricValue(text=f"{getattr(_report(ctx), attr) * 100:.0f}%", n=len(ctx.valid_trials))


def _delay(attr: str):
    return lambda ctx: MetricValue(text=f"{getattr(_report(ctx).response_delay_stats, attr):.2f}초", n=len(ctx.valid_trials))


def _info_processing(ctx: ReportContext) -> MetricValue:
    report = _report(ctx)
    note = render_observation(generate_info_processing_note(
        phonetic_similar_count=round((report.substitution_phonetic_rate
                                      + report.substitution_pronunciation_based_correct_rate) * 100),
        semantic_similar_count=round(report.substitution_semantic_rate * 100),
    ))
    return MetricValue(text=f"점수화 안 함 · {note or ''}")


def _delay_note(ctx: ReportContext) -> MetricValue:
    return MetricValue(text=f"참고 지표 · 평균 {_report(ctx).response_delay_stats.mean:.2f}초 (점수화 안 함)")


def _selective_attention(_ctx: ReportContext) -> MetricValue:
    return MetricValue(text="해당 없음 (배경 소음/경쟁 화자가 없는 활동)")


_LIMITATIONS = (
    "문장 따라말하기는 일반 언어능력의 영향을 받을 수 있음",
    "지속적 주의력 점수 하나로 주의력을 판단할 수 없음",
    "의미유사 0~3 등급은 자체 설계라 평정자 간 일치도가 검증되지 않음",
)


class DictationReportAdapter(CounselorReportAdapter):
    activity_id = ACTIVITY_ID
    show_voice_policy = True
    limitation_texts = _LIMITATIONS
    score_label = "정확도"
    block_extra_header = "평균 발화지연"
    has_observation_templates = True

    metrics = (
        MetricSpec("memory_score", "청각 기억", "청각 기억", "main", lambda c: _main_value(c, "memory_score"),
                   ("overview",), "문서 정의(받아 말하기 기획서 7절)"),
        MetricSpec("sustained_attention_score", "청각 지속적 주의력", "청각 지속적 주의력", "main",
                   lambda c: _main_value(c, "sustained_attention_score"), ("overview",), "자체 설계"),
        MetricSpec("correct_rate", "종합 정확도", "청각 기억", "sub", _pct("correct_rate"), ("overview",), "문서 정의"),
        MetricSpec("order_accuracy", "순서 정확도", "청각 기억", "sub", _pct("order_accuracy_avg"), ("overview",), "문서 정의"),
        MetricSpec("delay_mean", "발화지연 평균", None, "raw", _delay("mean"), ("overview",), "참고 지표(점수 아님)"),
        MetricSpec("delay_median", "발화지연 중앙값", None, "raw", _delay("median"), ("overview",), "참고 지표(점수 아님)"),
        MetricSpec("delay_sd", "발화지연 변동성(SD)", None, "raw", _delay("sd"), ("overview",), "참고 지표(점수 아님)"),
        MetricSpec("info_processing", "청각 정보 처리", None, "observe", _info_processing, ("overview",), "서술형 관찰(점수화 안 함)"),
        MetricSpec("response_speed", "반응 속도", None, "observe", _delay_note, ("overview",), "참고 지표(점수화 안 함)"),
        MetricSpec("selective_attention", "청각 선택적 주의", None, "observe", _selective_attention, ("overview",),
                   "해당 없음"),
    )

    # ------------------------------------------------------------ 데이터 접근
    def legacy_sessions(self, user_id: str) -> list[SessionChoice]:
        choices = []
        for summary in list_session_summaries_for_user(user_id):
            stamp = _session_datetime(summary.session_id)
            choices.append(SessionChoice(ACTIVITY_ID, summary.session_id, stamp.date().isoformat() if stamp else None,
                                         "completed", stamp.isoformat() if stamp else summary.session_id, legacy=True))
        return choices

    def legacy_context(self, user_id: str, session_id: str, manifest) -> ReportContext | None:
        trials = load_session_trials(session_id)
        if not trials:
            return None
        plan = ActivityPlan(ACTIVITY_ID, "", user_id, 0, 0)
        record = load_session_summary(session_id) or build_session_summary(session_id, user_id, trials)
        quality = build_quality(trials)
        snapshot = {"clock_source": CLOCK_SOURCE, "legacy": True}
        stamp = _session_datetime(session_id)
        context = ReportContext(
            user_id, ACTIVITY_ID, session_id, manifest, self, to_common_trials(trials, plan),
            to_common_summary(record, trials, plan, quality, snapshot), None, legacy=True,
            session_date=stamp.date().isoformat() if stamp else None)
        return context

    def native_trials(self, ctx: ReportContext) -> list:
        return load_session_trials(ctx.session_id)

    # ------------------------------------------------------------ 개요
    def planned_trial_count(self, ctx: ReportContext) -> int | None:
        if ctx.legacy:
            from activities.dictation.question_bank import load_question_bank

            return len(load_question_bank())  # 통합 이전 세션은 계획 분량 기록이 없어 기존 방식(문제은행 전체)을 쓴다
        return super().planned_trial_count(ctx)

    def legacy_block_card(self, ctx: ReportContext) -> CardSpec | None:
        if not ctx.legacy:
            return None
        from activities.dictation.config import BATCH_SIZE, compute_total_blocks

        total = self.planned_trial_count(ctx) or 0
        return CardSpec(f"{BATCH_SIZE} / {compute_total_blocks(total, BATCH_SIZE)}", "블록 크기 / 전체 블록 수")

    def overview_warnings(self, ctx: ReportContext) -> list[str]:
        return [] if confidence_available(ctx.native()) else [CONFIDENCE_UNSUPPORTED_WARNING]

    def _low_confidence_card(self, ctx: ReportContext, counts) -> CardSpec:
        value = str(counts.low_confidence_count) if confidence_available(ctx.native()) else UNSUPPORTED
        return CardSpec(value, "신뢰도 낮음 건수")

    def overview_quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        counts = data_quality_counts(ctx.native())
        return [
            CardSpec(str(counts.stt_processed_normally), "STT 정상 처리"),
            self._low_confidence_card(ctx, counts),
            CardSpec(str(counts.analysis_failed_count), "분석 실패"),
            CardSpec(str(counts.blank_response_count), "무응답/누락 데이터"),
            CardSpec(VOICE_DATA_POLICY_SHORT, "음성 원본", reference=True),
        ]

    # ------------------------------------------------------------ 원자료 / 문항 목록
    def raw_table(self, ctx: ReportContext):
        rows = [[str(t.trial_index), t.original_text, t.stt_text.strip() or "(무응답)"] for t in ctx.native()]
        return ["문항 번호", "제시 문장", "사용자 응답"], rows

    def trial_table(self, ctx: ReportContext):
        headers = ["문항", "난이도", "단어수", "정확도", "누락", "추가", "발음유사", "발음기반정답", "의미유사", "무관",
                   "도치", "발화지연", "비고"]
        rows, styles = [], []
        for trial in ctx.native():
            counts = dict.fromkeys(("omission", "insertion", "phonetic", "pron", "semantic", "unrelated", "transposition"), 0)
            low = False
            for error in trial.word_level_errors:
                low = low or bool(error.low_confidence)
                if error.error_type in ("omission", "insertion", "transposition"):
                    counts[error.error_type] += 1
                elif error.error_type == "substitution":
                    if error.sub_type == "phonetic_similar":
                        counts["phonetic"] += 1
                    elif error.sub_type == "pronunciation_based_correct":
                        counts["pron"] += 1
                    elif error.is_semantic_similar not in (None, 0):
                        counts["semantic"] += 1
                    else:
                        counts["unrelated"] += 1
            delay = f"{trial.response_delay_sec:.2f}초" if trial.response_delay_sec is not None else "-"
            rows.append([str(trial.trial_index), str(trial.sentence_difficulty_level), str(trial.sentence_word_count),
                         f"{trial.sentence_meaning_score * 100:.0f}%", str(counts["omission"]), str(counts["insertion"]),
                         str(counts["phonetic"]), str(counts["pron"]), str(counts["semantic"]), str(counts["unrelated"]),
                         str(counts["transposition"]), delay, "신뢰도 낮음" if low else ""])
            styles.append({"score_col": 3, "score": trial.sentence_meaning_score, "low_confidence": low})
        return headers, rows, styles

    def trial_indexes(self, ctx: ReportContext) -> list[int]:
        return [t.trial_index for t in ctx.native()]

    # ------------------------------------------------------------ 화면 전체를 제공하는 dictation 고유 화면
    def custom_screen(self, name: str, ctx: ReportContext, window):
        if name == "trial_detail":
            from ui.counselor.screen_trial_detail import TrialDetailScreen

            return TrialDetailScreen(ctx.session_id)
        if name == "analysis":
            from ui.counselor.screen_error_difficulty import ErrorDifficultyScreen

            return ErrorDifficultyScreen(ctx.session_id)
        if name == "detail":
            from ui.counselor.screen_memory_detail import MemoryDetailScreen

            return MemoryDetailScreen(ctx.session_id, on_transposition_row_selected=window.go_to_trial_detail)
        return None

    # ------------------------------------------------------------ 블록 / 품질
    def block_cards(self, ctx: ReportContext) -> list[CardSpec]:
        summary = load_session_summary(ctx.session_id)
        if not summary:
            return []
        delay = summary.response_delay_stats
        return [
            CardSpec(f"{summary.accuracy_variability_sd:.3f}", "문항 간 정확도 변동성(SD)"),
            CardSpec(f"{summary.trial_duration_variability_sd:.2f}초", "문항 소요시간 변동성(SD)"),
            CardSpec(f"평균 {delay.mean:.2f}초 · SD {delay.sd:.2f}초", "발화지연", reference=True),
        ]

    def block_table_extra(self, ctx: ReportContext):
        return {b.block_index: (f"{b.avg_response_delay_sec:.2f}초" if b.avg_response_delay_sec is not None else "-")
                for b in block_stats(ctx.native())}

    def quality_cards(self, ctx: ReportContext) -> list[CardSpec]:
        counts = data_quality_counts(ctx.native())
        return [
            CardSpec(str(counts.completed_trials), "완료 문항"),
            CardSpec(str(counts.stt_processed_normally), "STT 정상 처리"),
            self._low_confidence_card(ctx, counts),
            CardSpec(str(counts.vad_anomaly_count), "VAD 이상 가능성"),
            CardSpec(str(counts.analysis_failed_count), "분석 실패"),
            CardSpec(str(counts.blank_response_count), "무응답/누락 데이터"),
        ]

    def quality_issues(self, ctx: ReportContext) -> list[tuple]:
        trials = ctx.native()
        rows = []
        for t in low_confidence_trials(trials):
            rows.append((t.trial_index, "신뢰도 낮음", "단어별 STT 신뢰도가 임계값 이하", recommendation_recheck_low_confidence()))
        for t in vad_anomaly_trials(trials):
            rows.append((t.trial_index, "VAD 이상 가능성", "발화 감지 실패 또는 비정상적으로 짧은 발화 구간",
                         recommendation_recheck_vad_anomaly()))
        for t in blank_response_trials(trials):
            rows.append((t.trial_index, "무응답", "STT 결과가 비어 있음", recommendation_recheck_blank_response()))
        return rows

    # ------------------------------------------------------------ 요약 / 추이
    def observations(self, ctx: ReportContext) -> list[tuple[str, bool]]:
        trials = ctx.native()
        if not trials:
            return []
        summary = build_session_summary(ctx.session_id, trials[0].user_id, trials)
        blocks = block_stats(trials)
        observations: list[tuple[str, bool]] = []
        if len(blocks) >= 2:
            text = template_late_block_decline(blocks[0].accuracy_mean, blocks[-1].accuracy_mean)
            if text:
                observations.append((text, False))
        text = template_dominant_error_type(summary.error_type_profile)
        if text:
            observations.append((text, False))
        by_length = accuracy_by_length_bucket(trials)
        if "short" in by_length and "long" in by_length:
            text = template_length_effect(by_length["short"], by_length["long"])
            if text:
                observations.append((text, False))
        rates = word_position_error_rates(trials)
        text = template_late_position_error(rates["early"], rates["late"])
        if text:
            observations.append((text, False))
        text = template_low_confidence_present(bool(low_confidence_trials(trials)))
        if text:
            observations.append((text, False))
        delays = [t.response_delay_sec for t in trials if t.response_delay_sec is not None]
        if len(delays) >= 2:
            mean_delay = mean(delays)
            for outlier in response_delay_outliers(trials, mean_delay, summary.response_delay_stats.sd):
                text = template_response_delay_outlier(outlier.trial_index, outlier.response_delay_sec, mean_delay,
                                                       summary.response_delay_stats.sd)
                if text:
                    observations.append((text, True))
        return observations

    def trend_ylabel(self) -> str:
        return "정확도(%)"

    def trend_cards(self, weeks: list[list[ReportContext]]) -> list[CardSpec]:
        if not weeks:
            return []
        omission = [mean(c.summary.metrics["error_type_profile"].get("omission", 0.0) for c in w if c.summary) for w in weeks]
        delay = [mean(c.summary.metrics["response_delay_stats"]["mean"] for c in w if c.summary) for w in weeks]
        return [
            CardSpec(f"{omission[0] * 100:.0f}% → {omission[-1] * 100:.0f}%", "누락 오류율 (1주차 → 마지막 주차)"),
            CardSpec(f"{delay[0]:.2f}초 → {delay[-1]:.2f}초", "발화지연 (1주차 → 마지막 주차)", reference=True),
        ]
