"""recall_answer(기억하고 답변하기) 어댑터.

분량: 문제 1개 = 지문 1개 + 질문 2개. 블록 수(blocks)와 블록당 문제 수(items_per_block)는 core/integration/config.py ACTIVITY_VOLUME에서
읽어 창에 직접 넘긴다. 문제은행의 지문이 모자라면 실행 전에 경고(runner.warnings)하고 있는 만큼만 출제한다.
"""
from __future__ import annotations

import importlib
import uuid
from datetime import datetime
from typing import Callable

from PyQt5.QtCore import QCoreApplication
from PyQt5.QtWidgets import QWidget

from core.integration import config as integration_config
from core.integration.contracts import ActivityPlan, ActivitySessionResult, QualitySummary
from core.integration.manifests import build_manifest
from core.integration.registry import ActivityRegistry
from core.integration.runner import ActivityRunner
from core.integration.schema import CommonBlockSummary, CommonSessionSummary, CommonTrial
from core.integration.storage import IntegrationStore
from core.integration.volume import VolumeError, volume_for

ACTIVITY_ID = "recall_answer"
CLOCK_SOURCE = "monotonic_ns"
DEFAULT_SCORING_VERSION = "rc-0.1"

# ---------------------------------------------------------------- 순수 매핑

def valid_records(records) -> list:
    return [r for r in records if not r.invalid]


def allocation_score(records) -> float | None:
    valid = valid_records(records)
    if not valid:
        return None
    return sum(r.score for r in valid) / len(valid) * 100


def to_common_trials(records, plan: ActivityPlan, activity_id: str = ACTIVITY_ID) -> list[CommonTrial]:
    valid = valid_records(records)
    base = min((r.t0_ms for r in valid), default=0.0)  # 활동 내부 시계(monotonic) 기준 세션 상대값
    common = []
    for r in records:
        invalid = r.invalid
        common.append(CommonTrial(
            user_id=r.userid, session_id=r.sessionid, day_session_id=plan.day_session_id, activity_id=activity_id,
            trial_index=r.trialindex, block_index=r.blockindex, item_index=r.blockindex,
            stimulus_id=r.question_id, difficulty_level=None,
            condition={"question_type": r.question_type, "answer_category": r.answer_category,
                       "story_id": r.story_id, "order_in_block": r.order_in_block},
            stimulus_start_ms=None,  # 질문 재생 시작 시각은 활동이 기록하지 않는다
            stimulus_end_ms=None if invalid else r.t0_ms - base,  # t0 = 질문 음성이 끝난 시각
            signal_ms=None,
            response_start_ms=None if invalid or r.first_key_ms is None else r.first_key_ms - base,
            response_end_ms=None if invalid else r.submit_ms - base, key_events=None,
            score=None if invalid else r.score * 100,
            outcome_label="invalid" if invalid else r.status,
            response_delay_sec=None if invalid else r.submit_latency_ms / 1000,
            trial_duration_sec=None,  # "질문 재생 시작~제출"은 재생 시작 시각이 없어 계산할 수 없다
            session_elapsed_sec=None if invalid else (r.t0_ms - base) / 1000,
            invalid=invalid, invalid_reason=r.invalid_reason, low_confidence=None, analysis_failed=False,
            scoring_version=r.scoring_version or DEFAULT_SCORING_VERSION,
            detail={
                "response_text_raw": r.response_text_raw, "response_units": r.response_units,
                "matched_units": r.matched_units, "wrong_unit_types": r.wrong_unit_types,
                "extra_units": r.extra_units, "error_type": r.error_type, "needs_review": r.needs_review,
                "t0_ms": r.t0_ms, "first_key_ms": r.first_key_ms, "submit_ms": r.submit_ms,
                "first_key_latency_ms": r.first_key_latency_ms, "submit_latency_ms": r.submit_latency_ms,
                "typing_duration_ms": r.typing_duration_ms, "auto_cut": r.auto_cut,
                "story_audio_ok": r.story_audio_ok, "question_audio_ok": r.question_audio_ok, "input_ok": r.input_ok,
                "config_snapshot_id": r.config_snapshot_id,
            },
        ))
    return common


def build_quality(records) -> QualitySummary:
    review = sum(1 for r in valid_records(records) if r.needs_review)
    warnings = [f"검토 대기 문항 {review}개(자동 채점에 영향을 줄 수 있음)"] if review else []
    return QualitySummary(total_trials=len(records), invalid_trials=sum(1 for r in records if r.invalid),
                          low_confidence_trials=0, analysis_failures=0, warnings=warnings)


def to_common_summary(records, plan: ActivityPlan, quality: QualitySummary, snapshot: dict, activity_id: str = ACTIVITY_ID) -> CommonSessionSummary:
    valid = valid_records(records)
    blocks = []
    for block_index in sorted({r.blockindex for r in valid}):
        group = [r for r in valid if r.blockindex == block_index]
        blocks.append(CommonBlockSummary(block_index, sum(r.score for r in group) / len(group) * 100, len(group),
                                         {"total_score": sum(r.score for r in group), "max_score": len(group)}))
    status_counts: dict[str, int] = {}
    for r in valid:
        status_counts[r.status] = status_counts.get(r.status, 0) + 1
    metrics = {"total_score": sum(r.score for r in valid), "max_score": len(valid), "status_counts": status_counts,
               "needs_review_count": sum(1 for r in valid if r.needs_review)}
    return CommonSessionSummary(activity_id, records[0].sessionid if records else "", plan.user_id, blocks, metrics,
                                quality, snapshot)


# ---------------------------------------------------------------- Runner

class RecallAnswerRunner(ActivityRunner):
    ACTIVITY_ID = ACTIVITY_ID  # [v2] 하위 클래스(소음 속 듣기)가 바꾼다

    def __init__(self, plan: ActivityPlan, services, *, store: IntegrationStore | None = None, sessions_dir=None,
                 now: Callable[[], datetime] = datetime.now, volume_table: dict | None = None, question_bank=None):
        super().__init__(plan)
        services.require("tts")
        self.volume = volume_for(self.ACTIVITY_ID, volume_table)
        self.services = services
        self.store = store or IntegrationStore()
        self._now = now
        self.session_id = f"SESSION_{now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        self.result: ActivitySessionResult | None = None
        self._started_wall = now()
        self._result_panel: QWidget | None = None
        stories_per_block = plan.trials_per_block or self.volume.items_per_block
        self._window = self._make_window(plan, services, sessions_dir, stories_per_block, question_bank)
        self.warnings: list[str] = [self._window.shortfall_warning] if self._window.shortfall_warning else []
        self.planned_items = self._window.planned_questions
        self._window.activity_completed.connect(self._on_completed)
        self._window.aborted.connect(self._on_window_aborted)
        self.connect_flow(self._window)

    def _make_window(self, plan, services, sessions_dir, stories_per_block, question_bank):
        from activities.recall_answer.config import SESSIONS_DIR
        from ui.recall_answer.recall_answer_window import RecallAnswerWindow

        return RecallAnswerWindow(
            user_id=plan.user_id, session_id=self.session_id, dayindex=plan.day_index,
            tts=services.stimulus_tts("recall_story"),
            sessions_dir=sessions_dir if sessions_dir is not None else SESSIONS_DIR, integrated=True,
            blocks=plan.block_count, stories_per_block=stories_per_block, question_bank=question_bank,
        )

    def _decorate_trials(self, trials: list, records: list) -> list:
        """하위 클래스가 trial 기록에 활동 고유 정보를 덧붙이는 자리."""
        return trials

    def widget(self) -> QWidget:
        return self._window

    def _do_start(self) -> None:
        # 시작 화면과 안내문은 하루 흐름(FlowHost)이 보여 주고, 활동 본체는 begin()으로 시작한다. started_at은 이 호출 시각.
        self._started_wall = self._now()

    def _settings_snapshot(self, records) -> dict:
        from activities.recall_answer.config import QUESTIONS_PER_BLOCK

        snapshot = dict(self.plan.settings_snapshot)
        snapshot.update({
            "volume": self.plan_volume(self.volume), "planned_items": self.planned_items, "block_count": self.plan.block_count,
            "stories_per_block": self._window.stories_per_block, "planned_questions": self._window.planned_questions,
            "warnings": list(self.warnings),
            "questions_per_block": QUESTIONS_PER_BLOCK, "clock_source": CLOCK_SOURCE,
            "config_snapshot_id": next((r.config_snapshot_id for r in records if r.config_snapshot_id), None),
        })
        return snapshot

    def _on_completed(self, records: list) -> None:
        if self._ended or self.is_stopped:
            return
        self._finish(list(records), "completed")

    def _on_window_aborted(self, reason: str) -> None:
        if self._ended:
            return
        records = list(self._window.records)
        self._finish(records, "partial" if valid_records(records) else "aborted", reason)

    def _finish(self, records: list, status: str, reason: str | None = None) -> None:
        from activities.recall_answer.config import QUESTIONS_PER_BLOCK

        ended = self._now()
        quality = build_quality(records)
        snapshot = self._settings_snapshot(records)
        valid = valid_records(records)
        full_blocks = {b for b in {r.blockindex for r in valid}
                       if sum(1 for r in valid if r.blockindex == b) == QUESTIONS_PER_BLOCK}
        result = ActivitySessionResult(
            activity_id=self.ACTIVITY_ID, session_id=self.session_id, day_session_id=self.plan.day_session_id,
            user_id=self.plan.user_id, status=status, planned_blocks=self.plan.block_count,
            completed_blocks=len(full_blocks), started_at=self._started_wall.isoformat(), ended_at=ended.isoformat(),
            duration_sec=max(0.0, (ended - self._started_wall).total_seconds()),
            allocation_score=allocation_score(records), allocation_score_basis="score_rate", quality=quality,
            trials_path=None, summary_path=None, settings_snapshot=snapshot,
            scoring_version=next((r.scoring_version for r in records if r.scoring_version), DEFAULT_SCORING_VERSION),
        )
        session_date = ended.date().isoformat()
        folder = self.store.session_dir(self.plan.user_id, session_date, self.ACTIVITY_ID, self.session_id)
        result.trials_path, result.summary_path = str(folder / "trials.json"), str(folder / "summary.json")
        self.store.save_activity_result(
            session_date, result, self._decorate_trials(to_common_trials(records, self.plan, self.ACTIVITY_ID), records),
            to_common_summary(records, self.plan, quality, snapshot, self.ACTIVITY_ID) if records else None,
        )
        self._save_scoring(session_date, records)
        self.result = result
        if status == "completed":
            self._result_panel = self._build_result_panel(records)
            self.emit_finished(result)
        else:
            self.emit_aborted(reason or "stopped before completion")

    def _save_scoring(self, session_date: str, records) -> None:
        """새 채점 체계의 원자료·자동 분류 기록(scoring.json). 실패해도 흐름을 막지 않는다."""
        from core.scoring.hook import save_session_scoring
        from core.scoring.raw import recall_raw

        if self.ACTIVITY_ID != ACTIVITY_ID:
            return  # 새 활동(소음 속 듣기)의 채점 기록은 Phase 4에서 연결한다
        try:
            questions = {q.question_id: q for q in self._window._ordered_questions()}
            raw = recall_raw(records, questions)
        except Exception as error:  # noqa: BLE001
            self.__dict__.setdefault("scoring_errors", []).append(f"recall_answer: raw not built ({error})")
            return
        save_session_scoring(self, ACTIVITY_ID, session_date, raw, audio_pack=None)

    def _build_result_panel(self, records) -> QWidget:
        """기존 결과 화면(FinalResultScreen)을 분리해서 쓴다. 결과 공개 단계에서만 DailyFlow가 보여 준다."""
        from ui.recall_answer.screens import FinalResultScreen

        panel = FinalResultScreen()
        questions = {q.question_id: q for q in self._window._ordered_questions()}
        rows = []
        for record in valid_records(records):
            question = questions[record.question_id]
            canonical = ", ".join(unit.canonical for unit in question.units)
            rows.append((question.question_text, record.response_text_raw, canonical, record.score))
        panel.set_results(rows)
        return panel

    def result_panel(self) -> QWidget | None:
        return self._result_panel

    def _do_stop(self) -> None:
        worker = getattr(self._window, "worker", None)
        if worker is not None and worker.isRunning():
            worker.stop()
            worker.wait(int(integration_config.STOP_WAIT_SECONDS * 1000))
            QCoreApplication.processEvents()  # 중단된 trial(invalid)을 저장하는 시그널을 처리한다
        if not self._ended and self._started:
            records = list(self._window.records)
            self._finish(records, "partial" if valid_records(records) else "aborted", "stopped before completion")


def register_recall_answer(registry: ActivityRegistry, volume_table: dict | None = None, report_adapter=None,
                           **runner_kwargs) -> None:
    registry.register(
        build_manifest(ACTIVITY_ID, volume_table),
        lambda plan, services: RecallAnswerRunner(plan, services, volume_table=volume_table, **runner_kwargs),
        report_adapter,
    )
